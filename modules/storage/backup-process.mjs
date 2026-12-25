import {fork} from 'node:child_process';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';

// Compression, encryption and restore verification run outside the HTTP process.
export function verifiedBackup(source,target,password,verifyDir) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'zhizhu-backup-worker-'));
  const env={PATH:'',TEMP:temp,TMP:temp,TMPDIR:temp};
  for(const key of ['SystemRoot','WINDIR'])if(process.env[key])env[key]=process.env[key];
  return new Promise((resolve,reject)=>{
    const worker=fork(new URL('./backup-worker.mjs',import.meta.url),[],{env,execArgv:['--max-old-space-size=1024'],windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
    let result,error;
    const timer=setTimeout(()=>{error=Error('备份超过执行时限');worker.kill();},1800000);timer.unref();
    worker.on('message',m=>{if(m.ok)result=m.result;else error=Error('自动备份或恢复校验失败');});
    worker.on('error',()=>{error=Error('无法启动备份进程');});
    worker.on('close',code=>{
      clearTimeout(timer);
      try{if(path.dirname(temp)===path.resolve(os.tmpdir())&&path.basename(temp).startsWith('zhizhu-backup-worker-'))fs.rmSync(temp,{recursive:true,force:true,maxRetries:3,retryDelay:50});}catch{error ||= Error('无法清理备份临时目录');}
      if(error||code!==0||!result)reject(error||Error('备份进程未完成'));else resolve(result);
    });
    worker.send({source,target,password,verifyDir},e=>{if(e){error=Error('无法启动备份任务');worker.kill();}});
  });
}
