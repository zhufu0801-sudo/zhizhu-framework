// Read-only MCP connector. Runs as a bundled plugin.
// A company can keep several connections. Each has a short key; its tools are
// addressed as <key>.<tool>. The original single-connection interface (/mcp,
// /mcp/discover, /mcp/grant, /mcp/call with a bare tool name) keeps working and
// refers to the connection whose key is "default".
import { id, now, hash, fail, str } from '../../modules/core/values.mjs';
import { VERSION } from '../../modules/core/version.mjs';
import { transaction } from '../../modules/storage/sqlite.mjs';
import { modelRequest, validateEndpoint } from '../../modules/models/provider.mjs';
import { schemaCheck, argumentsCheck } from '../../modules/plugins/tool-schema.mjs';
const protocol = '2025-11-25';
const KEY = /^[a-z][a-z0-9-]{0,19}$/,
  DEFAULT_KEY = 'default',
  MAX_CONNECTIONS = 10;

export function installMcpSchema(db) {
  const columns = db.prepare('PRAGMA table_info(mcp_connections)').all().map((column) => column.name),
    create = (name) =>
      `CREATE TABLE ${name}(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,slug TEXT NOT NULL,name TEXT NOT NULL,revision TEXT NOT NULL,config TEXT NOT NULL,grants TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(tenant,slug))`;
  if (!columns.length) db.exec(create('mcp_connections'));
  else if (!columns.includes('id'))
    // Up to 0.20.0 there was one row per company. It is kept, with its address, key and grants, as "default".
    transaction(db, () => {
      db.exec('DROP TABLE IF EXISTS mcp_connections_next');
      db.exec(create('mcp_connections_next'));
      const insert = db.prepare('INSERT INTO mcp_connections_next VALUES(?,?,?,?,?,?,?,?)');
      for (const row of db.prepare('SELECT * FROM mcp_connections').all())
        insert.run(id(), row.tenant, DEFAULT_KEY, '默认连接', row.revision || id(), row.config || '{}', row.grants || '[]', now());
      db.exec('DROP TABLE mcp_connections; ALTER TABLE mcp_connections_next RENAME TO mcp_connections');
    });
}

