import { assertModelPolicy } from '../security/model-policy.mjs';
import {assertSourceDestination} from '../security/classification.mjs';
import { id, now, fail, str, enumOf } from '../core/values.mjs';
import { generate,generateGrounded } from '../models/provider.mjs';
import { answerLocale } from '../branding/config.mjs';
import { expandTerms, termsFor } from '../knowledge/quality.mjs';
import { identifiers } from '../knowledge/keyword-retriever.mjs';
import { noEvidenceAnswer } from '../knowledge/answer-evidence.mjs';
import { throwIfCancelled } from '../core/cancellation.mjs';
import { timed } from '../core/diagnostics.mjs';
import { chatWithTools } from '../models/provider.mjs';
import { looksLikeFollowUp, rewritePrompt, readRewrite } from '../knowledge/followup.mjs';
import { recordRoute } from '../knowledge/route-stats.mjs';
import { asksBusinessData } from '../knowledge/strategies.mjs';
const brokenReferences=(answer,sources)=>[...answer.matchAll(/\[(\d+)\]/g)]
  .some(m=>Number(m[1])<1||Number(m[1])>sources.filter(s=>!s.contextOnly).length);
// The follow-up rewritten by the company's model, or '' (no model, the privacy settings say no, no useful reply).
async function rewriteFollowUp({ get, vault, rate, governance }, t, a, snap, inherited, history, question) {
  let conf;
  try { conf = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t)?.model || '{}'); } catch { return ''; }
  if (!conf.baseUrl || !conf.model) return '';
  try {
    assertModelPolicy(conf, snap.config);
    // The earlier answers go to the model with the question: only where they may go anyway.
    assertSourceDestination(get, t, a.id, inherited, conf);
  } catch { return ''; }
  try {
    rate('model:' + t, governance.settings(t).modelRequestsPerMinute || 30);
    const reply = await chatWithTools(conf, conf.secret ? vault.open(conf.secret) : '', rewritePrompt(history, question), [], { timeout: 8000 });
    return readRewrite(reply?.content, question);
  } catch (error) {
    if (error?.status === 499) throw error;
    return '';
  }
}
export function createConversationService({
  governance = { settings: () => ({ storeHistory: true }) },
  get,
  run,
  vault,
  rate,
  snapshot,
  allowed,
  member,
  edit,
  retriever,
}) {
  const standalone = (t, a, snap, inherited, history, question) => rewriteFollowUp({ get, vault, rate, governance }, t, a, snap, inherited, history, question);
  function visibleChat(c, u, m) {
    const src = JSON.parse(c.sources);
    const draft = get('SELECT version FROM chat_context WHERE chat=?',c.id)?.version.startsWith('draft:');
    if ((draft && !['owner','editor'].includes(m.role)) || src.some((s) => !allowed(c.tenant, c.assistant, s, m.role, u.id||u)))
      return {
        ...c,
        answer: '此回答关联的资料已删除或权限已变更，内容已隐藏。',
        sources: [],
        question: c.question,
      };
    if(brokenReferences(c.answer,src))return {...c,answer:'此历史回答的引用记录不完整，请重新提问以核对来源。',sources:[]};
    return { ...c, sources: src.filter(s=>!s.contextOnly) };
  }
  async function answer(t, u, m, a, b, options = {}) {
    throwIfCancelled();
    const question = str(b.question, 2000),
      draft = b.draft === true;
    if (draft) edit(m);
    const mode = enumOf(b.mode || 'model', ['model', 'retrieval']);
    let snap;
    if (options.snapshot) snap = options.snapshot;
    else if (draft) snap = snapshot(t, a);
    else {
      const r = get(
        'SELECT snapshot FROM releases WHERE id=? AND tenant=? AND assistant=?',
        a.release || '',
        t,
        a.id,
      );
      if (!r) fail(409, '助手尚未发布');
      snap = JSON.parse(r.snapshot);
    }
    const started = Date.now();
    const version = draft ? 'draft:' + a.revision : a.release;
    const history = [],
      inherited = [];
    let parentId = b.parentId;
    for (let depth = 0; parentId && depth < 4; depth++) {
      const parent = get(
        'SELECT c.*,x.parent,x.version FROM chats c JOIN chat_context x ON x.chat=c.id WHERE c.id=? AND c.tenant=? AND c.assistant=? AND c.user=?',
        parentId,
        t,
        a.id,
        u,
      );
      if (
        !parent ||
        parent.version !== version ||
        Date.now() - Date.parse(parent.created) > 86400000
      )
        fail(409, '上文已过期或版本变化，请开始新对话');
      const parentSources = JSON.parse(parent.sources);
      if(brokenReferences(parent.answer,parentSources))fail(409,'上文引用记录不完整，请开始新对话');
      if (parentSources.some((s) => !allowed(t, a.id, s, member(t, u).role, u)))
        fail(409, '上文资料权限已变化，请开始新对话');
      inherited.push(...parentSources);
      history.unshift({ question: parent.question, answer: parent.answer.slice(0, 3000) });
      parentId = parent.parent;
    }
    const permitted = snap.docs.filter((d) => allowed(t, a.id, d, m.role, u));
    const embedding=get('SELECT config FROM embedding_configs WHERE tenant=? AND enabled=1',t);
    if(embedding)assertSourceDestination(get,t,a.id,inherited,JSON.parse(embedding.config));
    // A follow-up is searched as a question that stands on its own (rewritten by the company's model when it may
    // be asked); otherwise the previous question goes in front of it, as before.
    // ("那 AB-36 呢" names a model and still needs the rest of the previous question.)
    let asked = question, rewritten = '';
    if (history.length) {
      if (mode !== 'retrieval' && looksLikeFollowUp(question)) rewritten = await standalone(t, a, snap, inherited, history, question);
      asked = rewritten || (!identifiers(question).length ? history.at(-1).question + '\n' + question : question);
    }
    let sources = await timed('retrieval', () => retriever.search({
      question: expandTerms(asked, termsFor(get, t, snap.config.glossary)),
      // The previous question put in front is one question, not two to split.
      split: asked === question || !!rewritten,
      documents: permitted,
      tenant: t,
      assistantId: a.id,
      user: u,
      config: snap.config,
      // A retrieval-only run promises no model call, so the "auto" choice stays with the rules.
      allowModel: mode !== 'retrieval',
    }));
    // How the knowledge was read (shown under the answer); a list built later does not carry it.
    let route = sources.route && (rewritten ? { ...sources.route, asked: rewritten } : sources.route);
    // A role can change while retrieval or generation is in flight.
    throwIfCancelled();
    if (draft) edit(member(t,u));
    let usedModel;
    let result,
      elapsed = started;
    const replyLocale = answerLocale(snap.config, question);
    if(mode==='model'&&sources.length===1&&sources[0].kind==='standard')
      result={answer:sources[0].answer+'\n\n[1]',tokens:0};
    else if (!sources.length && snap.config.grounded)
      result = {
        answer: noEvidenceAnswer(replyLocale),
        tokens: 0,
      };
    else if (mode === 'retrieval')
      result = {
        answer: sources.length
          ? (replyLocale === 'ja'
              ? '次の原文が見つかりました（モデルによる回答ではありません）：\n\n'
              : '检索到以下原文（非模型生成）：\n\n') +
            sources.map((s, i) => `[${i + 1}] ${s.text}`).join('\n\n')
          : replyLocale === 'ja'
            ? '関連する原文が見つかりませんでした。'
            : '未检索到相关原文。',
        tokens: 0,
      };
    else {
      if(!snap.config.grounded)rate('model:' + t, governance.settings(t).modelRequestsPerMinute||30);
      const conf = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model);
      const sender = member(t, u);
      if (draft) edit(sender);
      if ([...sources, ...inherited].some((s) => !allowed(t, a.id, s, sender.role, u)))
        fail(409, '资料权限在回答期间发生变化，请重新提问');
      const currentConfig = JSON.parse(
        get('SELECT config FROM assistants WHERE id=? AND tenant=?', a.id, t).config,
      );
      assertModelPolicy(conf, snap.config, currentConfig);
      assertSourceDestination(get,t,a.id,[...sources,...inherited],conf);
      usedModel = conf;
      const checkedDelta = options.onDelta
        ? (delta) => {
            const live = member(t, u);
            if (draft) edit(live);
            assertSourceDestination(get,t,a.id,[...sources,...inherited],conf);
            if ([...sources, ...inherited].some((s) => !allowed(t, a.id, s, live.role, u)))
              fail(409, '资料权限在回答期间发生变化，请重新提问');
            const current = get(
              'SELECT config FROM assistants WHERE id=? AND tenant=? AND deleted=0',
              a.id,
              t,
            );
            if (!current) fail(409, '助手已归档');
            assertModelPolicy(conf, snap.config, JSON.parse(current.config));
            assertModelPolicy(
              JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model),
              snap.config,
              JSON.parse(current.config),
            );
            // Grounded answers are released only after citation and completion checks.
            if (!snap.config.grounded) options.onDelta(delta);
          }
        : undefined;
      const beforeRequest=()=>{
        throwIfCancelled();
        const live=member(t,u);if(draft)edit(live);
        if([...sources,...inherited].some(s=>!allowed(t,a.id,s,live.role,u)))fail(409,'资料权限在回答期间发生变化，请重新提问');
        const liveModel=JSON.parse(get('SELECT model FROM tenants WHERE id=?',t).model);
        if(JSON.stringify(liveModel)!==JSON.stringify(conf))fail(409,'模型配置已变化，请重新提问');
        const liveAssistant=get('SELECT config FROM assistants WHERE id=? AND tenant=? AND deleted=0',a.id,t);
        if(!liveAssistant)fail(409,'助手已归档');
        assertModelPolicy(conf,snap.config,JSON.parse(liveAssistant.config));
        assertSourceDestination(get,t,a.id,[...sources,...inherited],conf);
        rate('model:'+t,governance.settings(t).modelRequestsPerMinute||30);
      };
      result = await timed('generation', () => (snap.config.grounded?generateGrounded:generate)(
        conf,
        vault.open(conf.secret),
        snap.config,
        question,
        sources,
        history,
        checkedDelta,
        ...(snap.config.grounded?[beforeRequest]:[]),
      ));
    }
    throwIfCancelled();
    if (usedModel) {
      const liveModel = JSON.parse(get('SELECT model FROM tenants WHERE id=?', t).model);
      const liveConfig = JSON.parse(
        get('SELECT config FROM assistants WHERE id=? AND tenant=?', a.id, t).config,
      );
      assertModelPolicy(usedModel, snap.config, liveConfig);
      assertModelPolicy(liveModel, snap.config, liveConfig);
      assertSourceDestination(get,t,a.id,[...sources,...inherited],liveModel);
    }
    const fresh = member(t, u);
    if (draft) edit(fresh);
    if ([...sources, ...inherited].some((s) => !allowed(t, a.id, s, fresh.role, u)))
      fail(409, '资料权限在回答期间发生变化，请重新提问');
    if (!get('SELECT id FROM assistants WHERE id=? AND tenant=? AND deleted=0', a.id, t))
      fail(409, '助手已归档');
    const retrievedSources = options.evaluation ? sources.map(s=>({id:s.id,
      dependencies:(snap.docs.find(d=>d.id===s.id)?.deps || []).map(d=>d.id)})) : undefined;
    // The documents read for this answer (names only, all visible to this person): said under a "not enough evidence" reply.
    const lookedAt=[...new Set(sources.filter(s=>s.name&&!String(s.id||'').startsWith('structure:')&&!s.liveData).map(s=>String(s.name)))].slice(0,3);
    if(result.sourceIndices){
      const cited=new Set(result.sourceIndices);
      inherited.push(...sources.filter((_,i)=>!cited.has(i)));
      sources=result.sourceIndices.map(i=>sources[i]);
      const {sourceIndices,...publicResult}=result;result=publicResult;
    }
    if (usedModel && snap.config.grounded) {
      if (result.truncated) fail(502, replyLocale === 'ja'
        ? '回答が途中で切れたため保存しませんでした。質問を絞るか、原文をご確認ください。'
        : '模型回答被截断，未保存为有效答案。请缩小问题范围或查看原文。');
      if(result.answer.includes(noEvidenceAnswer(replyLocale)) && result.answer.trim()!==noEvidenceAnswer(replyLocale))
        fail(502,replyLocale==='ja'
          ? '回答と根拠不足の定型文が混在したため保存しませんでした。原文を確認するか、再度質問してください。'
          : '模型同时输出结论和无依据拒答，未保存为有效答案。请查看原文或重新提问。');
      const citations=[...result.answer.matchAll(/\[(\d+)\]/g)].map(m=>Number(m[1]));
      if (sources.length && result.answer.trim() !== noEvidenceAnswer(replyLocale) &&
        (!citations.length || citations.some(n=>n<1||n>sources.length)))
        fail(502, replyLocale === 'ja'
          ? '回答の参照番号が欠落または無効なため保存しませんでした。原文を確認するか、再度質問してください。'
          : '模型回答缺少引用或引用编号无效，未保存为有效答案。请查看原文或重新提问。');
      options.onDelta?.(result.answer);
    }
    const cid = id();
    elapsed = Date.now() - elapsed;
    // Current evidence follows the citation numbering rendered in the visible answer.
    // Prior-turn dependencies still invalidate history, but are not new citations.
    const key=s=>JSON.stringify([s.id,s.version,s.index,s.text]);
    const currentKeys=new Set(sources.map(key));
    const dependencies=[...sources,...new Map(inherited.filter(s=>!currentKeys.has(key(s)))
      .map(s=>[key(s),{...s,contextOnly:true}])).values()];
    // Live personal records are point-in-time results: never persist them as reusable chat context.
    const storeHistory=!options.evaluation&&governance.settings(t).storeHistory&&!dependencies.some(s=>s.liveData);
    if (storeHistory) {
      run(
        'INSERT INTO chats(id,tenant,user,assistant,question,answer,sources,mode,tokens,elapsed,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        cid,
        t,
        u,
        a.id,
        question,
        result.answer,
        JSON.stringify(dependencies),
        mode,
        result.tokens,
        elapsed,
        now(),
      );
      run('INSERT INTO chat_context VALUES(?,?,?)', cid, b.parentId || null, version || '');
    }
    const abstained = [noEvidenceAnswer('zh-CN'), noEvidenceAnswer('ja')].includes(String(result.answer).trim());
    // No evidence in the documents for a question about live data, asked of an assistant that can look data up:
    // the answer stays "no evidence" (nothing is guessed), and the line under it says to ask with the tools.
    const dataTools = (snap.config.agent?.enabled ? snap.config.agent.tools || [] : []).some((name) => name !== 'core:knowledge_search');
    if (abstained) route = { ...(route || {}), abstained: true, looked: lookedAt, ...(dataTools && asksBusinessData(question) ? { tryTools: true } : {}) };
    if (!options.evaluation) recordRoute(run, { id: cid, tenant: t, assistant: a.id, kind: 'chat', route, noAnswer: abstained });
    return {
      id: cid,
      ...result,
      sources,
      ...(options.evaluation ? {retrievedSources} : {}),
      mode,
      ...(route ? { route } : {}),
      elapsed,
      historyStored: storeHistory,
      generationUsed: !!usedModel,
    };
  }
  // AI 隐私盾 asks a person before some content goes out. Here (a model answer) there is no place to say yes,
  // so the message says where there is one: the same question asked with tools shows the confirmation.
  async function answerOrSayWhere(...args) {
    try { return await answer(...args); } catch (error) {
      if (error?.reasonCode !== 'SHIELD_CONFIRM') throw error;
      throw Object.assign(Error('隐私盾：这次要发给云端模型的内容需要人确认。请把提问方式换成“查数据（工具）”再问一次，在那里点“确认发送”'), { status: 409, reasonCode: 'SHIELD_CONFIRM' });
    }
  }
  return { visibleChat, answer: answerOrSayWhere };
}
