// For plugin developers: checks one plugin folder without touching any real data.
// The folder is copied into a temporary installation, approved there and loaded
// by the real loader; the report says whether it loads and what it declares.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../modules/application.mjs';
import { pluginAdmin } from './plugin-admin.mjs';

export async function checkPlugin(folder) {
  const source = path.resolve(folder),
    name = path.basename(source);
  if (!fs.existsSync(path.join(source, 'plugin.json'))) throw Error('找不到 plugin.json：' + source);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-check-')),
    dataDir = path.join(dir, 'data'),
    plugins = path.join(dir, 'plugins');
  let app;
  try {
    fs.cpSync(source, path.join(plugins, name), { recursive: true });
    // First start creates the database; approval is a server-side step, as in a real installation.
    await createApp({ dataDir, pluginDirs: [plugins] }).close();
    const listed = pluginAdmin({ dataDir, pluginDirs: [plugins] }, 'list').find((r) => r.name === name);
    if (listed && ['unapproved', 'changed'].includes(listed.status)) pluginAdmin({ dataDir, pluginDirs: [plugins] }, 'approve', name);
    app = createApp({ dataDir, pluginDirs: [plugins] });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    let cookie = '';
    const call = async (route, method = 'GET', body) => {
      const response = await fetch(origin + '/api' + route, { method, headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return { status: response.status, data: await response.json() };
    };
    await call('/register', 'POST', { email: 'check@plugin.test', password: 'plugin-check-password', name: 'check', company: 'plugin check' });
    const tenant = (await call('/me')).data.workspaces[0].id,
      base = '/workspaces/' + tenant + '/plugins',
      found = (await call(base)).data.plugins.find((p) => p.name === name);
    if (!found) return { name, ok: false, status: 'invalid', problem: '加载器没有发现这个插件（文件夹里需要有 plugin.json）' };
    const report = {
      name, ok: found.status === 'loaded', status: found.status, problem: found.problem, version: found.version || '', type: found.type || '', engine: found.engine || '',
      tools: (found.tools || []).map((tool) => ({ name: tool.name, readOnly: tool.readOnly, access: tool.access })),
      pages: (found.pages || []).map((page) => page.href), provides: found.provides || [], requires: found.requires || [],
      credentials: (found.credentials || []).map((c) => ({ key: c.key, type: c.type, required: c.required })), enabled: null, enableProblem: '',
    };
    // Enabling runs onEnable and the settings checks. Plugins with required settings are left alone.
    if (report.ok && !report.credentials.some((c) => c.required)) {
      const enabled = await call(base + '/' + name, 'PUT', { revision: found.revision, enabled: true });
      report.enabled = enabled.status === 200;
      if (!report.enabled) report.enableProblem = String(enabled.data.error || '');
    }
    return report;
  } finally {
    await app?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw Error('用法：node scripts/plugin-check.mjs <插件文件夹>');
    const report = await checkPlugin(process.argv[2]);
    console.log(report.name + '  ' + (report.version || '') + '  ' + (report.ok ? '可以加载' : '不能加载：' + report.problem));
    if (report.ok) {
      console.log('类型 ' + report.type + '，支持核心版本 ' + report.engine);
      for (const tool of report.tools) console.log('工具 ' + tool.name + '  ' + (tool.readOnly ? '只读' : '写操作（需审批）') + '  ' + (tool.access === 'all' ? '全员' : '管理员和编辑者'));
      for (const page of report.pages) console.log('页面 ' + page);
      if (report.provides.length) console.log('提供数据 ' + report.provides.join(', '));
      if (report.requires.length) console.log('需要数据 ' + report.requires.join(', '));
      for (const c of report.credentials) console.log('设置项 ' + c.key + '  ' + c.type + (c.required ? '  必填' : ''));
      console.log(report.enabled === null ? '有必填设置项，没有尝试启用' : report.enabled ? '启用成功' : '启用失败：' + report.enableProblem);
    }
    if (!report.ok || report.enabled === false) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