export function createMcp({ db, get, all, run, owner, operate, member, audit, vault, governance, rate }) {
  installMcpSchema(db);
  const list = (t) => all('SELECT * FROM mcp_connections WHERE tenant=? ORDER BY created,id', t),
    byId = (t, cid) => get('SELECT * FROM mcp_connections WHERE tenant=? AND id=?', t, cid),
    bySlug = (t, slug) => get('SELECT * FROM mcp_connections WHERE tenant=? AND slug=?', t, slug);
  const safe = (row) =>
    row
      ? {
          id: row.id,
          key: row.slug,
          name: row.name,
          revision: row.revision,
          ...JSON.parse(row.config),
          secret: undefined,
          hasKey: !!JSON.parse(row.config).secret,
          grants: JSON.parse(row.grants),
        }
      : { revision: '', enabled: false, mode: 'local', baseUrl: '', grants: [] };
  const enabled = (row) => !!row && !!JSON.parse(row.config).enabled;
  async function session(row) {
    const config = JSON.parse(row.config),
      key = vault.open(config.secret),
      headers = { Accept: 'application/json, text/event-stream' };
    async function rpc(method, params, notification = false) {
      const requestId = id();
      const r = await modelRequest(
        config,
        key,
        '',
        {
          jsonrpc: '2.0',
          ...(notification ? {} : { id: requestId }),
          method,
          ...(params ? { params } : {}),
        },
        {
          headers,
          metadata: true,
          empty: notification,
          timeout: 15000,
          rpcId: notification ? undefined : requestId,
        },
      );
      if (r.headers['mcp-session-id']) {
        const s = r.headers['mcp-session-id'];
        if (typeof s !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(s)) fail(502, 'MCP 会话标识无效');
        headers['Mcp-Session-Id'] = s;
      }
      if (notification) return;
      if (
        r.value?.jsonrpc !== '2.0' ||
        r.value.id !== requestId ||
        r.value.error ||
        !r.value.result
      )
        fail(502, 'MCP 请求失败或响应格式不受支持');
      return r.value.result;
    }
    const init = await rpc('initialize', {
      protocolVersion: protocol,
      capabilities: {},
      clientInfo: { name: 'zhizhu-readonly', version: VERSION },
    });
    if (init.protocolVersion !== protocol || !init.capabilities?.tools)
      fail(502, 'MCP 版本或工具能力不兼容');
    headers['MCP-Protocol-Version'] = protocol;
    await rpc('notifications/initialized', null, true);
    const listing = await rpc('tools/list', {});
    if (!Array.isArray(listing.tools) || listing.tools.length > 100 || listing.nextCursor)
      fail(502, '工具列表过大或需要分页，当前连接器不支持');
    const tools = listing.tools
      .filter((x) => typeof x.name === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(x.name))
      .map((x) => ({
        name: x.name,
        description: String(x.description || '').slice(0, 2000),
        inputSchema: x.inputSchema,
        annotations: x.annotations || {},
        fingerprint: hash(
          JSON.stringify({
            name: x.name,
            inputSchema: x.inputSchema,
            annotations: x.annotations,
            description: x.description,
          }),
        ),
      }));
    return { rpc, tools };
  }
  // One checked, read-only tool call. The HTTP route and the agent both go through here.
  async function execute(t, userId, row, grant, args) {
    const s = await session(row),
      liveTool = s.tools.find((x) => x.name === grant.name);
    const current = () => {
      const role = member(t, userId).role;
      if (byId(t, row.id)?.revision !== row.revision || role === 'implementer' || (grant.access !== 'all' && role === 'member'))
        fail(409, '工具权限或连接已变化');
    };
    current();
    if (liveTool?.fingerprint !== grant.fingerprint) fail(409, '工具定义已变化，需重新授权');
    const result = await s.rpc('tools/call', { name: grant.name, arguments: args });
    current();
    if (result.isError) fail(502, '工具执行失败');
    if (
      !Array.isArray(result.content) ||
      result.content.some((x) => x.type !== 'text' || typeof x.text !== 'string')
    )
      fail(502, '工具返回了不支持的内容');
    const text = result.content.map((x) => x.text).join('\n');
    if (text.length > 20000) fail(502, '工具结果过大');
    return { tool: grant.name, text, readOnly: true };
  }
  // Saving address, network range or key always clears the grants: they were given for the old endpoint.
  async function save(t, u, row, body, created) {
    if (body.revision !== (row?.revision || '')) fail(409, '连接已变化，请刷新');
    if (typeof body.enabled !== 'boolean') fail(400, '连接状态无效');
    const old = row ? JSON.parse(row.config) : {},
      name = body.name === undefined ? row?.name || created.name : str(body.name, 60);
    const config = {
      enabled: body.enabled,
      mode: body.mode || 'local',
      baseUrl: body.baseUrl || old.baseUrl || '',
      secret: body.clearKey ? '' : body.apiKey ? vault.seal(str(body.apiKey, 2000)) : old.secret || '',
    };
    if (config.enabled) config.baseUrl = await validateEndpoint(config);
    if (!body.apiKey && (config.baseUrl !== old.baseUrl || config.mode !== old.mode)) config.secret = '';
    operate(member(t, u.id));
    const live = row ? byId(t, row.id) : bySlug(t, created.slug);
    if ((live?.revision || '') !== (row?.revision || '')) fail(409, '连接在保存期间发生变化');
    if (row) run('UPDATE mcp_connections SET name=?,revision=?,config=?,grants=? WHERE id=? AND tenant=?', name, id(), JSON.stringify(config), '[]', row.id, t);
    else run('INSERT INTO mcp_connections VALUES(?,?,?,?,?,?,?,?)', id(), t, created.slug, name, id(), JSON.stringify(config), '[]', now());
    audit(t, u.id, '更新 MCP 连接并清除工具授权');
    return safe(row ? byId(t, row.id) : bySlug(t, created.slug));
  }
  async function discover(t, row) {
    if (!enabled(row)) fail(409, 'MCP 连接未启用');
    rate('mcp-discover:' + t, 10);
    return (await session(row)).tools;
  }
  async function grant(t, u, row, body) {
    if (!enabled(row)) fail(409, 'MCP 连接未启用');
    if (body.revision !== row.revision || body.confirmReadOnly !== true)
      fail(409, '请刷新连接并确认工具接口只读');
    if (!['all', 'admin'].includes(body.access)) fail(400, '工具权限无效');
    const tool = (await session(row)).tools.find(
      (x) => x.name === body.name && x.fingerprint === body.fingerprint,
    );
    owner(member(t, u.id));
    if (!tool || tool.annotations.readOnlyHint !== true || tool.annotations.destructiveHint !== false)
      fail(400, '工具未声明只读或定义已变化');
    schemaCheck(tool.inputSchema);
    if (byId(t, row.id)?.revision !== row.revision) fail(409, '连接在授权期间发生变化');
    const grants = JSON.parse(row.grants).filter((x) => x.name !== tool.name);
    grants.push({ ...tool, access: body.access });
    run('UPDATE mcp_connections SET grants=?,revision=? WHERE id=? AND tenant=?', JSON.stringify(grants), id(), row.id, t);
    audit(t, u.id, '授权只读 MCP 工具');
    return safe(byId(t, row.id));
  }
  // Granted tools of every enabled connection this role may use. A connection to a
  // cloud endpoint is an external destination: its tools receive whatever arguments are sent.
  function granted(t, role) {
    const out = [];
    // Maintenance staff set up connections; they do not use the tools.
    if (role === 'implementer') return out;
    for (const row of list(t)) {
      const config = JSON.parse(row.config);
      if (!config.enabled) continue;
      for (const g of JSON.parse(row.grants))
        if (g.access === 'all' || role !== 'member')
          out.push({ name: row.slug + '.' + g.name, label: row.name + ' · ' + g.name, description: g.description, inputSchema: g.inputSchema, access: g.access, external: config.mode === 'cloud' });
    }
    return out;
  }
  // "<key>.<tool>" names a tool on one connection; a name without a known key
  // in front is a tool on the default connection, as before multiple connections existed.
  function resolve(t, name) {
    const text = typeof name === 'string' ? name : '',
      dot = text.indexOf('.');
    if (dot > 0) {
      const row = bySlug(t, text.slice(0, dot)),
        found = row && JSON.parse(row.grants).find((x) => x.name === text.slice(dot + 1));
      if (found) return { row, grant: found };
    }
    const row = bySlug(t, DEFAULT_KEY);
    return { row, grant: row ? JSON.parse(row.grants).find((x) => x.name === text) : undefined };
  }
  function authorised(t, role, name) {
    const { row, grant: found } = resolve(t, name);
    if (!enabled(row)) fail(409, 'MCP 连接未启用');
    if (!found || role === 'implementer' || (found.access !== 'all' && role === 'member')) fail(403, '工具未授权');
    return { row, grant: found };
  }
  const handle = async function ({ t, m, u, method, p, body }) {
    const action = p[4];
    if (action === 'tools' && method === 'GET')
      return granted(t, m.role).map(({ name, label, inputSchema, description }) => ({ name, label, inputSchema, description }));
    if (action === 'call' && method === 'POST') {
      const { row, grant: found } = authorised(t, m.role, body.name);
      argumentsCheck(found.inputSchema, body.arguments);
      return governance.track(t, u.id, '', 'mcp', () => execute(t, u.id, row, found, body.arguments));
    }
    if (action === 'connections') {
      // Setting up a connection is technical work. Which of its tools people may use is decided by the company administrator.
      operate(m);
      const cid = p[5],
        sub = p[6];
      if (!cid) {
        if (method === 'GET') return list(t).map(safe);
        if (method === 'POST') {
          const slug = typeof body.key === 'string' && KEY.test(body.key) ? body.key : fail(400, '连接标识须为 1–20 位小写字母、数字或连字符，并以字母开头'),
            name = str(body.name, 60);
          if (bySlug(t, slug)) fail(409, '连接标识已存在');
          if (list(t).length >= MAX_CONNECTIONS) fail(400, 'MCP 连接数量已达上限');
          run('INSERT INTO mcp_connections VALUES(?,?,?,?,?,?,?,?)', id(), t, slug, name, id(), JSON.stringify({ enabled: false, mode: 'local', baseUrl: '', secret: '' }), '[]', now());
          audit(t, u.id, '新增 MCP 连接 ' + slug);
          return safe(bySlug(t, slug));
        }
        return undefined;
      }
      const row = byId(t, cid);
      if (!row) fail(404, 'MCP 连接不存在');
      if (!sub) {
        if (method === 'GET') return safe(row);
        if (method === 'PUT') return save(t, u, row, body);
        if (method === 'DELETE') {
          if (body.revision !== row.revision) fail(409, '连接已变化，请刷新');
          run('DELETE FROM mcp_connections WHERE id=? AND tenant=?', row.id, t);
          audit(t, u.id, '删除 MCP 连接 ' + row.slug);
          return { ok: true };
        }
      }
      if (sub === 'discover' && method === 'POST') return discover(t, row);
      if (sub === 'grant' && method === 'POST') {
        owner(m);
        return grant(t, u, row, body);
      }
      if (sub === 'revoke' && method === 'POST') {
        owner(m);
        if (body.revision !== row.revision) fail(409, '连接已变化，请刷新');
        const grants = JSON.parse(row.grants);
        if (!grants.some((x) => x.name === body.name)) fail(404, '工具未授权');
        run('UPDATE mcp_connections SET grants=?,revision=? WHERE id=? AND tenant=?', JSON.stringify(grants.filter((x) => x.name !== body.name)), id(), row.id, t);
        audit(t, u.id, '撤销 MCP 工具授权');
        return safe(byId(t, row.id));
      }
      return undefined;
    }
    // Single-connection interface kept for existing integrations: the "default" connection.
    const row = bySlug(t, DEFAULT_KEY);
    if (!action) {
      owner(m);
      if (method === 'GET') return safe(row);
      if (method === 'PUT') {
        if (!row && list(t).length >= MAX_CONNECTIONS) fail(400, 'MCP 连接数量已达上限');
        return save(t, u, row, body, { slug: DEFAULT_KEY, name: '默认连接' });
      }
    }
    if (action === 'discover' && method === 'POST') {
      owner(m);
      return discover(t, row);
    }
    if (action === 'grant' && method === 'POST') {
      owner(m);
      return grant(t, u, row, body);
    }
    return undefined;
  };
  // Configuration file of the maintenance console: connections without keys and without grants.
  // Granting tools is decided again, by the company administrator, wherever the file is imported.
  handle.exportConfig = (t) => ({
    connections: list(t).map((row) => {
      const config = JSON.parse(row.config);
      return { key: row.slug, name: row.name, mode: config.mode || 'local', baseUrl: config.baseUrl || '', hasKey: !!config.secret };
    }),
  });
  // Adds the connections that do not exist here yet, disabled and without a key. Existing ones are left alone.
  handle.importConfig = (t, data, apply, userId) => {
    const changes = [],
      notes = [];
    const items = Array.isArray(data?.connections) ? data.connections.slice(0, MAX_CONNECTIONS * 2) : [];
    let count = list(t).length;
    for (const item of items) {
      const slug = typeof item?.key === 'string' && KEY.test(item.key) ? item.key : null,
        name = typeof item?.name === 'string' && item.name.trim() && item.name.length <= 60 ? item.name.trim() : null,
        mode = item?.mode === 'cloud' ? 'cloud' : 'local';
      let baseUrl = '';
      try {
        const parsed = new URL(String(item?.baseUrl || ''));
        if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password && String(item.baseUrl).length <= 2000) baseUrl = String(item.baseUrl);
      } catch {}
      if (!slug || !name) { notes.push('文件里有一个 MCP 连接的标识或名称无效，已跳过'); continue; }
      if (bySlug(t, slug)) { notes.push('MCP 连接 ' + slug + ' 已存在，未改动'); continue; }
      if (count >= MAX_CONNECTIONS) { notes.push('MCP 连接数量已达上限，未创建 ' + slug); continue; }
      count++;
      changes.push('新建 MCP 连接 ' + slug + '（未启用；需填写密钥并启用，再由企业管理员授权工具）');
      if (!apply) continue;
      run('INSERT INTO mcp_connections VALUES(?,?,?,?,?,?,?,?)', id(), t, slug, name, id(), JSON.stringify({ enabled: false, mode, baseUrl, secret: '' }), '[]', now());
      audit(t, userId, '导入配置：新增 MCP 连接 ' + slug);
    }
    return { changes, notes };
  };
  // Offered to the agent. Names longer than the tool table accepts are left out.
  handle.tools = (t, role) =>
    granted(t, role)
      .filter((tool) => tool.name.length <= 100)
      .map(({ label, ...tool }) => ({ ...tool, readOnly: true }));
  handle.invoke = async (t, userId, name, args) => {
    const { row, grant: found } = authorised(t, member(t, userId).role, name);
    argumentsCheck(found.inputSchema, args);
    return { text: (await execute(t, userId, row, found, args)).text };
  };
  // Changes whenever any connection or grant of the company changes.
  handle.revision = (t) => {
    const rows = list(t);
    return rows.length ? hash(rows.map((row) => row.id + ':' + row.revision).join('|')) : undefined;
  };
  return handle;
}
