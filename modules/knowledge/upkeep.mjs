// 5 知识库补缺:
//   D2  a new document takes the place of an old one (旧的作废留档): the old one stops being used in answers at once,
//       stays readable, says which document replaced it, and can be put back. Done through the document's expiry,
//       which every answer path already honours (permissions.allowed), so nothing can still quote it.
//   D2  an answer that finds the documents disagree (status conflict) tells the owners of the documents it cited.
//   E8  capability gaps: what the assistants could not do — tools that failed, numbers that could not be checked,
//       AI requests people rejected, data answers marked wrong — counted per thing, for the results page.
import { fail, str, now, localDay } from '../core/values.mjs';

export const CONFLICT_LINES = ['资料记载存在冲突，需要负责人核实。', '資料の記載が一致していないため、担当者による確認が必要です。'];
const yesterday = () => localDay(-1);

export function createUpkeep(context) {
  const { db, get, all, run, audit } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS doc_supersedes(tenant TEXT NOT NULL,doc TEXT NOT NULL,by_doc TEXT NOT NULL,previous_expiry TEXT NOT NULL DEFAULT '',at TEXT NOT NULL,actor TEXT NOT NULL,PRIMARY KEY(tenant,doc));`);

  const docOf = (t, aid, id) => get('SELECT id,name,version FROM docs WHERE id=? AND tenant=? AND assistant=? AND deleted=0', String(id || ''), t, aid);
  const ownerOf = (t, doc) => get('SELECT owner FROM doc_reviews WHERE tenant=? AND doc=?', t, doc)?.owner || '';
  const editors = (t) => all("SELECT user FROM members WHERE tenant=? AND role IN ('owner','editor')", t).map((x) => x.user);

  function supersede(t, u, aid, docId, byId) {
    const old = docOf(t, aid, docId) || fail(404, '资料不存在');
    const by = docOf(t, aid, byId) || fail(400, '请选择取代它的新资料');
    if (old.id === by.id) fail(400, '资料不能取代它自己');
    if (get('SELECT 1 FROM doc_supersedes WHERE tenant=? AND doc=?', t, by.id)) fail(409, '新资料本身已被取代，请选择现行的资料');
    if (get('SELECT 1 FROM doc_supersedes WHERE tenant=? AND doc=?', t, old.id)) fail(409, '这份资料已经被取代了');
    const previous = get('SELECT expires FROM doc_policies WHERE tenant=? AND doc=?', t, old.id)?.expires || '';
    db.exec('BEGIN');
    try {
      run('INSERT INTO doc_supersedes(tenant,doc,by_doc,previous_expiry,at,actor) VALUES(?,?,?,?,?,?)', t, old.id, by.id, previous, now(), u.id);
      // Expired yesterday: from now on no answer, test or wiki page can use it (the expiry check is "before today").
      run('INSERT INTO doc_policies VALUES(?,?,?) ON CONFLICT(tenant,doc) DO UPDATE SET expires=excluded.expires', t, old.id, yesterday());
      run('UPDATE docs SET version=version+1,updated=? WHERE id=? AND tenant=?', now(), old.id, t);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    audit(t, u.id, '资料「' + old.name + '」被「' + by.name + '」取代（旧资料停用、留档）');
    const owner = ownerOf(t, old.id);
    if (owner && owner !== u.id) context.notifications?.notify(t, [owner], { kind: 'alert', link: '/?page=docs', title: { 'zh-CN': '你负责的资料被新资料取代了', ja: '担当の資料が新しい資料に置き換えられました', en: 'A document you own was replaced' }, body: '「' + old.name + '」→「' + by.name + '」' });
    return { doc: old.id, by: { id: by.id, name: by.name } };
  }
  function restore(t, u, aid, docId) {
    const old = docOf(t, aid, docId) || fail(404, '资料不存在');
    const row = get('SELECT * FROM doc_supersedes WHERE tenant=? AND doc=?', t, old.id) || fail(404, '这份资料没有被取代');
    db.exec('BEGIN');
    try {
      if (row.previous_expiry) run('UPDATE doc_policies SET expires=? WHERE tenant=? AND doc=?', row.previous_expiry, t, old.id);
      else run('DELETE FROM doc_policies WHERE tenant=? AND doc=?', t, old.id);
      run('DELETE FROM doc_supersedes WHERE tenant=? AND doc=?', t, old.id);
      run('UPDATE docs SET version=version+1,updated=? WHERE id=? AND tenant=?', now(), old.id, t);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    audit(t, u.id, '恢复使用资料「' + old.name + '」（撤销取代）');
    return { restored: true };
  }
  // For the document list: which documents were replaced, by which.
  function replaced(t, aid) {
    return Object.fromEntries(all('SELECT s.doc,s.by_doc,s.at,d.name FROM doc_supersedes s JOIN docs d ON d.id=s.by_doc AND d.tenant=s.tenant WHERE s.tenant=? AND d.assistant=?', t, aid)
      .map((r) => [r.doc, { by: r.by_doc, name: r.name, at: r.at }]));
  }

  // An answer that says the documents disagree: the owners of the cited documents (else administrators and editors)
  // are told once per question, with both document names, so the conflict is settled in the documents.
  function conflictNotice(t, assistantName, question, answer, sources = []) {
    if (!CONFLICT_LINES.some((line) => String(answer || '').includes(line)) || !context.notifications) return 0;
    const docs = [...new Map(sources.filter((s) => s?.id && !s.contextOnly && !String(s.id).includes(':')).map((s) => [s.id, s])).values()];
    const names = docs.map((d) => get('SELECT name FROM docs WHERE id=? AND tenant=?', d.id, t)?.name).filter(Boolean);
    const owners = [...new Set(docs.map((d) => ownerOf(t, d.id)).filter(Boolean))].filter((x) => editors(t).includes(x));
    return context.notifications.notify(t, owners.length ? owners : editors(t), {
      kind: 'alert', link: '/?page=docs',
      title: { 'zh-CN': '资料之间有冲突，请核实', ja: '資料同士の記載が食い違っています', en: 'Documents disagree: please check' },
      body: ((q, list) => ({
        'zh-CN': '问题：' + q + '。' + (names.length ? '涉及：' + list + '。' : '') + (assistantName ? '助手：' + assistantName + '。' : '') + '核实后可以把过时的一份标为“被取代”。',
        ja: '質問：' + q + '。' + (names.length ? '対象：' + list + '。' : '') + (assistantName ? 'アシスタント：' + assistantName + '。' : '') + '確認後、古い方を「置き換え済み」にできます。',
        en: 'Question: ' + q + '. ' + (names.length ? 'Documents: ' + list + '. ' : '') + (assistantName ? 'Assistant: ' + assistantName + '. ' : '') + 'After checking, the outdated one can be marked as replaced.',
      }))(String(question).replace(/\s+/g, ' ').slice(0, 40), names.map((n) => '「' + n + '」').join('、')),
    });
  }

  // A plugin answers in Chinese and its own page carries the Japanese and English wording (public/i18n.js with
  // MESSAGES = [[中文, 日本語, English], …]). When a loaded plugin ships that file, the row says where it is, so the
  // results page can show the plugin's error in the reader's language as well.
  const wordsOf = (tool) => {
    const name = /^plugin:([a-z0-9][a-z0-9-]{0,63}):/.exec(String(tool || ''))?.[1], path = name && '/plugins/' + name + '/i18n.js';
    return path && context.plugins?.asset?.(path) ? path : '';
  };
  // E8: over the period, what the assistants could not do, most frequent first.
  function capabilityGaps(t, since) {
    const rows = [];
    const failed = new Map();
    let unchecked = 0, wrong = 0;
    for (const r of all('SELECT steps,checks,feedback FROM agent_runs WHERE tenant=? AND created>=? AND version NOT LIKE ?', t, since, 'draft:%')) {
      let steps = [], check = {};
      try { steps = JSON.parse(r.steps || '[]'); } catch {}
      try { check = JSON.parse(r.checks || '{}') || {}; } catch {}
      for (const s of steps) if (s && !s.ok && !s.pending) {
        const key = s.title?.['zh-CN'] || s.tool || s.name || '?';
        const g = failed.get(key) || { count: 0, error: '', title: s.title && typeof s.title === 'object' ? s.title : null, words: wordsOf(s.tool) };
        g.count++; g.error = String(s.error || '').slice(0, 120) || g.error;
        failed.set(key, g);
      }
      if (check.missing?.length) unchecked++;
      if (r.feedback === '有误') wrong++;
    }
    for (const [tool, g] of failed) rows.push({ kind: 'tool_failed', what: tool, ...(g.title ? { title: g.title } : {}), count: g.count, detail: g.error, ...(g.words ? { words: g.words } : {}) });
    if (unchecked) rows.push({ kind: 'unchecked', what: '', count: unchecked, detail: '' });
    if (wrong) rows.push({ kind: 'data_wrong', what: '', count: wrong, detail: '' });
    for (const r of all("SELECT tool,titles,COUNT(*) n FROM approvals WHERE tenant=? AND created>=? AND source='agent' AND state='rejected' GROUP BY tool", t, since)) {
      let title = r.tool, names = null;
      try { names = JSON.parse(r.titles).tool || null; title = names?.['zh-CN'] || r.tool; } catch {}
      rows.push({ kind: 'rejected', what: title, ...(names && typeof names === 'object' ? { title: names } : {}), count: r.n, detail: '' });
    }
    return rows.sort((a, b) => b.count - a.count).slice(0, 12);
  }
  return { supersede, restore, replaced, conflictNotice, capabilityGaps };
}

// Body of a supersede request, checked: { by: <document id> }.
export const supersedeBody = (body = {}) => str(String(body.by || ''), 100, false);
