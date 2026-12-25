import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {verifiedBackup} from './backup-process.mjs';
import {checkOffsite,sendOffsite} from './offsite.mjs';
// A backup is due when the last good one is older than the interval (or there is none). That is asked shortly after
// start and then every hour at most, not counted from start: a service restarted more often than the interval
// (every update restarts it) would otherwise never reach its first backup. After a failure the next try waits
// (six hours at most), so a broken destination does not alert every hour.
export function createScheduledBackup({dataDir,directory,password,intervalMs=86400000,keep=7,onFailure=()=>{},startDelayMs=60000,offsite=null,onOffsiteFailure=()=>{}}) {
 if(!directory)return {status:()=>({configured:false}),close:async()=>{},run:async()=>{throw Error('未配置自动备份')}};
 const dest=path.resolve(directory),source=path.resolve(dataDir);
 if(dest===source||dest.startsWith(source+path.sep)||source.startsWith(dest+path.sep))throw Error('自动备份目录必须独立于数据目录');
 if(!Number.isInteger(keep)||keep<1||keep>365||!Number.isInteger(intervalMs)||intervalMs<60000||typeof password!=='string'||password.length<16)throw Error('自动备份配置无效');
 fs.mkdirSync(dest,{recursive:true});if(fs.lstatSync(dest).isSymbolicLink())throw Error('自动备份目录不能为符号链接');
 const prefix='zhizhu-'+crypto.createHash('sha256').update(source).digest('hex').slice(0,16)+'-';
 let active=null,stopped=false;const remote=checkOffsite(offsite);const state={configured:true,running:false,lastSuccess:null,lastFailure:null,offsite:remote?{configured:true,target:remote.url.host+'/'+remote.bucket+'/'+remote.prefix,keep:remote.keep,lastSuccess:null,lastFailure:null,error:''}:{configured:false}};
 const statusFile=path.join(source,'backup-status.json'),destinationDigest=crypto.createHash('sha256').update(dest).digest('hex');
 try{if(fs.statSync(statusFile).size<4096){const saved=JSON.parse(fs.readFileSync(statusFile,'utf8'));if(saved.destinationDigest===destinationDigest)for(const key of ['lastSuccess','lastFailure'])if(typeof saved[key]==='string'&&Number.isFinite(Date.parse(saved[key])))state[key]=saved[key];}}catch{}
 function persist(){const temp=statusFile+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(temp,JSON.stringify({...state,running:false,destinationDigest}),{flag:'wx',mode:0o600});fs.renameSync(temp,statusFile);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
 async function execute(){
   state.running=true;
   const name=prefix+Date.now()+'-'+crypto.randomUUID()+'.zzbackup',target=path.join(dest,name);
   let verifyDir;
   try{
     verifyDir=fs.mkdtempSync(path.join(dest,'.verify-'));
     await verifiedBackup(source,target+'.pending',password,verifyDir);
     fs.renameSync(target+'.pending',target);
     // Only rotate regular files from this source namespace, after successful restore verification.
     const files=fs.readdirSync(dest).filter(n=>n.startsWith(prefix)&&/^zhizhu-[a-f0-9]{16}-\d+-[a-f0-9-]{36}\.zzbackup$/.test(n)).filter(n=>fs.lstatSync(path.join(dest,n)).isFile()&&!fs.lstatSync(path.join(dest,n)).isSymbolicLink()).sort();
     for(const n of files.slice(0,Math.max(0,files.length-keep)))fs.unlinkSync(path.join(dest,n));
     state.lastSuccess=new Date().toISOString();state.lastFailure=null;persist();
     // 异地备份: the same encrypted file, copied elsewhere. Its failure does not undo the local backup.
     let sent=null;
     if(remote){try{sent=await sendOffsite(remote,target,name);state.offsite={...state.offsite,lastSuccess:new Date().toISOString(),lastFailure:null,error:''};}catch(e){state.offsite={...state.offsite,lastFailure:new Date().toISOString(),error:String(e?.message||e).slice(0,200)};try{onOffsiteFailure(state.offsite.error);}catch{}}}
     return {ok:true,file:name,...(sent?{offsite:sent}:{})};
   }catch(e){state.lastFailure=new Date().toISOString();try{persist();}catch{}try{onFailure();}catch{}throw Error('自动备份或恢复校验失败，请检查目录、口令和磁盘空间');}
   finally{state.running=false;if(fs.existsSync(target+'.pending'))fs.unlinkSync(target+'.pending');if(verifyDir&&path.dirname(verifyDir)===dest&&path.basename(verifyDir).startsWith('.verify-'))fs.rmSync(verifyDir,{recursive:true,force:true});}
 }
 const run=()=>{if(stopped)throw Error('备份服务已关闭');if(!active)active=execute().finally(()=>{active=null;});return active;};
 const age=(iso)=>iso?Date.now()-Date.parse(iso):Infinity,retryMs=Math.min(intervalMs,21600000);
 const due=()=>age(state.lastSuccess)>=intervalMs&&age(state.lastFailure)>=retryMs;
 const check=()=>{if(!stopped&&!active&&due())run().catch(()=>{});};
 const first=setTimeout(check,Math.max(0,startDelayMs));first.unref();
 const timer=setInterval(check,Math.min(intervalMs,3600000));timer.unref();
 return {status:()=>({...state}),run,close:async()=>{stopped=true;clearTimeout(first);clearInterval(timer);await active?.catch(()=>{});}};
}
