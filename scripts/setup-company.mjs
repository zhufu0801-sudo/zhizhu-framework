// One-time setup of this computer as the company's 知筑 server, for a company without IT staff.
// Asks a few questions and then:
//   - writes .env (port, automatic encrypted backups, optional HTTPS address), keeping an old copy;
//   - creates the backup folder;
//   - optionally starts 知筑 when this Windows user signs in (a file in the Startup folder; no
//     administrator rights needed, nothing installed as a service);
//   - runs the preflight check.
// Nothing is sent anywhere. Run it while 知筑 is stopped, or restart 知筑 afterwards.
//   node scripts/setup-company.mjs          (setup-company.cmd on Windows)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ask, hidden } from './key-input.mjs';

export const root = path.resolve(import.meta.dirname, '..');

// Sets keys in the text of a .env file: existing lines are changed in place, new keys are
// appended; comments and every other line stay as they are.
export function mergeEnv(text, values) {
  const lines = String(text || '').split(/\r?\n/);
  const done = new Set();
  const out = lines.map((line) => {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (!match || !(match[1] in values)) return line;
    done.add(match[1]);
    return match[1] + '=' + values[match[1]];
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [key, value] of Object.entries(values)) if (!done.has(key)) out.push(key + '=' + value);
  return out.join('\r\n') + '\r\n';
}
export function readEnv(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/.exec(line);
    if (match) out[match[1]] = match[2].trim();
  }
  return out;
}
// The file placed in the Windows Startup folder: starts 知筑 minimised in its own window.
export function startupFile(project) {
  return ['@echo off', 'rem Starts 知筑 when this Windows user signs in. Delete this file to stop that.', 'set ZHIZHU_NO_OPEN=1', 'start "zhizhu" /min cmd /c "' + path.join(project, 'start.cmd') + '"', ''].join('\r\n');
}
export const startupPath = (appData = process.env.APPDATA || '') => path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'zhizhu-start.cmd');
export function checkOrigin(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  return url.protocol === 'https:' && url.origin === value && !url.username && !url.password;
}
// A Cloudflare Tunnel configuration that lets through only the chat apps' callbacks.
export function tunnelConfig(hookOrigin, port) {
  const host = new URL(hookOrigin).host;
  return [
    '# Cloudflare Tunnel for 知筑: only chat-app callbacks (/hooks/...) pass; everything else gets 404.',
    '# Replace the two <...> values with the ones `cloudflared tunnel create zhizhu` printed.',
    'tunnel: <TUNNEL-ID>',
    'credentials-file: <path to TUNNEL-ID.json>',
    'ingress:',
    '  - hostname: ' + host,
    '    path: ^/hooks/',
    '    service: http://127.0.0.1:' + port,
    '    originRequest:',
    '      httpHostHeader: ' + host,
    '  - service: http_status:404',
    '',
  ].join('\r\n');
}
export const newPassword = () => crypto.randomBytes(18).toString('base64url');
// The backup folder must not be inside the data folder, and the data folder not inside it.
export function separate(backup, data) {
  const a = path.resolve(backup), b = path.resolve(data);
  return a !== b && !a.startsWith(b + path.sep) && !b.startsWith(a + path.sep);
}

