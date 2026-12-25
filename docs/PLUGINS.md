# 插件：规范、使用与边界（0.19.0 起，框架第 1 批）

本文说明 0.19.0 新增的插件机制。整体规划见 框架大纲。0.20.0 起模型可以调用插件工具，见 [工具调用说明](AGENT.md)；本文中标注"0.20.0"的是那一版的补充。写操作审批、定时任务等属于后续批次，见文末"当前边界"。

## 一句话

一个插件是一个文件夹：`plugin.json`（清单，纯数据）加 `plugin.mjs`（代码）。内置插件随版本发布；其他插件必须先由实施维护人员在服务器上审核，审核前代码不会被执行。每家企业各自决定启用哪些插件。

## 目录

```text
plugins/
  mcp/              内置：MCP 只读连接（原 modules/mcp；0.21.0 起支持多个连接）
  demo-factory/     内置：模拟工厂示例，虚构数据，默认不启用
  tables/           内置：简易数据表（0.29.0），默认不启用
  erp/              内置：ERP 连接与扫码（2026-12-07），默认不启用
<其他目录>/<名称>/   第三方插件，目录由 ZHIZHU_PLUGIN_DIRS 指定，或放在 plugins/ 下
  plugin.json
  plugin.mjs
  public/           可选：页面文件，仅清单 assets 中列出的可访问
```

## plugin.json

| 字段 | 必填 | 说明 |
|---|---|---|
| `manifest` | 是 | 清单格式版本，当前为 `1` |
| `name` | 是 | 2–40 位小写字母、数字、单个连字符；必须与文件夹同名 |
| `version` | 是 | `x.y.z` |
| `engine` | 是 | 支持的核心版本范围，如 `">=0.19.0 <1.0.0"`；不满足则不加载 |
| `type` | 是 | `datasource`（数据源）、`feature`（功能）、`channel`（渠道） |
| `title` | 是 | 多语言对象，至少有 `zh-CN`，可加 `ja`、`en` |
| `description`、`license` | 否 | 说明与许可 |
| `defaultEnabled` | 否 | 仅对内置插件生效；第三方插件一律默认不启用 |
| `provides` / `requires` | 否 | 提供、需要的数据类别名称。0.25.0 起：`provides` 里的每个类别都要在 `install` 返回的 `slots` 里有处理函数；`requires` 里的类别通过 `ctx.slots.call` 读取。见下面的"数据来源" |
| `credentials` | 否 | 需要填写的设置项：`key`、`type`（`text` / `url` / `secret`）、`required`、`label`、`help` |
| `resources` | 否 | 插件占用的接口名，对应 `/api/workspaces/<企业>/<接口名>`；不能与核心或其他插件重名 |
| `assets` / `pages` | 否 | `public/` 下可访问的 html、js、css；`pages` 指定入口页及可见角色（`member` / `editor` / `owner`，默认 `owner`）；`about` 用一句话写这一页能做什么，显示在首页和页面顶部；只从别的页面跳过来的页面写 `"menu": false`，不进菜单 |
| `tools` | 否 | 工具：`name`、`title`、`description`、`readOnly`（必须明确）、`access`（`all` / `admin`，默认 `admin`）、`inputSchema`、`timeoutMs`（1000–60000，默认 15000）、`external`（0.20.0，可选，`true` 表示会把参数发到企业外部） |
| `events` | 否 | 0.26.0：插件会报告的事件，`name` 和 `title`。定时任务可以选它作为触发条件，见 [定时任务](TASKS.md) |
| `schemaVersion` | 否 | 插件数据结构版本，默认 1 |

清单含未知字段会被判为无效，避免拼写错误被悄悄忽略。`inputSchema` 沿用 MCP 工具的规则：禁止额外字段的简单对象，参数类型限字符串、数字、整数、布尔。

## plugin.mjs

