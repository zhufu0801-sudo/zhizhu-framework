import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginAdmin } from '../scripts/plugin-admin.mjs';
import { checkPlugin } from '../scripts/plugin-check.mjs';
import { harness } from './helpers/agent.mjs';

const template = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'plugin-template');

test('插件模板：原样复制就能审核、加载、启用，读写工具和页面都能用', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'template-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(template, path.join(dir, 'plugin-template'), { recursive: true });
  const h = await harness(t, { pluginDirs: [dir], grounded: false });
  await h.stop();
  pluginAdmin({ dataDir: h.dataDir, pluginDirs: [dir] }, 'approve', 'plugin-template');
  await h.restart([dir]);
  const at = h.base + '/plugins/plugin-template',
    listed = (await h.call('owner', h.base + '/plugins')).plugins.find((p) => p.name === 'plugin-template');
  assert.deepEqual([listed.status, listed.problem, listed.license, listed.bundled, listed.enabled], ['loaded', '', 'Apache-2.0', false, false]);
  await h.call('owner', at, 'PUT', { revision: 0, enabled: true, config: { label: '车间记事' } });
  assert.deepEqual(await h.call('member', h.base + '/template-notes'), { label: '车间记事', notes: [] });
  assert.deepEqual((await h.call('member', at + '/tools/template_list_notes', 'POST', {})).result, { notes: [] });
  // The write tool files a request; the note exists only after approval, and only once.
  const filed = await h.call('member', at + '/tools/template_add_note', 'POST', { arguments: { text: '3 号线换模具' } });
  assert.deepEqual([filed.pending, filed.approval.state], [true, 'pending']);
  assert.deepEqual((await h.call('member', h.base + '/template-notes')).notes, []);
  const done = await h.call('owner', h.base + '/approvals/' + filed.approval.id + '/approve', 'POST', {});
  assert.deepEqual([done.state, done.result], ['executed', { added: true, approvedBy: 'owner' }]);
  const notes = (await h.call('member', h.base + '/template-notes')).notes;
  assert.deepEqual(notes.map((n) => [n.text, n.author]), [['3 号线换模具', 'member']]);
  assert.deepEqual(await h.call('member', h.base + '/plugins/pages'), [{ plugin: 'plugin-template', href: '/plugins/plugin-template/index.html', title: { 'zh-CN': '记事（模板示例）', ja: 'メモ（テンプレート例）', en: 'Notes (template example)' } }]);
  assert.deepEqual(await h.call('owner', at + '/test', 'POST', {}), { ok: true, message: '模板插件不连接外部系统' });
  // Disabled, then the company's data in it can be removed.
  await h.call('owner', at, 'PUT', { revision: 1, enabled: false });
  await h.call('owner', at + '/data', 'DELETE', { confirm: 'plugin-template' });
  await h.call('owner', at, 'PUT', { revision: 2, enabled: true });
  assert.deepEqual((await h.call('member', h.base + '/template-notes')).notes, []);
});

test('插件检查工具：在临时环境里用真实加载器检查，说明能不能加载、声明了什么', async (t) => {
  const good = await checkPlugin(template);
  assert.deepEqual([good.name, good.ok, good.status, good.version, good.enabled], ['plugin-template', true, 'loaded', '0.1.0', true]);
  assert.deepEqual(good.tools, [{ name: 'template_list_notes', readOnly: true, access: 'all' }, { name: 'template_add_note', readOnly: false, access: 'all' }]);
  assert.deepEqual([good.pages, good.credentials], [['/plugins/plugin-template/index.html'], [{ key: 'label', type: 'text', required: false }]]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-plugins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, json, code) => {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, 'plugin.json'), JSON.stringify({ manifest: 1, name, version: '1.0.0', engine: '>=0.28.0 <1.0.0', type: 'feature', title: { 'zh-CN': name }, ...json }));
    fs.writeFileSync(path.join(dir, name, 'plugin.mjs'), code);
  };
  // A tool declared in the manifest without a handler.
  write('missing-tool', { tools: [{ name: 'do_it', title: { 'zh-CN': '做' }, description: '做一件事', readOnly: true, inputSchema: { type: 'object', additionalProperties: false, properties: {} } }] }, 'export function install(){return {}}');
  const broken = await checkPlugin(path.join(dir, 'missing-tool'));
  assert.deepEqual([broken.ok, broken.status, broken.problem], [false, 'failed', 'install 返回的 tools 须与 plugin.json 的 tools 一一对应']);
  // An unknown manifest field.
  write('bad-manifest', { colour: 'red' }, 'export function install(){return {}}');
  const invalid = await checkPlugin(path.join(dir, 'bad-manifest'));
  assert.deepEqual([invalid.ok, invalid.status], [false, 'invalid']);
  assert.match(invalid.problem, /未知字段 colour/);
  // Required settings: loads, and enabling is left to the person who has the values.
  write('needs-key', { credentials: [{ key: 'apiKey', type: 'secret', required: true, label: { 'zh-CN': '密钥' } }] }, 'export function install(){return {}}');
  const needs = await checkPlugin(path.join(dir, 'needs-key'));
  assert.deepEqual([needs.ok, needs.enabled], [true, null]);
  await assert.rejects(checkPlugin(path.join(dir, 'nothing-here')), /找不到 plugin.json/);
});
