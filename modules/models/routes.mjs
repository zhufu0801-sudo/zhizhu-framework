import { id, str, enumOf } from '../core/values.mjs';
import { validateEndpoint, listModels, generateGrounded } from '../models/provider.mjs';
import { reasonCode } from '../core/diagnostics.mjs';
import { generationSettings } from './config.mjs';
import { fail } from '../core/values.mjs';
export function createModelRoutes({ db, get, run, audit, owner, member, vault, rate, governance }) {
  db.exec('CREATE TABLE IF NOT EXISTS model_checks(tenant TEXT PRIMARY KEY,revision INTEGER,state TEXT,checked TEXT,reason TEXT)');
  return async function handle({ req, res, url, p, method, body, u, t, m, aid, a, sub, resource }) {
    if (resource === 'model') {
      owner(m);
      const stored = get('SELECT model FROM tenants WHERE id=?', t).model, conf = JSON.parse(stored);
      if (method === 'GET') {
        const { secret, ...safe } = conf;
        const check=get('SELECT revision,state,checked,reason FROM model_checks WHERE tenant=?',t);
        return { ...safe, ...generationSettings(conf), revision:conf.revision||0, hasKey: !!secret,check:check?.revision===(conf.revision||0)?check:null };
      }
      if (method === 'PUT') {
        if(body.revision!==undefined && body.revision!==(conf.revision||0))fail(409,'模型配置已变化，请刷新后重试');
        const next = {
          mode: enumOf(body.mode, ['local', 'cloud']),
          protocol: enumOf(body.protocol, ['ollama', 'compatible', 'responses']),
          baseUrl: str(body.baseUrl, 500),
          model: str(body.model, 200),
          ...generationSettings(body),
          revision:(conf.revision||0)+1,
        };
        next.baseUrl = await validateEndpoint(next);
        owner(member(t,u.id));
        if(get('SELECT model FROM tenants WHERE id=?',t).model!==stored)fail(409,'模型配置已变化，请刷新后重试');
        if (body.clearKey) next.secret = '';
        else
          next.secret = body.apiKey
            ? vault.seal(str(body.apiKey, 1000))
            : conf.baseUrl === next.baseUrl
              ? conf.secret || ''
              : '';
        run('UPDATE tenants SET model=? WHERE id=?', JSON.stringify(next), t);
        audit(t, u.id, `更新模型配置（${next.mode}，${next.protocol}）`);
        return { ok: true };
      }
      if (p[4] === 'test' && method === 'POST') {
        rate('modeltest:' + t, 10);
        const models = await listModels(conf, vault.open(conf.secret));
        owner(member(t,u.id));
        if(get('SELECT model FROM tenants WHERE id=?',t).model!==stored)fail(409,'模型配置已变化，请刷新后重试');
        audit(t, u.id, '完成模型连接测试');
        return { models, selectedAvailable: models.includes(conf.model) };
      }
      if(p[4]==='probe' && method==='POST') {
        if(body.confirm!==true)fail(400,'请确认生成测试会消耗模型额度');
        rate('modelprobe:'+t,5);
        const recheck=()=>{owner(member(t,u.id));if(get('SELECT model FROM tenants WHERE id=?',t).model!==stored)fail(409,'模型配置已变化，请刷新后重试');};
        const save=(state,reason)=>run('INSERT INTO model_checks(tenant,revision,state,checked,reason) VALUES(?,?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,state=excluded.state,checked=excluded.checked,reason=excluded.reason',t,conf.revision||0,state,new Date().toISOString(),reason);
        try {
          const result=await governance.track(t,u.id,'','model_test',()=>generateGrounded(conf,vault.open(conf.secret),{mission:'连接诊断，仅核对测试资料',tone:'简洁',grounded:true,answerLanguage:'zh-CN'},'测试资料中的连接状态是什么？',[{id:'connection-fixture',name:'虚构连接测试',version:1,text:'连接状态为正常。'}],[],undefined,recheck));
          recheck();save('passed','');audit(t,u.id,'完成模型生成测试');
          return {ok:true,tokens:result.tokens,traceId:result.traceId};
        }catch(e){recheck();save('failed',reasonCode(e));throw e;}
      }
    }
    return undefined;
  };
}
