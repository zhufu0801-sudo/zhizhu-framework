import { id, now, fail, str, enumOf, hash } from '../core/values.mjs';
import { transaction } from '../storage/sqlite.mjs';
import { configBody } from '../assistants/config.mjs';
import { expiry } from '../knowledge/quality.mjs';
import {restoreStructure} from '../knowledge/structure-backup.mjs';
import {readTests,testRule} from '../evaluation/catalog.mjs';
export function createBackupRoutes({ db, all, run, snapshot, docs, audit, owner }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (resource === 'backup' && method === 'GET') {
      owner(m);
      audit(t, u.id, '导出企业内容备份');
      return {
        format: 'zhizhu-local-content-v1',
        created: now(),
        company: m.name,
        assistants: all('SELECT * FROM assistants WHERE tenant=? AND deleted=0', t).map((a) => ({
          ...snapshot(t, a),
          qualityRequired:!!all('SELECT enabled FROM quality_policy WHERE tenant=? AND assistant=?',t,a.id)[0]?.enabled,
          docs: docs(t, a.id),
          standardAnswers:all('SELECT question,aliases,answer,quotes FROM standard_answers WHERE tenant=? AND assistant=?',t,a.id).map(s=>({...s,aliases:JSON.parse(s.aliases),quotes:JSON.parse(s.quotes)})),
          structure: (()=>{const row=all('SELECT body FROM knowledge_structures WHERE tenant=? AND assistant=?',t,a.id)[0];return row?JSON.parse(row.body):undefined;})(),
          wiki: all(
            'SELECT title,body,deps,(SELECT doc FROM wiki_source_summaries s WHERE s.page=wiki_pages.id AND s.tenant=wiki_pages.tenant AND s.assistant=wiki_pages.assistant) summarySource FROM wiki_pages WHERE tenant=? AND assistant=? AND archived=0',
            t,
            a.id,
          ).map((p) => ({ ...p, deps: JSON.parse(p.deps) })),
          tests: readTests(all,t,a.id),
        })),
      };
    }
    if (resource === 'restore' && method === 'POST') {
      owner(m);
      if (
        body.format !== 'zhizhu-local-content-v1' ||
        !Array.isArray(body.assistants) ||
        body.assistants.length > 50
      )
        fail(400, '备份格式错误，最多恢复 50 个助手');
      transaction(db, () => {
        for (const item of body.assistants) {
          const config = configBody(item.config),
            aid = id();
          config.name += '（恢复）';
          if(item.qualityRequired!==undefined&&typeof item.qualityRequired!=='boolean')fail(400,'质量评审设置无效');
          run(
            'INSERT INTO assistants(id,tenant,name,config) VALUES(?,?,?,?)',
            aid,
            t,
            config.name,
            JSON.stringify(config),
          );
          if (!Array.isArray(item.docs) || item.docs.length > 300) fail(400, '资料结构错误');
          if(item.qualityRequired)run('INSERT INTO quality_policy VALUES(?,?,1,1)',t,aid);
          const mapped = new Map();
          for (const d of item.docs) {
            const did = id(),
              expires = expiry(d.expires);
            run(
              'INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,0,?)',
              did,
              t,
              aid,
              str(d.name, 100),
              str(d.category || '未分类', 80),
              enumOf(d.access, ['all', 'admin']),
              str(d.text, 600000),
              1,
              now(),
            );
            if(d.departmentRestricted){run('INSERT INTO doc_scope VALUES(?,?,1)',t,did);} // Restore restricted without granting unrelated department identities.
            if (expires) run('INSERT INTO doc_policies VALUES(?,?,?)', t, did, expires);
            if(d.classification!==undefined)run('INSERT INTO doc_classifications VALUES(?,?,?)',t,did,enumOf(d.classification,['internal','restricted']));
            mapped.set(d.id, { id: did, original: d });
            if(d.origin && typeof d.origin==='object')run('INSERT INTO knowledge_origins VALUES(?,?,?)',t,did,JSON.stringify({
              kind:str(d.origin.kind||'package',20),sourceId:str(d.origin.sourceId||d.id,200),
              service:str(d.origin.service||'',80,false),collection:str(d.origin.collection||'',100,false),
              importedAt:str(d.origin.importedAt||'',40,false),
            }));
          }
          if(item.structure)run('INSERT INTO knowledge_structures VALUES(?,?,1,?,0)',t,aid,JSON.stringify(restoreStructure(item.structure,mapped)));
          if(item.standardAnswers!==undefined&&(!Array.isArray(item.standardAnswers)||item.standardAnswers.length>100))fail(400,'标准答案备份格式无效');
          for(const standard of item.standardAnswers||[]){
            if(!Array.isArray(standard.aliases)||standard.aliases.length>20||!Array.isArray(standard.quotes)||!standard.quotes.length||standard.quotes.length>12)fail(400,'标准答案备份格式无效');
            const quotes=standard.quotes.map(q=>{
              const source=mapped.get(q.document),quote=str(q.quote,4000),original=source?.original;
              return {document:source?.id||id(),quote,source:{id:source?.id||id(),name:original?.name||'未绑定来源',
                version:original&&original.version===q.source?.version&&hash(original.text)===q.source?.digest&&original.text.includes(quote)?1:-1,
                digest:original?hash(original.text):'',access:original?.access||'admin',expires:original?.expires||''}};
            });
            run('INSERT INTO standard_answers VALUES(?,?,?,?,?,?,?,?,1,0,?)',id(),t,aid,str(standard.question,500),JSON.stringify(standard.aliases.map(q=>str(q,500))),str(standard.answer,4000),JSON.stringify(quotes.map(q=>q.source)),JSON.stringify(quotes),now());
          }
          if (item.wiki !== undefined && (!Array.isArray(item.wiki) || item.wiki.length > 100))
            fail(400, 'Wiki 备份结构错误');
          for (const w of item.wiki || []) {
            if (!Array.isArray(w.deps) || w.deps.length > 12) fail(400, 'Wiki 来源结构错误');
            const deps = w.deps.map((s) => {
              const source = mapped.get(s.id);
              return {
                id: source?.id || id(),
                name: str(s.name, 100),
                version:
                  source &&
                  source.original.version === s.version &&
                  hash(source.original.text) === s.digest
                    ? 1
                    : -1,
                digest: str(s.digest, 64),
                access: enumOf(s.access, ['all', 'admin']),
                expires: expiry(s.expires),
              };
            });
            const pageId = id();
            run(
              'INSERT INTO wiki_pages(id,tenant,assistant,title,body,deps,updated) VALUES(?,?,?,?,?,?,?)',
              pageId,
              t,
              aid,
              str(w.title, 100),
              str(w.body, 30000, false),
              JSON.stringify(deps),
              now(),
            );
            if (w.summarySource != null) {
              const source = mapped.get(w.summarySource);
              if (!source) fail(400, '摘要关联来源不存在');
              run('INSERT INTO wiki_source_summaries VALUES(?,?,?,?)', t, aid, source.id, pageId);
            }
          }
          if(!Array.isArray(item.tests || []) || (item.tests || []).length>300)fail(400,'备份测试题格式错误，最多300题');
          for (const test of item.tests || []) {
            const rule=testRule(test.rule),tid=id();
            for(const key of ['expectedSources','forbiddenSources']) rule[key]=rule[key].map(source=>{
              // A deleted source may legitimately be absent from a content backup.
              // Keep an unbound identity so the test fails closed until explicitly repaired.
              return mapped.get(source)?.id || 'unbound:'+id();
            });
            // Never attach a restored test to a coincidentally matching employee identity.
            if(rule.audienceUserId)rule.audienceUserId='unbound';
            const expected=str(test.expected || '',1000,rule.kind==='keywords');
            if(rule.kind==='keywords' && !expected.split('|').some(s=>s.trim()))fail(400,'测试至少需要一个非空关键词');
            run('INSERT INTO tests(id,tenant,assistant,question,expected) VALUES(?,?,?,?,?)',tid,t,aid,str(test.question,2000),expected);
            run('INSERT INTO test_assertions(test,body) VALUES(?,?)',tid,JSON.stringify(rule));
          }
        }
        audit(t, u.id, '从备份恢复助手（新建草稿，不覆盖现有数据）');
      });
      return { ok: true };
    }
    return undefined;
  };
}