async function main() {
  const envFile = path.join(root, '.env');
  const before = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const current = readEnv(before);
  const data = path.resolve(root, current.ZHIZHU_DATA_DIR || 'data');
  console.log('知筑：把这台电脑设置为公司的知筑服务器');
  console.log('项目文件夹：' + root);
  console.log('数据文件夹：' + data);
  console.log('');

  const portText = await ask('端口（直接回车用 ' + (current.PORT || '4321') + '）> ');
  const port = portText || current.PORT || '4321';
  if (!/^\d{2,5}$/.test(port) || Number(port) > 65535) throw new Error('端口应为 1–65535 的数字');

  const defaultBackup = current.ZHIZHU_BACKUP_DIR || path.join(path.parse(root).root, 'zhizhu-backups');
  console.log('');
  console.log('自动备份：每天把全部数据加密备份一份。备份最好放在另一块硬盘或 U 盘；放在同一块盘只防误删，不防硬盘损坏。');
  const backupText = await ask('备份文件夹（直接回车用 ' + defaultBackup + '）> ');
  const backup = path.resolve(backupText || defaultBackup);
  if (!separate(backup, data)) throw new Error('备份文件夹不能放在数据文件夹里面，也不能包含数据文件夹');

  let password = current.ZHIZHU_BACKUP_PASSWORD || '';
  if (password) {
    const keep = (await ask('已经设置过备份密码。直接回车沿用；输入 n 回车重新设置> ')).toLowerCase();
    if (keep === 'n') password = '';
  }
  if (!password) {
    console.log('备份密码至少 16 位，恢复备份时要用，请记在公司保险的地方。直接回车会自动生成一个。');
    const first = await hidden('备份密码> ', (text) => String(text).split(/\r?\n/)[0]);
    if (!first) {
      password = newPassword();
      console.log('');
      console.log('已生成备份密码（只显示这一次，请抄下来保存好）：');
      console.log('    ' + password);
      console.log('');
    } else {
      if (first.length < 16) throw new Error('备份密码至少 16 位');
      const second = await hidden('再输入一次> ', (text) => String(text).split(/\r?\n/)[0]);
      if (second !== first) throw new Error('两次输入的备份密码不一样');
      password = first;
    }
  }
  const keepText = await ask('保留最近几份备份（直接回车用 ' + (current.ZHIZHU_BACKUP_KEEP || '14') + '）> ');
  const keep = keepText || current.ZHIZHU_BACKUP_KEEP || '14';
  if (!/^\d{1,3}$/.test(keep) || Number(keep) < 1) throw new Error('保留份数应为 1–999');

  console.log('');
  console.log('员工怎么用知筑：');
  console.log('  1. 员工在聊天软件里提问（推荐：知筑只装在这台电脑上，不对外开放网页）');
  console.log('  2. 员工用浏览器打开知筑（需要 IT 或服务商先配好 HTTPS 地址和反向代理）');
  const mode = (await ask('选 1 或 2（直接回车选 1）> ')) || '1';
  let origin = '', proxies = current.ZHIZHU_TRUSTED_PROXIES || '127.0.0.1,::1';
  if (mode === '2') {
    origin = (await ask('HTTPS 地址，例如 https://ai.example.com > ')).replace(/\/$/, '');
    if (!checkOrigin(origin)) throw new Error('地址应为 https:// 开头、不带路径的网址');
    const proxyText = await ask('反向代理的 IP（直接回车用 ' + proxies + '）> ');
    proxies = proxyText || proxies;
  } else if (mode !== '1') throw new Error('请输入 1 或 2');
  let hookOrigin = current.ZHIZHU_HOOK_ORIGIN || '';
  if (mode === '1') {
    console.log('');
    console.log('企业微信、钉钉、Slack 不需要公网地址。LINE WORKS、Chatwork、Teams、微信公众号需要一个');
    console.log('只给聊天软件用的 HTTPS 地址，可以用 Cloudflare Tunnel 免费开一个（只放行 /hooks/，网页仍不对外）。');
    const hookText = (await ask('聊天软件回调地址，例如 https://hooks.example.com（直接回车' + (hookOrigin ? '沿用 ' + hookOrigin : '跳过') + '）> ')).replace(/\/$/, '');
    if (hookText) hookOrigin = hookText;
    if (hookOrigin && !checkOrigin(hookOrigin)) throw new Error('地址应为 https:// 开头、不带路径的网址');
  } else hookOrigin = '';

  let autostart = false;
  if (process.platform === 'win32') autostart = ((await ask('开机登录后自动启动知筑？输入 y 回车开启，直接回车跳过> ')) || '').toLowerCase() === 'y';

  // Write everything only now: a cancelled run changes nothing.
  fs.mkdirSync(backup, { recursive: true });
  if (before) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    fs.copyFileSync(envFile, envFile + '.bak-' + stamp);
  }
  const values = {
    PORT: port,
    ZHIZHU_BACKUP_DIR: backup,
    ZHIZHU_BACKUP_PASSWORD: password,
    ZHIZHU_BACKUP_INTERVAL_MS: current.ZHIZHU_BACKUP_INTERVAL_MS || '86400000',
    ZHIZHU_BACKUP_KEEP: keep,
    ZHIZHU_PUBLIC_ORIGIN: origin,
    ZHIZHU_TRUSTED_PROXIES: proxies,
    ZHIZHU_HOOK_ORIGIN: hookOrigin,
  };
  fs.writeFileSync(envFile, mergeEnv(before || fs.readFileSync(path.join(root, '.env.example'), 'utf8'), values));
  console.log('');
  console.log('已写入 .env' + (before ? '（原来的文件另存为 .env.bak-…）' : ''));
  console.log('已创建备份文件夹：' + backup);
  if (hookOrigin) {
    const file = path.join(root, 'work', 'tunnel', 'cloudflared-config.yml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, tunnelConfig(hookOrigin, port));
    console.log('已生成 Cloudflare Tunnel 配置样板：' + file + '（步骤见 docs/JAPAN.md）');
  }
  if (autostart) {
    const target = startupPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, startupFile(root));
    console.log('已设置开机自动启动：' + target + '（删除这个文件即可取消）');
  }

  console.log('');
  console.log('启动前检查：');
  const node = fs.existsSync(path.join(root, 'runtime', 'node.exe')) ? path.join(root, 'runtime', 'node.exe') : process.execPath;
  const check = spawnSync(node, ['--env-file=' + envFile, path.join(root, 'scripts', 'preflight.mjs')], { cwd: root, encoding: 'utf8' });
  try {
    for (const item of JSON.parse(check.stdout).checks || []) console.log('  ' + (item.ok ? '通过' : '未通过') + '  ' + item.detail);
  } catch { console.log(check.stdout || check.stderr); }
  console.log('');
  console.log(check.status === 0 ? '设置完成。如果知筑正在运行，请关掉它的窗口，再双击 start.cmd 重新启动，新设置才会生效。' : '有检查没有通过，请按上面的提示修改后重新运行本脚本。');
  if (mode === '1') console.log('下一步：在知筑的“插件”页面启用要用的聊天软件，再到“聊天软件”页面选好回答问题的助手。');
}

if (process.argv[1] && process.argv[1].endsWith('setup-company.mjs'))
  main().catch((error) => {
    console.log('');
    console.log('没有完成（没有改动任何文件）：' + error.message);
    process.exitCode = 1;
  });