```js
export function install(ctx) {
  ctx.store.define('notes', { id: 'TEXT', tenant: 'TEXT', body: 'TEXT' }, { primaryKey: ['id'], notNull: ['tenant'] });
  return {
    routes: { notes(request) { /* 返回可序列化对象；返回 undefined 表示接口不存在 */ } },
    tools: { notes_list({ tenant, arguments: args }) { /* 返回可序列化结果 */ } },   // 写操作工具另外收到 approval，见"写操作工具"
    testConnection({ tenant }) { return { message: '已连接' }; },   // 可选
    onEnable({ tenant, userId, lang }) {},  onDisable({ tenant, userId, lang }) {},  // 可选；lang 是启用时页面的语言（zh-CN/ja/en，未知时为空）
    purgeTenant({ tenant, userId }) {},   // 可选：清除某企业的数据
    migrate({ from, to }) {},             // schemaVersion 提高时必须提供
    traceMetadata(tenant) { return {}; }, // 可选：写入请求追踪和验收指纹
    toolProvider: { list({ tenant, member }) {}, call({ tenant, user, name, arguments: args }) {} }, // 0.20.0，仅内置插件：运行时才确定的工具
    operatorResources: ['notes'],         // 0.24.0，仅内置插件：允许实施维护账号调用的接口，须在清单的 resources 里
    slots: { customers({ tenant, operation, arguments: args, consumer }) {} }, // 0.25.0：与清单的 provides 一一对应，只用于读取
    exportConfig({ tenant }) {},          // 0.25.0，可选：放进配置文件的本插件配置，不得包含密钥
    importConfig({ tenant, data, apply, userId }) { return { changes: [], notes: [] }; }, // 0.25.0，可选：apply 为 false 时只说明会做什么
    showPage({ tenant, asset, local }) { return true; }, // 可选：这个页面现在要不要出现在菜单里（返回 false 只是不列出，不拦访问）；local 表示在本机打开
    close() {},                           // 可选
  };
}
```

`install` 必须同步返回，不能是 `async`。`routes`、`tools`、`slots` 必须与清单一一对应。

**ctx**：`plugin`（名称、版本）、`coreVersion`、`fail(status, message)`、`id()`、`now()`、`store`、`settings(tenant)`（本插件在该企业的启用状态、是否允许发送到云端模型 `allowCloud`、设置、解密后的凭据）、`audit(tenant, userId, action)`、`log(event, detail)`、`slots`（0.25.0：`call(tenant, 类别, 操作, 参数)` 读取数据，`ready(tenant, 类别)` 查看来源是否就绪）、`events`（0.26.0：`emit(tenant, 事件名)` 报告清单里声明过的事件，不带数据，返回启动了几个任务；同一事件每家企业每分钟最多生效一次）。内置插件另有 `ctx.core`。

**request**：`tenant`、`member`（角色、用户）、`user`（id、名称）、`method`、`path`（接口名之后的路径段）、`query`、`body`。不含 Cookie 和原始请求对象。

**ctx.store**：`define`、`insert`、`upsert`、`get`、`find`、`count`、`update`、`remove`、`transaction`。只做等值条件，不接受 SQL。表名自动加前缀 `plg_<插件名>__`，存在主数据库里，随现有加密备份一起备份。重新 `define` 时可以给已有表加可空列，不能加非空列或主键列。

完整可运行的例子见 `plugins/demo-factory`，它只用了上面这些受限接口。0.28.0 起另有一个更小的起步模板 `examples/plugin-template`、检查工具 `node scripts/plugin-check.mjs <插件文件夹>` 和 [插件开发指南](PLUGIN-DEVELOPMENT.md)。

## 数据来源（0.25.0）

功能插件只声明需要哪类数据，由企业决定这类数据来自哪个插件。完整说明见 [实施维护后台与数据来源](MAINTENANCE.md)，这里是给插件作者的要点：

- **提供方**：清单 `provides: ["customers"]`，`install` 返回 `slots: { customers(input) {...} }`。`input` 有 `tenant`、`slot`、`operation`、`arguments`（普通对象）、`consumer`（读取方的插件名）。返回可序列化的结果；用 `ctx.fail(404, '...')` 表示明确的拒绝，原因会原样交给读取方。只用于读取，不要在这里改动业务数据。
- **读取方**：清单 `requires: ["customers"]`，代码里 `await ctx.slots.call(tenant, 'customers', 'list', { ... })`。只能读 `requires` 里声明过的类别；操作名为小写字母、数字和下划线。来源没就绪时抛出状态为 409 的错误；不处理的话，工具调用会以这个原因失败。
- 读取方的 `requires` 没有可用来源时，它的工具不提供给助手，也不能手动调用。
- **可选的类别**：清单 `uses: ["erp_stock"]`。有来源就读，没有也不影响插件的工具；每次用之前先问 `ctx.slots.ready(tenant, 'erp_stock')`。同一个类别不能既写在 `requires` 又写在 `uses`。“允许发送到云端模型”只看 `requires` 的来源：插件不应该用可选类别的数据回答助手。
- 类别名和操作名目前由双方自己约定，标准类别还没有定义。
- 例子：`plugins/demo-factory` 提供 `demo_inventory`，操作 `list_materials` 和 `get_bom`。

