// Stable launch and import entry point; composition lives in modules/application.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './modules/application.mjs';
import { configuredMailer } from './modules/identity/mail.mjs';
import {modelRequest} from './modules/models/provider.mjs';
import {acquireInstance} from './modules/storage/instance.mjs';
export { createApp };
const root = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4321);
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('PORT 必须为 0–65535 的整数');
  const dataDir=path.resolve(process.env.ZHIZHU_DATA_DIR || path.join(root,'data'));
  const firstRun=!fs.existsSync(path.join(dataDir,'zhizhu.sqlite'));
  const releaseInstance=await acquireInstance(dataDir);
  let app;
  try { app = createApp({ dataDir, publicOrigin: process.env.ZHIZHU_PUBLIC_ORIGIN, hookOrigin: process.env.ZHIZHU_HOOK_ORIGIN, teamsEmulatorPort: process.env.ZHIZHU_TEAMS_EMULATOR === '1' ? port : undefined,
    trustedProxies:(process.env.ZHIZHU_TRUSTED_PROXIES || '').split(',').map(ip=>ip.trim()).filter(Boolean),
    frameOrigins:(process.env.ZHIZHU_FRAME_ORIGINS || '').split(',').map(x=>x.trim()).filter(Boolean),
    sendMail:configuredMailer(),accountOrigin:process.env.ZHIZHU_PUBLIC_ORIGIN,
    deliverAlert:process.env.ZHIZHU_ALERT_WEBHOOK?event=>modelRequest({mode:'cloud',baseUrl:process.env.ZHIZHU_ALERT_WEBHOOK},process.env.ZHIZHU_ALERT_TOKEN,'',event,{ackOnly:true,timeout:10000}):undefined,
    pluginDirs:(process.env.ZHIZHU_PLUGIN_DIRS||'').split(path.delimiter).map(dir=>dir.trim()).filter(Boolean),
    // Hot-plug packs (docs/HOT-PLUG.md): the folder next to plugins/ unless another is named; 'off' switches them off.
    packsDir:process.env.ZHIZHU_PACKS_DIR==='off'?'':path.resolve(process.env.ZHIZHU_PACKS_DIR||path.join(root,'packs')),
    packAdminTenants:(process.env.ZHIZHU_PACK_ADMIN_TENANTS||'').split(',').map(x=>x.trim()).filter(Boolean),
    // Uploading a pack from the plugins page; 'off' leaves only the folder on the server.
    packUpload:process.env.ZHIZHU_PACK_UPLOAD!=='off',
    // 资料文件夹同步 (docs/DOC-FOLDERS.md): each company's own folders live below doc-sync/ next to the program unless
    // another directory is named ('off' switches the feature off); ZHIZHU_DOC_SYNC_ROOTS lists other folders
    // (a shared drive) that the first company, or those in ZHIZHU_DOC_SYNC_TENANTS, may also sync.
    docFolderDir:process.env.ZHIZHU_DOC_SYNC_DIR==='off'?'':path.resolve(process.env.ZHIZHU_DOC_SYNC_DIR||path.join(root,'doc-sync')),
    docFolderRoots:(process.env.ZHIZHU_DOC_SYNC_ROOTS||'').split(path.delimiter).map(dir=>dir.trim()).filter(Boolean),
    docFolderTenants:(process.env.ZHIZHU_DOC_SYNC_TENANTS||'').split(',').map(x=>x.trim()).filter(Boolean),
    // Minutes without activity before a login ends: 30 unless set (5 to 10080). A PC used by one person for
    // trials may set it long; a shared or public server should leave it.
    sessionIdleMinutes:process.env.ZHIZHU_SESSION_IDLE_MINUTES,
    // Single sign-on for Teable and other tools: [{id,secret,redirectUris,name,tenants?}] (docs/TEABLE-SSO.md).
    oidcClients:process.env.ZHIZHU_OIDC_CLIENTS?JSON.parse(process.env.ZHIZHU_OIDC_CLIENTS):undefined,
    backupOptions:process.env.ZHIZHU_BACKUP_DIR?{directory:process.env.ZHIZHU_BACKUP_DIR,password:process.env.ZHIZHU_BACKUP_PASSWORD,intervalMs:Number(process.env.ZHIZHU_BACKUP_INTERVAL_MS||86400000),keep:Number(process.env.ZHIZHU_BACKUP_KEEP||7),
      // 异地备份 (S3-compatible), optional.
      offsite:process.env.ZHIZHU_OFFSITE_ENDPOINT?{endpoint:process.env.ZHIZHU_OFFSITE_ENDPOINT,bucket:process.env.ZHIZHU_OFFSITE_BUCKET,region:process.env.ZHIZHU_OFFSITE_REGION||'auto',accessKeyId:process.env.ZHIZHU_OFFSITE_ACCESS_KEY_ID,secretAccessKey:process.env.ZHIZHU_OFFSITE_SECRET_ACCESS_KEY,prefix:process.env.ZHIZHU_OFFSITE_PREFIX||'zhizhu/',keep:Number(process.env.ZHIZHU_OFFSITE_KEEP||14)}:null}:undefined,
  }); } catch(e) {await releaseInstance();throw e;}
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => { console.error('服务停止超时；未完成任务将在下次启动检查'); process.exit(1); }, 30000);
    deadline.unref();
    try { await app.close(); process.exitCode = 0; }
    catch { console.error('服务停止时清理失败'); process.exitCode = 1; }
    finally { await releaseInstance();clearTimeout(deadline); }
  };
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, shutdown);
  app.server.on('error',async()=>{console.error('监听失败，请检查端口是否占用');await shutdown();process.exitCode=1;});
  app.server.listen(port, '127.0.0.1', () => {
    const local = 'http://127.0.0.1:' + app.server.address().port;
    console.log(
      `知筑企业知识助手：${process.env.ZHIZHU_PUBLIC_ORIGIN || local}\n数据目录：${dataDir}\n回环监听；公司访问通过 HTTPS 反向代理。模型无自动云端回退。`,
    );
    // --open（双击 start.cmd 时）：启动好了再打开浏览器，第一次直接到首次使用向导；打不开也不影响服务
    if (process.argv.includes('--open')) {
      const url = local + (firstRun ? '/setup' : '/');
      const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
      spawn(cmd, args, { stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {});
    }
  });
}
