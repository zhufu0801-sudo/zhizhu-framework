import test from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {once} from 'node:events';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';
test('正式入口注册SIGINT/SIGTERM处理器并正常关闭监听进程',async()=>{
 for(const signal of ['SIGINT','SIGTERM']){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entry-shutdown-'));
  const entry=new URL('../server.mjs',import.meta.url),script=`process.argv[1]=${JSON.stringify(fileURLToPath(entry))};await import(${JSON.stringify(entry.href)});process.on('message',signal=>{process.emit(signal);process.emit(signal);process.disconnect();});`;
  // Windows kill() terminates abruptly. Deliver the process event through IPC to test the real entry's handlers.
  const child=spawn(process.execPath,['--input-type=module','-e',script],{env:{...process.env,PORT:'0',ZHIZHU_DATA_DIR:dir,ZHIZHU_PUBLIC_ORIGIN:'',ZHIZHU_BACKUP_DIR:'',ZHIZHU_SMTP_HOST:'',ZHIZHU_ALERT_WEBHOOK:'',ZHIZHU_TRUSTED_PROXIES:''},stdio:['ignore','pipe','pipe','ipc'],windowsHide:true});
  const exit=once(child,'exit');let timer;
  try{
   await Promise.race([once(child.stdout,'data'),exit.then(()=>{throw Error('入口提前退出');})]);
   child.send(signal);
   const [code]=await Promise.race([exit,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('停机超时')),5000);})]);
   assert.equal(code,0);assert(fs.existsSync(path.join(dir,'zhizhu.sqlite')));
  }finally{clearTimeout(timer);if(child.exitCode===null)child.kill();await exit;fs.rmSync(dir,{recursive:true,force:true});}
 }
});
