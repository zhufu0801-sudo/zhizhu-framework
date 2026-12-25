import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createClientAddress} from '../modules/security/client-address.mjs';
export function preflight(env=process.env){
 const checks=[];const add=(name,ok,detail)=>checks.push({name,ok,detail});
 add('node',Number(process.versions.node.split('.')[0])>=24,'需要 Node.js 24+');
 add('platform',['win32','linux'].includes(process.platform),'正式入口支持 Windows / Linux 单实例');
 const port=Number(env.PORT||4321);add('port',Number.isInteger(port)&&port>=1&&port<=65535,'公司监听端口应为 1–65535');
 try{createClientAddress((env.ZHIZHU_TRUSTED_PROXIES||'').split(',').map(s=>s.trim()).filter(Boolean));add('trustedProxies',true,'只信任显式代理 IP');}catch{add('trustedProxies',false,'代理列表必须填写有效 IP');}
 let origin=true;if(env.ZHIZHU_PUBLIC_ORIGIN)try{const u=new URL(env.ZHIZHU_PUBLIC_ORIGIN);origin=u.protocol==='https:'&&u.origin===env.ZHIZHU_PUBLIC_ORIGIN&&!u.username&&!u.password;}catch{origin=false;}
 let hook=true;if(env.ZHIZHU_HOOK_ORIGIN)try{const u=new URL(env.ZHIZHU_HOOK_ORIGIN);hook=u.protocol==='https:'&&u.origin===env.ZHIZHU_HOOK_ORIGIN&&!u.username&&!u.password;}catch{hook=false;}
 if(env.ZHIZHU_HOOK_ORIGIN)add('hookOrigin',hook,'聊天软件回调地址须为 HTTPS origin；只有 /hooks/ 可以从这个地址访问');
 add('origin',origin,env.ZHIZHU_PUBLIC_ORIGIN?'HTTPS origin 格式检查；证书和代理仍须实际访问验证':'本机初始化模式，尚未面向公司开放');
 const data=path.resolve(env.ZHIZHU_DATA_DIR||'data');let parent=data;while(!fs.existsSync(parent)&&path.dirname(parent)!==parent)parent=path.dirname(parent);
 try{fs.accessSync(parent,fs.constants.R_OK|fs.constants.W_OK);add('dataAccess',true,'数据目录父级可读写');}catch{add('dataAccess',false,'数据目录父级不可读写');}
 add('masterKey',!fs.existsSync(path.join(data,'zhizhu.sqlite'))||fs.existsSync(path.join(data,'master.key')),'已有数据库必须同时保留 master.key；预检不打开数据库');
 if(env.ZHIZHU_BACKUP_DIR){const backup=path.resolve(env.ZHIZHU_BACKUP_DIR);add('backupPath',backup!==data&&!backup.startsWith(data+path.sep)&&!data.startsWith(backup+path.sep),'备份目录应独立于数据目录');add('backupPassword',(env.ZHIZHU_BACKUP_PASSWORD||'').length>=16&&(env.ZHIZHU_BACKUP_PASSWORD||'').length<=1024,'备份口令需为 16–1024 字符');const interval=Number(env.ZHIZHU_BACKUP_INTERVAL_MS||86400000),keep=Number(env.ZHIZHU_BACKUP_KEEP||7);add('backupSchedule',Number.isInteger(interval)&&interval>=60000&&Number.isInteger(keep)&&keep>=1&&keep<=365,'备份周期至少 60 秒，保留 1–365 份');}
 else add('backupConfigured',!env.ZHIZHU_PUBLIC_ORIGIN,'公司部署应先配置独立自动备份；预检不发起备份');
 if(env.ZHIZHU_SMTP_HOST)add('smtp',!!(env.ZHIZHU_SMTP_USER&&env.ZHIZHU_SMTP_PASSWORD&&env.ZHIZHU_MAIL_FROM)&&[465,587].includes(Number(env.ZHIZHU_SMTP_PORT||465)),'SMTP 配置完整且使用 TLS 端口；不会发送邮件');
 if(env.ZHIZHU_ALERT_WEBHOOK){let ok=false;try{const u=new URL(env.ZHIZHU_ALERT_WEBHOOK);ok=u.protocol==='https:'&&!u.username&&!u.password;}catch{}add('alert',ok,'外部告警须使用 HTTPS；不会投递测试事件');}
 for(const dir of (env.ZHIZHU_PLUGIN_DIRS||'').split(path.delimiter).map(s=>s.trim()).filter(Boolean)){let ok=false;try{ok=fs.statSync(dir).isDirectory();}catch{}add('pluginDir',ok,'额外插件目录必须存在；第三方插件须先审核才会加载');}
 return {ok:checks.every(x=>x.ok),checks};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const report=preflight();console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;}
