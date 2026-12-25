import {fail} from '../core/values.mjs';
import {listModels} from '../models/provider.mjs';
export function createSetupRoutes({get,all,owner,member,session,gateStatus,rate}){
 return async({req,t,u,m,method,p})=>{
  owner(m);
  if(method==='POST'&&p[4]==='local-models'){
   rate('setup-models:'+t,5);
   const models=await listModels({mode:'local',protocol:'ollama',baseUrl:'http://127.0.0.1:11434'},'');
   if(session(req)?.id!==u.id)fail(401,'会话已失效，请重新登录');owner(member(t,u.id));return {models};
  }
  if(method==='GET'){
   const model=JSON.parse(get('SELECT model FROM tenants WHERE id=?',t).model);
   return {modelConfigured:!!model.baseUrl&&!!model.model,modelChecked:get('SELECT state FROM model_checks WHERE tenant=? AND revision=?',t,model.revision||0)?.state==='passed',
    employees:get("SELECT COUNT(*) n FROM members WHERE tenant=? AND role NOT IN ('owner','implementer')",t).n,
    assistants:all('SELECT * FROM assistants WHERE tenant=? AND deleted=0',t).map(a=>({id:a.id,name:a.name,published:!!a.release,gate:gateStatus(t,a)})),
    databases:get('SELECT COUNT(*) n FROM data_connections WHERE tenant=? AND enabled=1',t).n};
  }fail(404,'接口不存在');
 };
}
