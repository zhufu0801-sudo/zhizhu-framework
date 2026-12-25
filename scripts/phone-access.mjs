// Temporary phone access: gives the 知筑 on this computer a temporary https://….trycloudflare.com address
// (a Cloudflare quick tunnel), so a phone can open it, sign in and add it to the home screen.
//
//   node scripts/phone-access.mjs [port of 知筑, default 4321]
//
// Needs cloudflared.exe (Cloudflare's own program) in work/tools/ or on PATH. Nothing about 知筑 changes and it is
// not restarted. The address works while this window is open: close the window (or press Ctrl+C) and it is gone
// for everyone. Every new start gives a new address. It also stops by itself after ZHIZHU_PHONE_HOURS (default 8).
// Anyone who has the address reaches the sign-in page, so share it only with the people who should use it.
// Known limits of quick tunnels: answers arrive in one piece rather than word by word, and Cloudflare gives no
// uptime guarantee. For everyday use by a company, use its own domain (see docs/MOBILE.md).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startPhoneProxy } from './phone-proxy.mjs';

const root = path.resolve(import.meta.dirname, '..');
const target = Number(process.argv[2] || 4321), relayPort = 4460;
const hours = Number(process.env.ZHIZHU_PHONE_HOURS || 8);
const local = path.join(root, 'work', 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const exe = fs.existsSync(local) ? local : 'cloudflared';
const note = path.join(root, 'work', 'mobile', 'url.txt');
fs.mkdirSync(path.dirname(note), { recursive: true });

const health = await fetch('http://127.0.0.1:' + target + '/api/health').then((r) => r.ok).catch(() => false);
if (!health) {
  console.log('知筑没有在 ' + target + ' 端口运行。请先启动知筑，再运行这个窗口。');
  process.exit(1);
}

const relay = startPhoneProxy({ target, port: relayPort });
const tunnel = spawn(exe, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + relayPort], { stdio: ['ignore', 'pipe', 'pipe'] });
let address = '';
const read = (chunk) => {
  const found = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (found && !address) {
    address = found[0];
    fs.writeFileSync(note, address + '\n');
    console.log('\n==============================================================');
    console.log('  手机用的临时地址：');
    console.log('  ' + address);
    console.log('==============================================================');
    console.log('  在手机浏览器打开这个地址（iPhone 用 Safari），登录后可以“添加到主屏幕”。');
    console.log('  关掉这个窗口，地址就失效；下次打开会是新地址。');
    console.log('  知道地址的人都能看到登录页，请只发给要用的人。\n');
  }
};
tunnel.stdout.on('data', read);
tunnel.stderr.on('data', read);
tunnel.on('error', (error) => { console.log('cloudflared 启动失败：' + error.message); stop(1); });
tunnel.on('exit', (code) => { if (!stopping) { console.log('cloudflared 已退出（' + code + '），手机地址失效。'); stop(1); } });
console.log('正在申请临时地址，请稍等……');

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  try { tunnel.kill(); } catch {}
  relay.close();
  try { fs.unlinkSync(note); } catch {}
  setTimeout(() => process.exit(code), 500);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stop(0));
setTimeout(() => { console.log('已到 ' + hours + ' 小时，自动关闭手机地址。'); stop(0); }, hours * 3600000).unref?.();
setInterval(() => {}, 60000);
