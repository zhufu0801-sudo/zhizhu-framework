import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Kernel-owned IPC guard: a crash releases it without deleting a possibly live lock file.
export async function acquireInstance(dataDir) {
  fs.mkdirSync(dataDir,{recursive:true});
  let canonical=fs.realpathSync(dataDir);
  if(process.platform==='win32')canonical=canonical.toLowerCase();
  const name='zhizhu-'+createHash('sha256').update(canonical).digest('hex');
  if(!['win32','linux'].includes(process.platform))throw Error('正式启动入口当前支持 Windows 和 Linux');
  const socket=process.platform==='win32'?'\\\\.\\pipe\\'+name:'\0'+name;
  const server=net.createServer(connection=>connection.destroy());
  await new Promise((resolve,reject)=>{
    server.once('error',()=>reject(Error('同一数据目录已有服务运行，或无法取得实例锁；请勿用不同端口重复启动')));
    server.listen(socket,resolve);
  });
  return ()=>new Promise(resolve=>server.close(()=>resolve()));
}
