import { VERSION } from '../core/version.mjs';
export function createOperationRoutes({ all, get, edit, operate, backups, publicOrigin, mailConfigured }) {
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if(resource==='diagnostics' && method==='GET') {
      operate(m);
      const model=JSON.parse(get('SELECT model FROM tenants WHERE id=?',t).model),check=get('SELECT revision,state,checked,reason FROM model_checks WHERE tenant=?',t);
      return {version:VERSION,database:'ready',deployment:publicOrigin?'https-proxy':'local',singleInstance:true,mailConfigured,backup:backups.status(),model:{configured:!!(model.baseUrl&&model.model),mode:model.mode||'local',protocol:model.protocol||'ollama',revision:model.revision||0,check:check?.revision===(model.revision||0)?check:null},imports:all('SELECT state,COUNT(*) AS count FROM import_jobs WHERE tenant=? GROUP BY state',t),wiki:all('SELECT state,COUNT(*) AS count FROM wiki_jobs WHERE tenant=? GROUP BY state',t)};
    }
    if (resource === 'audit') {
      edit(m);
      return all(
        'SELECT a.action,a.created,u.name,c.seq,c.hash FROM audits a LEFT JOIN users u ON a.user=u.id LEFT JOIN audit_chain c ON c.audit=a.id WHERE a.tenant=? ORDER BY a.created DESC,c.seq DESC LIMIT 200',
        t,
      );
    }
    if (resource === 'stats') {
      edit(m);
      return {
        chats: get(
          'SELECT COUNT(*) AS n,COALESCE(SUM(tokens),0) AS tokens,COALESCE(AVG(elapsed),0) AS latency FROM chats WHERE tenant=?',
          t,
        ),
        // Marks on knowledge answers (chats) and on answers that looked data up (agent_runs), newest first.
        feedback: all(
          // kind says which test set the question can go into (knowledge or tool-use acceptance); tested, whether
          // that assistant already has a test with the same question, so a wrong answer is turned into a test once.
          'SELECT * FROM (SELECT c.id,c.question,c.feedback,c.created,a.name,a.id AS assistant,\'chat\' AS kind,EXISTS(SELECT 1 FROM tests x WHERE x.tenant=c.tenant AND x.assistant=c.assistant AND x.question=c.question) AS tested FROM chats c JOIN assistants a ON a.id=c.assistant WHERE c.tenant=? AND c.feedback<>? UNION ALL SELECT r.id,r.question,r.feedback,r.created,a.name,a.id AS assistant,\'agent\' AS kind,EXISTS(SELECT 1 FROM agent_tests x WHERE x.tenant=r.tenant AND x.assistant=r.assistant AND x.question=r.question) AS tested FROM agent_runs r JOIN assistants a ON a.id=r.assistant WHERE r.tenant=? AND r.feedback<>?) ORDER BY created DESC LIMIT 50',
          t,
          '',
          t,
          '',
        ),
        docs: get('SELECT COUNT(*) AS n FROM docs WHERE tenant=? AND deleted=0', t).n,
      };
    }
    return undefined;
  };
}
