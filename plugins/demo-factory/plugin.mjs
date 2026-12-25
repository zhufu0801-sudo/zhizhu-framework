// Demo plugin with fictional factory data.
//
// It uses only the restricted plugin context (ctx.store, ctx.fail, ...), not
// ctx.core, so it doubles as a template for third-party plugins.
const MATERIALS = [
  ['M-001', '钢管', '米', 500, 100],
  ['M-002', '座布', '片', 120, 30],
  ['M-003', '桌板', '片', 60, 20],
  ['M-004', '螺丝', '个', 2000, 500],
  ['M-005', '塑料脚垫', '个', 700, 200],
];
const BOM = [
  ['折叠椅 A1', 'M-001', 2.5],
  ['折叠椅 A1', 'M-002', 1],
  ['折叠椅 A1', 'M-004', 8],
  ['折叠椅 A1', 'M-005', 4],
  ['折叠桌 T2', 'M-001', 4],
  ['折叠桌 T2', 'M-003', 1],
  ['折叠桌 T2', 'M-004', 12],
  ['折叠桌 T2', 'M-005', 4],
];
const PLANS = [
  ['折叠椅 A1', 80, '2026-12-15'],
  ['折叠桌 T2', 40, '2026-12-20'],
];

export function install(ctx) {
  const { store, fail } = ctx;
  // Most plugins declare their tables right here in install(). This demo waits
  // until it is first used, so an installation where no company enabled it
  // keeps a database without any demo tables.
  let declared = false;
  function tables() {
    if (declared) return;
    store.define(
      'materials',
      { id: 'TEXT', tenant: 'TEXT', code: 'TEXT', name: 'TEXT', unit: 'TEXT', stock: 'REAL', safety_stock: 'REAL' },
      { primaryKey: ['id'], notNull: ['tenant', 'code'], indexes: [['tenant']] },
    );
    store.define(
      'bom',
      { id: 'TEXT', tenant: 'TEXT', product: 'TEXT', material_code: 'TEXT', quantity: 'REAL' },
      { primaryKey: ['id'], notNull: ['tenant', 'product', 'material_code'], indexes: [['tenant', 'product']] },
    );
    store.define(
      'plans',
      { id: 'TEXT', tenant: 'TEXT', product: 'TEXT', quantity: 'REAL', due: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'product'], indexes: [['tenant']] },
    );
    store.define(
      'purchase_requests',
      { id: 'TEXT', tenant: 'TEXT', number: 'TEXT', material_code: 'TEXT', quantity: 'REAL', reason: 'TEXT', requested_by: 'TEXT', approved_by: 'TEXT', created: 'TEXT' },
      { primaryKey: ['id'], notNull: ['tenant', 'number', 'material_code'], indexes: [['tenant']] },
    );
    declared = true;
  }

  // Fictional rows are written only when a company administrator enables the plugin.
  function seed(tenant) {
    tables();
    if (store.count('materials', { tenant })) return;
    store.transaction(() => {
      for (const [code, name, unit, stock, safety] of MATERIALS)
        store.insert('materials', { id: tenant + ':' + code, tenant, code, name, unit, stock, safety_stock: safety });
      for (const [product, material, quantity] of BOM)
        store.insert('bom', { id: tenant + ':' + product + ':' + material, tenant, product, material_code: material, quantity });
      for (const [product, quantity, due] of PLANS)
        store.insert('plans', { id: tenant + ':' + product + ':' + due, tenant, product, quantity, due });
    });
  }
  function materials(tenant) {
    tables();
    return store.find('materials', { tenant }, { orderBy: 'code' }).map((row) => ({
      code: row.code, name: row.name, unit: row.unit, stock: row.stock, safetyStock: row.safety_stock,
    }));
  }
  function bom(tenant, product) {
    tables();
    const rows = store.find('bom', { tenant, product }, { orderBy: 'material_code' });
    if (!rows.length) fail(404, '没有找到该产品的用料表');
    return { product, items: rows.map((row) => ({ materialCode: row.material_code, quantityPerUnit: row.quantity })) };
  }
  function plans(tenant) {
    tables();
    return store.find('plans', { tenant }, { orderBy: 'due' }).map((row) => ({ product: row.product, quantity: row.quantity, due: row.due }));
  }
  function purchaseRequests(tenant) {
    tables();
    return store.find('purchase_requests', { tenant }, { orderBy: 'number' }).map((row) => ({
      number: row.number, materialCode: row.material_code, quantity: row.quantity, reason: row.reason, requestedBy: row.requested_by, approvedBy: row.approved_by, created: row.created,
    }));
  }
  // A write tool. The framework calls it only after a company administrator approved the request,
  // and passes the id of that approval: the same approval never creates a second purchase request.
  function createPurchaseRequest({ tenant, user, arguments: args, approval }) {
    tables();
    const code = args.materialCode.trim(),
      rowId = tenant + ':' + approval.id;
    if (!store.get('materials', { id: tenant + ':' + code })) fail(404, '没有这个物料编码');
    return store.transaction(() => {
      const existing = store.get('purchase_requests', { id: rowId });
      if (existing) return { fictional: true, number: existing.number, alreadyCreated: true };
      const number = 'PR-' + String(store.count('purchase_requests', { tenant }) + 1).padStart(4, '0');
      store.insert('purchase_requests', {
        id: rowId, tenant, number, material_code: code, quantity: args.quantity, reason: args.reason || '',
        requested_by: user.name, approved_by: approval.approvedBy.name, created: ctx.now(),
      });
      return { fictional: true, number, materialCode: code, quantity: args.quantity };
    });
  }
  function products(tenant) {
    tables();
    return [...new Set(store.find('bom', { tenant }, { orderBy: 'product' }).map((row) => row.product))];
  }

  return {
    // This plugin declares that it provides the data category "demo_inventory": other plugins
    // that list it under "requires" read stock and bills of materials through here, without
    // knowing which plugin answers. Reading only: changes go through write tools and approval.
    slots: {
      demo_inventory({ tenant, operation, arguments: args }) {
        if (operation === 'list_materials') return { fictional: true, materials: materials(tenant) };
        if (operation === 'get_bom') return { fictional: true, ...bom(tenant, String(args.product || '')) };
        fail(400, '模拟工厂不支持这个数据操作');
      },
    },
    routes: {
      factory(request) {
        if (request.method !== 'GET' || request.path.length) return undefined;
        const tenant = request.tenant;
        return {
          fictional: true,
          materials: materials(tenant),
          boms: products(tenant).map((product) => bom(tenant, product)),
          plans: plans(tenant),
          purchaseRequests: purchaseRequests(tenant),
        };
      },
    },
    tools: {
      factory_list_materials: ({ tenant }) => ({ fictional: true, materials: materials(tenant) }),
      factory_get_bom: ({ tenant, arguments: args }) => ({ fictional: true, ...bom(tenant, args.product.trim()) }),
      factory_list_plans: ({ tenant }) => ({ fictional: true, plans: plans(tenant) }),
      factory_list_purchase_requests: ({ tenant }) => ({ fictional: true, purchaseRequests: purchaseRequests(tenant) }),
      factory_create_purchase_request: createPurchaseRequest,
    },
    onEnable: ({ tenant }) => seed(tenant),
    purgeTenant({ tenant }) {
      tables();
      store.transaction(() => {
        for (const table of ['materials', 'bom', 'plans', 'purchase_requests']) store.remove(table, { tenant });
      });
    },
  };
}