## 写操作工具（0.22.0）

清单里 `"readOnly": false` 的工具不会被直接执行。有人调用它（模型替员工提出，或页面、接口直接调用）时，框架只保存一条申请；企业管理员在 `/approvals` 批准后，框架才调用处理函数，并且以申请人的身份调用。处理函数多收到 `approval: { id, approvedBy: { id, name } }`。请把 `approval.id` 存进业务记录，再次收到同一个编号时返回已有结果，不要做第二次；多步写入放在一个事务里；业务上不允许时用 `ctx.fail` 明确拒绝。完整规则见 [写操作审批](APPROVALS.md)，例子见 `plugins/demo-factory` 的采购申请。

## 状态

| 状态 | 含义 |
|---|---|
| 已加载 | 可以按企业启用 |
| 待审核 | 第三方插件尚未审核，代码没有被执行 |
| 审核后被修改 | 文件与审核时不一致，需要重新审核 |
| 清单无效 / 版本不兼容 | `plugin.json` 有问题，或 `engine` 不包含当前核心版本 |
| 加载失败 | 代码无法加载、初始化抛错、接口名冲突、缺少页面文件、数据升级失败等；页面显示原因 |

有问题的插件只影响它自己，服务照常启动。

## 实施维护人员：审核第三方插件

在服务器上操作，先停止服务：

```text
node scripts/plugin-admin.mjs list
node scripts/plugin-admin.mjs approve <名称>
node scripts/plugin-admin.mjs revoke <名称>
node scripts/plugin-admin.mjs drop-data <名称> --yes
```

- 审核记录的是整个插件文件夹的内容摘要。审核后任何文件变化都会让插件停止加载，直到重新审核。
- 额外插件目录写在 `.env` 的 `ZHIZHU_PLUGIN_DIRS`，Windows 用 `;` 分隔，Linux 用 `:`。
- `drop-data` 删除该插件的全部数据表和各企业的设置，不可恢复，执行前先备份。

## 扩展包：运行中装入和卸下（热插拔）

放在 `packs/` 文件夹里的第三方插件（放进服务器的文件夹，或在“插件”页上传压缩包并再输一次密码），可以在“插件”页核对文件指纹后装入，不用停机；也可以随时卸下，并选择是否连数据一起删除。做法、理由和边界见 [HOT-PLUG.md](HOT-PLUG.md)。

所有插件的受限上下文多了两样：`ctx.company(tenant)`（企业名称）和 `ctx.model`（通过框架调用企业的模型，计入预算，受“允许发送到云端模型”约束）。

## 公司管理员和实施维护：启用与设置

0.24.0 起，企业管理员和实施维护账号都可以管理插件，角色说明见 [角色与权限](ROLES.md)。实施维护账号不能改"发送给云端模型"的开关，不能清除数据，不能调用工具，也打不开插件自己的业务页面；插件的接口默认不对实施维护开放，只有内置插件用 `operatorResources` 声明的接口例外（目前只有 MCP 连接管理），这类接口里的业务操作仍要自己再判断角色。

打开 `/plugins`（工作台左侧有入口）：

- 按企业启用或停用。停用后接口和工具立即不可用，数据和凭据保留。
- 填写插件声明的设置项。密钥加密保存，保存后不再显示，也不会发给模型。必填项不全不能启用。
- 插件提供连接测试时，可以点"测试连接"；0.25.0 起结果会保存并显示在插件标题上，"检查全部连接"一次检查所有已启用的插件。修改设置后之前的结果作废。
- 0.25.0："数据来源"一栏列出各数据类别的状态，并在有多个来源时指定用哪一个，见 [实施维护后台与数据来源](MAINTENANCE.md)。
- 0.20.0：带工具的插件多一个开关"允许把本插件的数据发送给云端模型"，默认关闭。只在企业使用云端模型时有影响，关闭时助手不能调用该插件的工具；内网模型不受影响。0.25.0 起只提供数据的插件也有这个开关：功能插件和它读取的来源插件都允许，工具才能在云端模型下使用。
- 停用后可以清除本企业在该插件中的数据，需输入插件名称确认。
- 所有启停、设置变更、清除数据都写入审计记录。

