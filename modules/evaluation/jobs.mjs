import {id, now, fail, str, enumOf} from '../core/values.mjs';
import {transaction} from '../storage/sqlite.mjs';
import {assessTest} from './catalog.mjs';
import {diagnostic} from '../core/diagnostics.mjs';
import {cancellationContext, cancellationError, throwIfCancelled} from '../core/cancellation.mjs';

export function createEvaluationJobs(ctx) {
  const {db,get,all,run,vault,member,edit,assistant,regressionState,answer,quality,audit,busy}=ctx;
  db.exec('CREATE TABLE IF NOT EXISTS evaluation_jobs(seq INTEGER PRIMARY KEY,request_key TEXT NOT NULL,payload TEXT NOT NULL,completed INTEGER NOT NULL DEFAULT 0)');
  // Completed questions remain checkpointed. An interrupted, potentially billed call is retried only explicitly.
  run("UPDATE acceptance_runs SET state='interrupted',finished=? WHERE state='running' AND seq IN (SELECT seq FROM evaluation_jobs)",now());
  let stopping=false,active=null,current=null;
  const waiters=new Map();
  const row=seq=>get('SELECT a.*,j.payload,j.completed,j.request_key FROM acceptance_runs a JOIN evaluation_jobs j ON j.seq=a.seq WHERE a.seq=?',seq);
  const safe=j=>({seq:j.seq,state:j.state,mode:j.mode,target:j.target==='draft'?'draft':'release',total:j.total,completed:j.completed,passed:j.passed,created:j.created,finished:j.finished});
  function finish(j,state,results,error) {
    const retain=state==='interrupted';
    run('UPDATE acceptance_runs SET state=?,finished=? WHERE seq=?',state,now(),j.seq);
    if(!retain)run("UPDATE evaluation_jobs SET payload='' WHERE seq=?",j.seq);
    const waiter=waiters.get(j.seq);waiters.delete(j.seq);
    if(waiter){waiter.cleanup();error?waiter.reject(error):waiter.resolve(results);}
  }
  function checkpoint(j,payload) {
    const results=payload.results;
    transaction(db,()=>{
      run('UPDATE evaluation_jobs SET completed=?,payload=? WHERE seq=?',results.length,vault.seal(JSON.stringify(payload)),j.seq);
      run('UPDATE acceptance_runs SET passed=?,results=? WHERE seq=?',results.filter(r=>r.pass).length,
        JSON.stringify(results.map((r,i)=>({test:payload.tests[i].id,pass:r.pass,outcome:r.outcome,...(r.metrics?{metrics:r.metrics}:{}),...(r.outcome==='request_failed'?diagnostic(r):{})}))),j.seq);
    });
  }
  async function execute(j) {
    const controller=new AbortController();current={seq:j.seq,controller};busy.add(j.actor);
    run("UPDATE acceptance_runs SET state='running',finished=NULL WHERE seq=?",j.seq);
    let payload;
    const fresh=()=>{
      edit(member(j.tenant,j.actor));
      const a=assistant(j.tenant,j.assistant);
      if(regressionState(j.tenant,a,j.target).fingerprint!==j.fingerprint)fail(409,'验收期间内容发生变化，结果已失效，请重新运行');
      return a;
    };
    try {
      payload=JSON.parse(vault.open(j.payload));
      for(let i=payload.results.length;i<payload.tests.length;i++) {
        throwIfCancelled(controller.signal);
        const a=fresh(),test=payload.tests[i];
        let result;
        try {
          for(const source of [...(test.rule?.expectedSources || []),...(test.rule?.forbiddenSources || [])])
            if(!get('SELECT id FROM docs WHERE tenant=? AND assistant=? AND id=? AND deleted=0',j.tenant,j.assistant,source))fail(409,'验收来源已失效，请编辑测试题重新选择');
          const audience=test.rule?.audienceUserId, actor=audience||j.actor, perspective=member(j.tenant,actor);
          if(audience && perspective.role!=='member')fail(409,'验收员工已移除或角色变化，请重新选择');
          // Only this trusted runner supplies a draft snapshot for an employee perspective.
          // Creator remains an editor (fresh checks); no employee session or history is created.
          const r=await cancellationContext.run(controller.signal,()=>answer(j.tenant,actor,perspective,a,
            {question:test.question,draft:!audience,mode:j.mode},{snapshot:payload.snap,evaluation:true}));
          result={question:test.question,expected:test.expected,answer:r.answer,sources:r.sources,...assessTest(test,r)};
        } catch(e) {
          throwIfCancelled(controller.signal);
          result={question:test.question,expected:test.expected,answer:e.status?e.message:'验收请求失败',pass:false,outcome:'request_failed',...diagnostic(e)};
        }
        throwIfCancelled(controller.signal);fresh();
        payload.results.push(result);checkpoint(j,payload);
        // Yield between batches without holding a database transaction over network work.
        if((i+1)%5===0)await new Promise(resolve=>setImmediate(resolve));
      }
      fresh();
      const passed=payload.results.every(r=>r.pass);
      if(passed&&j.mode==='model')quality?.capture(j.tenant,j.assistant,j.seq,j.fingerprint,payload.results);
      finish(j,passed?'passed':'failed',payload.results);
      audit(j.tenant,j.actor,'完成验收 #'+j.seq+'：'+payload.results.filter(r=>r.pass).length+'/'+j.total);
    } catch(e) {
      const state=row(j.seq)?.state;
      finish(j,stopping?'interrupted':state==='cancelled'?'cancelled':e.status===409?'stale':'failed',payload?.results||[],e);
    } finally {busy.delete(j.actor);current=null;}
  }
  function wake() {
    if(stopping||active)return;
    const j=all("SELECT a.*,j.payload,j.completed,j.request_key FROM acceptance_runs a JOIN evaluation_jobs j ON j.seq=a.seq WHERE a.state='queued' ORDER BY a.seq").find(j=>!busy.has(j.actor));
    if(j)active=execute(j).finally(()=>{active=null;});
  }
  const timer=setInterval(wake,100);timer.unref();
  function cancel(j) {
    if(!['queued','running','interrupted'].includes(j.state))return safe(j);
    run("UPDATE acceptance_runs SET state='cancelled',finished=? WHERE seq=?",now(),j.seq);
    if(current?.seq===j.seq)current.controller.abort();
    else finish(j,'cancelled',[],cancellationError());
    return safe(row(j.seq));
  }
  function start({t,aid,a,u,m,body}) {
    edit(m);if(stopping)fail(503,'服务正在停止，请稍后重试');
    const target=body.target?str(body.target,100):'draft',state=regressionState(t,a,target);
    const mode=enumOf(body.mode||state.requiredMode,['retrieval','model']);
    if(!state.tests.length)fail(400,'至少添加一道测试题，空测试集不能通过验收');
    if(state.tests.length>300)fail(400,'每次验收最多300道测试题');
    if(!state.snap.docs.length)fail(400,'至少添加一份资料后再验收');
    const key=body.requestKey?str(body.requestKey,100):id();
    const prior=get('SELECT a.seq FROM acceptance_runs a JOIN evaluation_jobs j ON j.seq=a.seq WHERE a.tenant=? AND a.assistant=? AND j.request_key=?',t,aid,key);
    if(prior){const j=row(prior.seq);if(j.actor!==u.id||j.target!==target||j.mode!==mode||j.fingerprint!==state.fingerprint)fail(409,'同一请求标识不能用于不同验收');return safe(j);}
    if(busy.has(u.id)||get("SELECT seq FROM acceptance_runs WHERE actor=? AND state IN ('queued','running')",u.id))fail(429,'已有请求正在处理');
    if(get("SELECT COUNT(*) n FROM acceptance_runs WHERE tenant=? AND state IN ('queued','running','interrupted')",t).n>=5)fail(429,'待处理验收任务过多，请先完成或取消');
    const seq=transaction(db,()=>{
      const seq=Number(run('INSERT INTO acceptance_runs(tenant,assistant,target,fingerprint,mode,actor,state,total,created) VALUES(?,?,?,?,?,?,?,?,?)',t,aid,target,state.fingerprint,mode,u.id,'queued',state.tests.length,now()).lastInsertRowid);
      run('INSERT INTO evaluation_jobs VALUES(?,?,?,0)',seq,key,vault.seal(JSON.stringify({snap:state.snap,tests:state.tests,results:[]})));return seq;
    });
    if(body.background===true)return safe(row(seq));
    // Existing callers can still await results. Their disconnect cancels this synchronous request.
    const signal=cancellationContext.getStore();
    return new Promise((resolve,reject)=>{
      const abort=()=>cancel(row(seq));
      waiters.set(seq,{resolve,reject,cleanup:()=>signal?.removeEventListener('abort',abort)});
      signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    });
  }
  function routes({t,aid,u,m,p,method}) {
    edit(m);
    if(method==='GET'&&!p[6])return all('SELECT a.*,j.completed FROM acceptance_runs a JOIN evaluation_jobs j ON j.seq=a.seq WHERE a.tenant=? AND a.assistant=? ORDER BY a.seq DESC LIMIT 20',t,aid).map(safe);
    const j=row(Number(p[6]));if(!j||j.tenant!==t||j.assistant!==aid)fail(404,'验收任务不存在');
    if(method==='GET')return safe(j);
    if(method==='POST'&&p[7]==='cancel'){audit(t,u.id,'取消验收 #'+j.seq);return cancel(j);}
    if(method==='POST'&&p[7]==='resume'){
      if(j.state!=='interrupted'||!j.payload)fail(409,'只有中断的任务可以继续');
      if(j.actor!==u.id)fail(403,'请由任务创建者继续验收');
      if(regressionState(t,assistant(t,aid),j.target).fingerprint!==j.fingerprint)fail(409,'验收内容已变化，请重新运行');
      if(busy.has(u.id)||get("SELECT seq FROM acceptance_runs WHERE actor=? AND state IN ('queued','running')",u.id))fail(429,'已有请求正在处理');
      run("UPDATE acceptance_runs SET state='queued',finished=NULL WHERE seq=?",j.seq);return safe(row(j.seq));
    }
    fail(405,'不支持此操作');
  }
  return {start,routes,close:async()=>{stopping=true;clearInterval(timer);current?.controller.abort();await active;for(const [seq,w]of waiters){w.cleanup();w.reject(cancellationError());waiters.delete(seq);}}};
}
