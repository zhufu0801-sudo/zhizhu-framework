// SPDX-License-Identifier: Apache-2.0
// 插件模板：复制整个文件夹，改文件夹名和 plugin.json 里的 name（两者必须一致），再改下面的内容。
// 说明见 docs/PLUGIN-DEVELOPMENT.md。这里只用了受限的 ctx，没有用任何核心内部对象。
export function install(ctx) {
  const { store, fail } = ctx;

  // 1. 数据表：只能用 ctx.store，表名会自动加上本插件的前缀。每行都带 tenant，按企业隔离。
  store.define(
    'notes',
    { id: 'TEXT', tenant: 'TEXT', body: 'TEXT', author: 'TEXT', created: 'TEXT' },
    { primaryKey: ['id'], notNull: ['tenant', 'body'], indexes: [['tenant']] },
  );
  const list = (tenant) => store.find('notes', { tenant }, { orderBy: 'created' }).map((row) => ({ text: row.body, author: row.author, created: row.created }));

  return {
    // 2. 接口：名字必须和 plugin.json 的 resources 一致。返回 undefined 表示接口不存在。
    routes: {
      'template-notes'(request) {
        if (request.method !== 'GET' || request.path.length) return undefined;
        return { label: ctx.settings(request.tenant).config.label || '', notes: list(request.tenant) };
      },
    },
    // 3. 工具：名字必须和 plugin.json 的 tools 一致。参数已经按 inputSchema 校验过。
    tools: {
      // 只读工具：直接执行，结果交给模型或页面。
      template_list_notes: ({ tenant }) => ({ notes: list(tenant) }),
      // 写操作工具：只有申请被批准后才会被调用。approval.id 对同一条申请固定不变，
      // 用它做主键，同一条申请就不会写两次。
      template_add_note({ tenant, user, arguments: args, approval }) {
        const text = args.text.trim();
        if (!text) fail(400, '记事内容不能为空');
        const rowId = tenant + ':' + approval.id;
        if (store.get('notes', { id: rowId })) return { alreadyAdded: true };
        store.insert('notes', { id: rowId, tenant, body: text, author: user.name, created: ctx.now() });
        return { added: true, approvedBy: approval.approvedBy.name };
      },
    },
    // 4. 可选钩子。连接外部系统的插件在这里做一次最小的连通检查；不要在提示里带地址和密钥。
    testConnection: () => ({ message: '模板插件不连接外部系统' }),
    // 企业管理员停用插件后点"清除数据"时调用。
    purgeTenant({ tenant }) {
      store.remove('notes', { tenant });
    },
  };
}