## 验收门禁

- 已加载插件的内容摘要计入引擎指纹；企业启用了哪些插件、各自的设置版本计入验收指纹。
- 所以插件代码变化、启用或停用插件、修改插件设置，都会让已通过的验收失效，需要重新验收才能发布。

## 内置插件

- **mcp**：MCP 只读连接，默认对每家企业启用，可以在 `/plugins` 停用。`modules/mcp/service.mjs` 保留为兼容导出。0.21.0 起一家企业可以配置最多 10 个连接：
  - 管理页是插件自带页面 `/plugins/mcp/index.html`（`/plugins` 和 `/operations` 里有入口），可以新增、改名、保存地址和密钥、发现工具、逐个授权或撤销、删除连接。
  - 每个连接有一个创建后不能改的标识（小写字母开头，可含数字和连字符，最多 20 位）。工具在助手的工具表和员工的业务查询里以 `<标识>.<工具名>` 出现。
  - 保存某个连接的地址、网络范围或密钥，只清除这个连接的授权。
  - 原来的单连接接口 `/mcp`、`/mcp/discover`、`/mcp/grant` 继续可用，指向标识为 `default` 的连接；`/mcp/call` 里不带前缀的工具名也指它。升级时原有连接自动成为 `default`（名称"默认连接"），地址、密钥和授权不变。
  - 新接口：`GET/POST /mcp/connections`，`GET/PUT/DELETE /mcp/connections/<编号>`，`POST /mcp/connections/<编号>/discover`、`/grant`、`/revoke`。
- **demo-factory**：虚构的物料库存、产品用料、生产计划和采购申请，四个只读工具、一个需要审批的写操作工具（创建采购申请），一个页面。默认不启用；没有企业启用时数据库里不会出现它的表，企业管理员启用时才建表并写入虚构数据，页面上标明"虚构"。
- **tables**（0.29.0）：简易数据表。在页面里建表、加字段、增删改记录、筛选排序，从 CSV 或 Excel 导入、导出为 CSV；两个只读工具（列出表、查询和统计）和两个需要审批的写操作工具（添加、修改记录）；记录有变化时报告事件。默认不启用，没有企业用到时数据库里不会出现它的表。记录内容加密保存。说明见 [数据表](TABLES.md)。

- **erp**：ERP 连接与扫码。扫描先存后发、幂等写入 ERP、ERP 停机时排队补发；REST、文件交换、只读数据库三种接法；一个 ERP 管多个工厂或每个工厂一个 ERP；按工厂分权限；跨工厂调拨经审批。说明见 [ERP 连接与扫码](ERP.md)。

0.29.0 起，员工入口（`/portal`）顶部会列出本企业已启用的插件里、当前角色可以打开的页面。此前这些页面只能从 `/plugins` 进入，普通成员没有入口。

## 许可

核心为 AGPL-3.0。进程内插件须使用与 AGPL 兼容的许可；不想公开源码的连接器请做成独立进程，通过 MCP 接入。详见框架大纲第 9 节。这是整理出的规则，不是法律意见。

## 当前边界（请务必阅读）

- **不是沙箱。** 第三方插件拿到的是受限接口，但它和核心运行在同一个进程里，恶意代码可以绕过接口直接读文件或数据库。真正的控制是审核：只审核你读过、信得过的插件。
- **超时不能终止任务。** 接口 30 秒、工具按 `timeoutMs` 超时后向调用方返回错误，但插件里已经开始的工作不会被强行停止。
- **写操作要经过审批。** 0.22.0 起声明为非只读的工具可以使用，但只在企业管理员批准后执行，见 [写操作审批](APPROVALS.md)。
- **模型调用写操作工具只会提交申请。** 发布后的助手可以让员工使用工具调用：只读工具直接执行，写操作工具进入审批，规则和边界见 [工具调用说明](AGENT.md)。
- **MCP 的云端发送许可是整个插件一个开关。** 不能按连接分别设置；可以通过每个助手勾选哪些工具来区分。
- **英文只覆盖插件页面和插件自带文案。** 核心界面和服务端报错仍只有中文、日文。
- **插件页面与核心同源。** 页面脚本能以当前登录用户的身份调用接口，这也是必须审核的原因。

