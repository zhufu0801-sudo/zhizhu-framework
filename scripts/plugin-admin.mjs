// Server-operator tool for third-party plugins; never exposed through an HTTP route.
// Stop the service first: approvals take effect at the next start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { queries, transaction } from '../modules/storage/sqlite.mjs';
import { acquireInstance } from '../modules/storage/instance.mjs';
import { now } from '../modules/core/values.mjs';
import { installPluginSchema, scanPlugins } from '../modules/plugins/service.mjs';
import { satisfies } from '../modules/plugins/manifest.mjs';
import { dropPluginTables, pluginTables } from '../modules/plugins/store.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const usage = `用法（先停止服务）：
  node scripts/plugin-admin.mjs list                  列出插件及其状态
  node scripts/plugin-admin.mjs approve <名称>        审核并允许加载当前这份插件文件
  node scripts/plugin-admin.mjs revoke <名称>         撤销审核，下次启动不再加载
  node scripts/plugin-admin.mjs drop-data <名称> --yes 删除该插件的全部数据表和各企业设置
  node scripts/plugin-admin.mjs check-upgrade <版本>  升级核心之前：检查各插件是否声明支持该版本
环境变量：ZHIZHU_DATA_DIR（默认 ./data）、ZHIZHU_PLUGIN_DIRS（额外的插件目录）、ZHIZHU_PACKS_DIR（扩展包文件夹，默认 ./packs）`;

export function pluginAdmin({ dataDir, root = appRoot, pluginDirs = [] }, command, name, { yes = false } = {}) {
  const file = path.join(fs.realpathSync(dataDir), 'zhizhu.sqlite');
  if (!fs.statSync(file).isFile()) throw Error('数据库不存在');
  const db = new DatabaseSync(file);
  try {
    installPluginSchema(db);
    const { get, all, run } = queries(db);
    const records = scanPlugins({ roots: [path.join(root, 'plugins'), ...pluginDirs.map((dir) => path.resolve(dir))], get });
    if (command === 'list')
      return records.map((r) => ({ name: r.name, version: r.manifest?.version || '', kind: r.bundled ? 'bundled' : 'third-party', status: r.status === 'pending' ? 'ready' : r.status, problem: r.problem, digest: r.digest }));
    if (command === 'check-upgrade') {
      if (typeof name !== 'string' || !/^\d+\.\d+\.\d+$/.test(name)) throw Error('请指定目标版本，例如 0.26.0');
      // Bundled plugins are replaced with the core; what matters most is the third-party ones kept across the upgrade.
      return records.filter((r) => r.manifest && !r.duplicate).map((r) => ({ name: r.name, version: r.manifest.version, kind: r.bundled ? 'bundled' : 'third-party', engine: r.manifest.engine, compatible: satisfies(name, r.manifest.engine) }));
    }
    if (typeof name !== 'string' || !name) throw Error('请指定插件名称');
    const record = records.find((r) => r.name === name && !r.duplicate);
    if (command === 'approve') {
      if (!record) throw Error('没有找到插件 ' + name);
      if (record.bundled) throw Error('内置插件随版本发布，不需要审核');
      if (record.status === 'pending') return { name, digest: record.digest, changed: false };
      if (!['unapproved', 'changed'].includes(record.status)) throw Error('插件不能审核：' + record.problem);
      run('INSERT INTO plugin_approvals(plugin,version,digest,approved) VALUES(?,?,?,?) ON CONFLICT(plugin) DO UPDATE SET version=excluded.version,digest=excluded.digest,approved=excluded.approved',
        name, record.manifest.version, record.digest, now());
      return { name, version: record.manifest.version, digest: record.digest, changed: true };
    }
    if (command === 'revoke') return { name, changed: Number(run('DELETE FROM plugin_approvals WHERE plugin=?', name).changes) > 0 };
    if (command === 'drop-data') {
      if (!yes) throw Error('将删除数据表：' + (pluginTables(all, name).join(', ') || '（无）') + '。确认请追加 --yes');
      return transaction(db, () => {
        const tables = dropPluginTables(db, all, name);
        run('DELETE FROM plugin_state WHERE plugin=?', name);
        run('DELETE FROM plugin_settings WHERE plugin=?', name);
        return { name, tables };
      });
    }
    throw Error(usage);
  } finally { db.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2),
    name = rest.find((arg) => !arg.startsWith('--')),
    dataDir = path.resolve(process.env.ZHIZHU_DATA_DIR || path.join(appRoot, 'data'));
  let release;
  try {
    if (!command) throw Error(usage);
    release = await acquireInstance(dataDir);
    const result = pluginAdmin(
      // The packs folder too (docs/HOT-PLUG.md): a pack can be confirmed here as well as on the plugins page.
      { dataDir, pluginDirs: [...(process.env.ZHIZHU_PLUGIN_DIRS || '').split(path.delimiter).map((dir) => dir.trim()).filter(Boolean), ...(process.env.ZHIZHU_PACKS_DIR === 'off' ? [] : [path.resolve(process.env.ZHIZHU_PACKS_DIR || path.join(appRoot, 'packs'))])] },
      command, name, { yes: rest.includes('--yes') },
    );
    if (command === 'list') for (const r of result) console.log([r.name, r.version, r.kind, r.status, r.problem].filter(Boolean).join('  '));
    else if (command === 'check-upgrade') {
      for (const r of result) console.log([r.name, r.version, r.kind, r.engine, r.compatible ? '支持' : '不支持，需要先升级插件'].join('  '));
      if (result.some((r) => !r.compatible)) process.exitCode = 2;
    }
    else console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally { await release?.(); }
}
