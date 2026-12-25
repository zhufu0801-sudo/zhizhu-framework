// The ERP connection wizard: what kind of ERP it is → which factory it serves → how to reach it → (database:
// pick the stock table and match its columns, see a preview) → save, test and read once. It saves through the
// same routes as the full form on the “ERP connections” tab, where everything can still be changed.
export function createWizard(env) {
  const { L, esc, options, api, base, say } = env;
  let w = fresh();
  function fresh() { return { step: 'type', type: '', scope: '', newFactory: { code: '', name: '', erpOrg: '', wh: '', whName: '' }, cfg: {}, secret: {}, tables: null, choice: { stock: null, columns: {}, names: null }, preview: null, result: null, name: '' }; }
  const data = () => env.data();
  const TYPES = [
    ['demo', L('先用演示 ERP 试试', 'まずデモ ERP で試す', 'Try the demo ERP first'), L('虚构的 5 个物料，可以模拟停机。手边还没有 ERP 时用它走一遍流程。', '架空の 5 品目。停止の模擬もできます。ERP がまだ手元にない場合に流れを確認できます。', 'Five invented items, with a simulated outage. Walk through it before you have an ERP.')],
    ['erpnext', 'ERPNext', L('包括 Frappe Cloud 上的站点。能读库存，也能把入库、出库写进去。', 'Frappe Cloud のサイトも含みます。在庫の読み取りと入出庫の書き込みができます。', 'Including sites on Frappe Cloud. Reads stock and writes receipts and issues.')],
    ['dolibarr', 'Dolibarr', L('轻量的开源 ERP，自己部署也不占多少资源。能读库存，也能写入库、出库和调拨。', '軽量なオープンソース ERP。自社設置でも負荷は小さめです。在庫の読み取りと、入出庫・倉庫間移動の書き込みができます。', 'A light open-source ERP that is easy to host yourself. Reads stock and writes receipts, issues and transfers.')],
    ['rest', L('有 HTTP 接口（API）', 'HTTP API がある', 'Has an HTTP API'), L('很多云端 ERP、WMS 都有。能读也能写；接口细节按 ERP 的文档填。', '多くのクラウド ERP・WMS にあります。読み書きでき、API の詳細は ERP の資料どおりに入力します。', 'Most cloud ERPs and WMSs have one. Reads and writes; fill in the details from the ERP documentation.')],
    ['database', L('能连 ERP 的数据库', 'ERP のデータベースに接続できる', 'Can reach the ERP database'), L('本地部署的 ERP，IT 给一个只读账号。只读库存；选表、对列，不用写 SQL。', '社内設置の ERP で、IT が読み取り専用アカウントを用意できる場合。在庫の読み取りのみ。表と列を選ぶだけで SQL は不要です。', 'An ERP run in-house, with a read-only account from IT. Reads stock only; pick a table and match columns, no SQL.')],
    ['files', L('只能导入 / 导出文件', 'ファイルの入出力だけできる', 'Only imports / exports files'), L('ERP 定时导出库存 CSV 到共享文件夹，知筑自动读；扫码记录每天生成导入文件。', 'ERP が在庫の CSV を共有フォルダーに出力し、知筑が自動で読みます。読み取り記録は毎日取込用ファイルを作ります。', 'The ERP exports stock CSVs to a shared folder that 知筑 reads; scans become a daily import file.')],
    ['none', L('都没有，或者不知道', 'どれもない・わからない', 'None of these, or not sure'), L('先不用连 ERP 也能用：看看还有哪些办法。', 'ERP につながなくても使えます。ほかの方法を見る。', 'You can start without an ERP connection: see the other ways.')],
  ];
  const typeName = (t) => ({ demo: L('演示 ERP', 'デモ ERP', 'Demo ERP'), erpnext: 'ERPNext', dolibarr: 'Dolibarr', rest: L('ERP 接口', 'ERP API', 'ERP API'), files: L('ERP 文件交换', 'ERP ファイル連携', 'ERP file exchange'), database: ({ postgres: 'PostgreSQL', mysql: 'MySQL', sqlserver: 'SQL Server' }[w.cfg.database || 'postgres']) + L(' 数据库（只读）', ' データベース（読み取り）', ' database (read-only)') })[t] || t;
  const PORT = { postgres: 5432, mysql: 3306, sqlserver: 1433 };
  // Columns guessed from their names; the person checks and changes them.
  const GUESS = {
    code: /^(item_?(cd|code|no|id)?|code|sku|part_?(no|number)|hinban|material|品目|物料|商品|品番)/i,
    name: /(name|nm|desc|品名|名称)/i,
    unit: /(unit|uom|単位|单位)/i,
    warehouse: /(wh|warehouse|loc(ation)?|store|倉庫|仓库|库位)/i,
    org: /(org|plant|factory|site|company|工場|工厂)/i,
    qty: /(qty|quantity|on_?hand|stock|balance|amount|数量|在庫|库存)/i,
    safety: /(safety|safe_?(qty|stock)|min_?(qty|stock)|reorder|安全)/i,
    updated: /(upd|modif|updated|changed|timestamp)/i,
  };
  const KEYS = [['code', L('物料编码', '品目コード', 'Item code'), true], ['qty', L('库存数量', '在庫数', 'Stock quantity'), true], ['name', L('名称', '名称', 'Name')], ['unit', L('单位', '単位', 'Unit')], ['warehouse', L('仓库编码', '倉庫コード', 'Warehouse code')], ['org', L('组织 / 工厂', '組織 / 工場', 'Organisation')], ['safety', L('安全库存', '安全在庫', 'Safety stock')], ['updated', L('更新时间', '更新時刻', 'Updated at')]];
  function guess(table) {
    const out = {}, used = new Set();
    for (const [key] of KEYS) {
      // A safety-stock column is never taken for the stock quantity (safety_qty matches both).
      const candidates = table.columns.filter((c) => !used.has(c.name) && GUESS[key].test(c.name) && (key !== 'qty' || !GUESS.safety.test(c.name)));
      const pick = key === 'updated' ? candidates.find((c) => /date|time/.test(c.type)) || candidates[0] : candidates[0];
      if (pick) { out[key] = pick.name; used.add(pick.name); }
    }
    return out;
  }
  const tableKey = (t) => (t ? t.schema + '.' + t.table : '');
  const findTable = (key) => w.tables?.find((t) => tableKey(t) === key) || null;

  // ---- views ----
  function steps() {
    const list = w.type === 'database' ? ['type', 'place', 'details', 'map', 'done'] : ['type', 'place', 'details', 'done'];
    const names = { type: L('哪种 ERP', 'ERP の種類', 'Kind'), place: L('管哪里', '対象', 'Where'), details: L('怎么连', '接続', 'Connect'), map: L('选表对列', '表と列', 'Table'), done: L('完成', '完了', 'Done') };
    const at = list.indexOf(w.step);
    return `<ol class="wiz-steps">${list.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${names[s]}</li>`).join('')}</ol>`;
  }
  function typeStep() {
    return `<h2>${L('你们的 ERP 是哪种？', 'お使いの ERP はどれですか？', 'What kind of ERP do you have?')}</h2>
      <div class="wiz-cards">${TYPES.map(([t, title, text]) => `<button type="button" class="wiz-card ${w.type === t ? 'on' : ''}" data-wiz="type" data-value="${t}"><b>${esc(title)}</b><span class="muted">${esc(text)}</span></button>`).join('')}</div>
      ${w.type === 'none' ? noneHelp() : ''}`;
  }
  function noneHelp() {
    return `<div class="wiz-box"><h3>${L('没有 ERP 连接也可以先用', 'ERP 連携なしでも使えます', 'You can start without an ERP connection')}</h3>
      <ul><li>${L('库存、物料先用 Excel 导入“数据表”，助手就能查；Excel 改了重新导入或用文件夹同步。', '在庫・品目は Excel を「データ表」に取り込めばアシスタントが参照できます。Excel を変えたら再取込かフォルダー同期を。', 'Import stock and items from Excel into Data tables so the assistant can look them up; re-import or sync a folder when the Excel changes.')} <a href="/plugins/tables/index.html">${L('去数据表', 'データ表へ', 'Open Data tables')}</a></li>
      <li>${L('扫码照样记录；在“扫描记录”里导出 CSV，再在 ERP 里导入。', '読み取りは通常どおり記録し、「読み取り記録」から CSV を出力して ERP に取り込みます。', 'Scans are recorded as usual; export them as CSV under Scans and import that into the ERP.')}</li></ul>
      <h3>${L('想连的话，问 ERP 厂商或 IT 这四件事', '接続したい場合は、ERP ベンダーか IT にこの 4 点を確認', 'To connect later, ask the ERP vendor or IT these four things')}</h3>
      <ol><li>${L('有没有 HTTP 接口（API）？能不能写入库存变动？', 'HTTP API はありますか？在庫の増減を書き込めますか？', 'Is there an HTTP API? Can it write stock movements?')}</li><li>${L('能不能给一个数据库只读账号？是哪种数据库？', 'データベースの読み取り専用アカウントをもらえますか？DB の種類は？', 'Can we have a read-only database account? Which database?')}</li><li>${L('能不能定时导出库存表（CSV）、导入出入库文件？', '在庫表（CSV）の定期出力と、入出庫ファイルの取込はできますか？', 'Can it export a stock CSV on a schedule and import movement files?')}</li><li>${L('条码是 ERP 的物料编码吗？还是商品条码（JAN / EAN）？', 'バーコードは ERP の品目コードですか？それとも JAN / EAN ですか？', 'Are barcodes the ERP item codes, or product barcodes (JAN / EAN)?')}</li></ol></div>`;
  }
  function placeStep() {
    const d = data(), conns = d.connections || [];
    const wholeTaken = conns.some((c) => !c.factory);
    const free = d.factories.filter((f) => !conns.some((c) => c.factory === f.id));
    const opt = (value, title, text, disabled) => `<label class="wiz-radio ${w.scope === value ? 'on' : ''} ${disabled ? 'off' : ''}"><input type="radio" name="wiz-scope" value="${esc(value)}" ${w.scope === value ? 'checked' : ''} ${disabled ? 'disabled' : ''}><b>${title}</b><span class="muted">${text}</span></label>`;
    const nf = w.newFactory;
    return `<h2>${L('这个 ERP 管哪里？', 'この ERP の対象は？', 'What does this ERP cover?')}</h2>
      <div class="wiz-cards">
        ${opt('', L('全公司', '全社', 'The whole company'), wholeTaken ? L('已经有一个全公司的连接了。', '全社の連携はすでにあります。', 'There is already a whole-company connection.') : L('一个 ERP 管所有工厂（最常见）。', '1 つの ERP ですべての工場（一般的）。', 'One ERP for every factory (the usual case).'), wholeTaken)}
        ${free.map((f) => opt(f.id, esc(f.code + ' ' + f.name), L('只管这个工厂，它有自己的 ERP。', 'この工場だけ。工場独自の ERP です。', 'Only this factory; it has its own ERP.'))).join('')}
        ${opt('new', L('新建一个工厂', '工場を追加', 'A new factory'), L('还没建工厂时选这个；扫码设备要绑定在工厂的仓库上。', '工場がまだない場合はこちら。読み取り端末は工場の倉庫に紐づけます。', 'Pick this when there is no factory yet; scanning devices belong to a factory’s warehouse.'))}
      </div>
      ${w.scope === 'new' ? `<div class="wiz-box grid"><label>${L('工厂编码', '工場コード', 'Factory code')}<input data-nf="code" value="${esc(nf.code)}" maxlength="40" placeholder="F1"></label><label>${L('工厂名称', '工場名', 'Factory name')}<input data-nf="name" value="${esc(nf.name)}" maxlength="60" placeholder="${L('第一工厂', '第一工場', 'Plant 1')}"></label><label>${L('ERP 里的组织 / 工厂编码（可不填）', 'ERP の組織・工場コード（任意）', 'Organisation code in the ERP (optional)')}<input data-nf="erpOrg" value="${esc(nf.erpOrg)}" maxlength="60"></label><label>${L('一个仓库的编码（和 ERP 一致）', '倉庫コード（ERP と同じ）', 'A warehouse code (as in the ERP)')}<input data-nf="wh" value="${esc(nf.wh)}" maxlength="40" placeholder="W1"></label><label>${L('仓库名称', '倉庫名', 'Warehouse name')}<input data-nf="whName" value="${esc(nf.whName)}" maxlength="60" placeholder="${L('成品仓', '製品倉庫', 'Finished goods')}"></label></div>` : ''}
      ${!d.factories.length && w.scope === '' ? `<p class="muted small">${L('选“全公司”也可以；之后在“工厂与仓库”里建工厂，才能登记扫码设备。', '「全社」でも構いません。読み取り端末の登録には、あとで「工場と倉庫」で工場を作る必要があります。', 'Whole company is fine too; create a factory under Factories and warehouses later to register scanning devices.')}</p>` : ''}`;
  }
  function detailsStep() {
    const c = w.cfg, s = w.secret, t = w.type;
    const name = `<label>${L('连接名称', '連携名', 'Connection name')}<input data-cfg="connName" value="${esc(w.name || typeName(t))}" maxlength="60"></label>`;
    if (t === 'demo') return `<h2>${L('演示 ERP', 'デモ ERP', 'The demo ERP')}</h2><p class="muted">${L('不用填别的。保存后会读到 5 个虚构物料；可以在“ERP 连接”里点“模拟停机”，看扫码怎样排队、恢复后怎样补发。', 'ほかの入力は不要です。保存すると架空の 5 品目を読み込みます。「ERP 連携」の「停止を模擬」で、読み取りの待機と復旧後の送信を確認できます。', 'Nothing else to fill in. It reads five invented items; use “Simulate an outage” under ERP connections to see scans wait and catch up.')}</p>${name}`;
    if (t === 'erpnext') return `<h2>ERPNext</h2><p class="muted">${L('API Key 和 API Secret 在 ERPNext 的“用户 → 设置 → API 访问”里生成。', 'API Key と API Secret は ERPNext の「ユーザー → 設定 → API アクセス」で発行します。', 'Create the API key and secret in ERPNext under User → Settings → API Access.')}</p><div class="grid">${name}<label>${L('站点地址', 'サイトのアドレス', 'Site address')}<input data-cfg="baseUrl" type="url" value="${esc(c.baseUrl || '')}" placeholder="https://example.frappe.cloud"></label><label>${L('公司名（有多家时填）', '会社名（複数ある場合）', 'Company (if several)')}<input data-cfg="company" value="${esc(c.company || '')}"></label><label>API Key<input data-secret="clientId" type="password" autocomplete="off" value="${esc(s.clientId || '')}"></label><label>API Secret<input data-secret="clientSecret" type="password" autocomplete="off" value="${esc(s.clientSecret || '')}"></label></div>`;
    if (t === 'dolibarr') return `<h2>Dolibarr</h2><p class="muted">${L('先在 Dolibarr 里启用“API/Web 服务（REST）”模块，再打开一个用户的资料页，生成 API 密钥。', 'Dolibarr で「API/Web サービス（REST）」モジュールを有効にし、ユーザーの画面で API キーを発行します。', 'In Dolibarr, switch on the module “API/Web services (REST)”, then create an API key on a user’s card.')}</p><div class="grid">${name}<label>${L('站点地址', 'サイトのアドレス', 'Site address')}<input data-cfg="baseUrl" type="url" value="${esc(c.baseUrl || '')}" placeholder="https://erp.example.co.jp"></label><label>${L('API 密钥', 'API キー', 'API key')}<input data-secret="token" type="password" value="${esc(s.token || '')}" autocomplete="new-password"></label></div>`;
    if (t === 'rest') return `<h2>${L('HTTP 接口', 'HTTP API', 'HTTP API')}</h2><p class="muted">${L('先按最常见的格式建好；接口路径、字段名和 ERP 不一样的话，保存后到“ERP 连接”里按 ERP 文档改“接口细节”。', 'よくある形式で作成します。パスや項目名が ERP と違う場合は、保存後に「ERP 連携」で ERP の資料どおり「API の詳細」を変更してください。', 'It starts from the most common layout; if paths or field names differ, edit “API details” under ERP connections after saving, following the ERP documentation.')}</p><div class="grid">${name}<label>${L('接口地址', 'API アドレス', 'API address')}<input data-cfg="baseUrl" type="url" value="${esc(c.baseUrl || '')}" placeholder="https://erp.example.co.jp"></label><label>${L('认证方式', '認証方式', 'Authentication')}<select data-cfg="auth">${options([['bearer', 'Bearer token'], ['header', L('API 密钥（请求头）', 'API キー（ヘッダー）', 'API key (header)')], ['none', L('无', 'なし', 'None')]], c.auth || 'bearer')}</select></label><label>${L('API 密钥 / Token', 'API キー / トークン', 'API key / token')}<input data-secret="token" type="password" autocomplete="off" value="${esc(s.token || '')}"></label></div>`;
    if (t === 'files') return `<h2>${L('文件交换', 'ファイル連携', 'File exchange')}</h2><p class="muted">${L('服务器上的交换文件夹里，这家企业用一个子文件夹：ERP 把库存表放进 in，知筑读完移到 done；扫码记录每天写一个 CSV 到 out 供 ERP 导入。', 'サーバーの交換フォルダー内に、この企業用のサブフォルダーを使います。ERP が在庫表を in に置き、知筑が読んで done に移します。読み取り記録は毎日 out に CSV を書き出します。', 'A sub-folder of the exchange folder on the server: the ERP drops stock files into in, 知筑 reads them and moves them to done; scans go to out as a daily CSV for the ERP.')}</p><div class="grid">${name}<label>${L('子文件夹名', 'サブフォルダー名', 'Sub-folder name')}<input data-cfg="folder" value="${esc(c.folder || 'erp')}" maxlength="60"></label><label>${L('文字编码', '文字コード', 'Encoding')}<select data-cfg="encoding">${options([['utf-8', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['gbk', 'GBK']], c.encoding || 'utf-8')}</select></label></div>`;
    // database
    const kind = c.database || 'postgres';
    return `<h2>${L('ERP 的数据库', 'ERP のデータベース', 'The ERP database')}</h2><p class="muted">${L('请 ERP 管理员建一个只能读的账号。知筑只读库存，不会改 ERP 的数据库。', 'ERP の管理者に読み取り専用アカウントを作ってもらってください。知筑は在庫を読むだけで、ERP のデータベースは変更しません。', 'Ask the ERP administrator for a read-only account. 知筑 only reads stock and never changes the ERP database.')}</p>
      <div class="grid">${name}<label>${L('数据库类型', 'データベースの種類', 'Database')}<select data-cfg="database">${options([['postgres', 'PostgreSQL'], ['mysql', 'MySQL / MariaDB'], ['sqlserver', 'SQL Server']], kind)}</select></label><label>${L('地址', 'アドレス', 'Host')}<input data-cfg="host" value="${esc(c.host || '')}" placeholder="192.168.1.20"></label><label>${L('端口', 'ポート', 'Port')}<input data-cfg="port" inputmode="numeric" value="${esc(c.port || PORT[kind])}"></label><label>${L('库名', 'DB 名', 'Database name')}<input data-cfg="name" value="${esc(c.name || '')}"></label><label>${L('加密连接', '暗号化接続', 'Encryption')}<select data-cfg="ssl">${options([['', L('不加密（内网）', '暗号化なし（社内）', 'None (intranet)')], ['insecure', L('加密但不校验证书', '暗号化（証明書は検証しない）', 'Encrypted, certificate not checked')], ['verify', L('加密并校验证书', '暗号化して証明書を検証', 'Encrypted and verified')]], c.ssl ?? (kind === 'mysql' ? 'insecure' : ''))}</select></label><label>${L('只读账号', '読み取り専用アカウント', 'Read-only account')}<input data-secret="username" autocomplete="off" value="${esc(s.username || '')}"></label><label>${L('密码', 'パスワード', 'Password')}<input data-secret="password" type="password" autocomplete="off" value="${esc(s.password || '')}"></label></div>
      ${kind === 'mysql' ? `<p class="muted small">${L('MySQL 8 默认要求加密登录，一般选“加密但不校验证书”。', 'MySQL 8 は既定で暗号化ログインが必要です。通常は「暗号化（証明書は検証しない）」を選びます。', 'MySQL 8 normally requires an encrypted login; “Encrypted, certificate not checked” usually works.')}</p>` : ''}`;
  }
  function mapStep() {
    const stock = w.choice.stock, cols = stock?.columns || [], m = w.choice.columns, n = w.choice.names;
    const colOptions = (list, selected, optional) => `${optional ? `<option value="">${L('（没有）', '（なし）', '(none)')}</option>` : '<option value=""></option>'}${list.map((c) => `<option value="${esc(c.name)}" ${c.name === selected ? 'selected' : ''}>${esc(c.name)} · ${esc(c.type)}</option>`).join('')}`;
    const namesTable = n?.table ? findTable(tableKey(n)) : null;
    const preview = w.preview ? `<div class="wiz-box"><h3>${L(`读到 ${w.preview.total} 行，前几行：`, `${w.preview.total} 行を読み取りました（先頭のみ表示）：`, `Read ${w.preview.total} rows; the first few:`)}</h3><div class="scroll"><table><thead><tr><th>${L('编码', 'コード', 'Code')}</th><th>${L('名称', '名称', 'Name')}</th><th>${L('仓库', '倉庫', 'Warehouse')}</th><th>${L('库存', '在庫', 'Stock')}</th><th>${L('安全库存', '安全在庫', 'Safety')}</th><th>${L('更新', '更新', 'Updated')}</th></tr></thead><tbody>${w.preview.items.map((i) => `<tr><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td>${esc(i.warehouse)}</td><td class="num">${esc(i.qty ?? '')} ${esc(i.unit)}</td><td class="num">${esc(i.safety ?? '')}</td><td>${esc(i.updated ? new Date(i.updated).toLocaleString() : '')}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">${w.preview.incremental ? L('之后每次只读有变化的行。', '次回からは変更のあった行だけを読みます。', 'Later reads only take rows that changed.') : L('没有选日期型的“更新时间”，每次都会读整张表；表很大时建议选上。', '日付型の「更新時刻」が未選択のため、毎回表全体を読みます。大きな表では選ぶことをおすすめします。', 'No date-type “Updated at” column, so every read takes the whole table; pick one for big tables.')}</p>
        <details><summary class="small">${L('生成的查询', '生成されたクエリ', 'Generated queries')}</summary><pre class="code">${esc(w.preview.itemsQuery)}\n\n${esc(w.preview.stockQuery)}</pre></details></div>` : '';
    return `<h2>${L('选库存表，对上列', '在庫の表を選び、列を対応付け', 'Pick the stock table and match its columns')}</h2>
      <p class="muted">${L(`这个账号能看到 ${w.tables.length} 张表（或视图）。选放库存的那张，已按列名猜好，核对一下。`, `このアカウントで ${w.tables.length} 個の表（ビュー）が見えます。在庫の表を選んでください。列名から推測済みなので確認してください。`, `This account sees ${w.tables.length} tables (or views). Pick the one with stock; columns are guessed from their names, so check them.`)}</p>
      <label>${L('库存表', '在庫の表', 'Stock table')}<select data-map="stock"><option value=""></option>${w.tables.map((t) => `<option value="${esc(tableKey(t))}" ${tableKey(t) === tableKey(stock) ? 'selected' : ''}>${esc(t.schema ? t.schema + '.' : '')}${esc(t.table)} (${t.columns.length})</option>`).join('')}</select></label>
      ${stock ? `<div class="grid3">${KEYS.map(([k, label, required]) => `<label>${label}${required ? ' *' : ''}<select data-col="${k}">${colOptions(cols, m[k], !required)}</select></label>`).join('')}</div>
      <details ${n?.table ? 'open' : ''}><summary>${L('名称、单位、安全库存在另一张物料表里？', '名称・単位・安全在庫は別の品目マスタにありますか？', 'Names, units or safety stock in a separate item table?')}</summary><div class="grid3"><label>${L('物料表', '品目マスタ', 'Item table')}<select data-map="names"><option value="">${L('（不用）', '（使わない）', '(not used)')}</option>${w.tables.filter((t) => tableKey(t) !== tableKey(stock)).map((t) => `<option value="${esc(tableKey(t))}" ${tableKey(t) === tableKey(n) ? 'selected' : ''}>${esc(t.schema ? t.schema + '.' : '')}${esc(t.table)}</option>`).join('')}</select></label>
        ${namesTable ? `<label>${L('编码列', 'コード列', 'Code column')}<select data-ncol="key">${colOptions(namesTable.columns, n.key)}</select></label><label>${L('名称列', '名称列', 'Name column')}<select data-ncol="name">${colOptions(namesTable.columns, n.name, true)}</select></label><label>${L('单位列', '単位列', 'Unit column')}<select data-ncol="unit">${colOptions(namesTable.columns, n.unit, true)}</select></label><label>${L('安全库存列', '安全在庫の列', 'Safety stock column')}<select data-ncol="safety">${colOptions(namesTable.columns, n.safety, true)}</select></label>` : ''}</div></details>
      <div class="row"><button type="button" data-wiz="preview">${L('预览读到的数据', '読み取り結果をプレビュー', 'Preview what it reads')}</button></div>${preview}` : ''}`;
  }
  function doneStep() {
    const r = w.result;
    if (!r) return '';
    return `<h2>${r.ok ? L('连好了', '接続できました', 'Connected') : L('已保存，但还没连上', '保存しましたが、まだ接続できていません', 'Saved, but not connected yet')}</h2>
      <p class="${r.ok ? 'note good' : 'note bad'}">${esc(r.message)}</p>
      ${r.ok && r.items !== undefined ? `<p>${L(`读到 ${r.items} 个物料。`, `${r.items} 品目を読み取りました。`, `Read ${r.items} items.`)}</p>` : ''}
      <h3>${L('接下来', '次にやること', 'Next')}</h3>
      <div class="row wrap"><button type="button" data-tab="stock">${L('看库存', '在庫を見る', 'See the stock')}</button><button type="button" data-tab="devices">${L('登记扫码设备', '読み取り端末を登録', 'Register a scanning device')}</button><button type="button" data-tab="barcodes">${L('条码对照', 'バーコード対応', 'Barcode mapping')}</button><button type="button" data-tab="connections">${L('看全部设置', 'すべての設定を見る', 'All settings')}</button><button type="button" class="ghost" data-wiz="again">${L('再连一个', 'もう 1 つ接続', 'Connect another')}</button></div>`;
  }
  function view() {
    const body = { type: typeStep, place: placeStep, details: detailsStep, map: mapStep, done: doneStep }[w.step]();
    const back = w.step !== 'type' && w.step !== 'done' ? `<button type="button" class="ghost" data-wiz="back">${L('上一步', '戻る', 'Back')}</button>` : '';
    const next = w.step === 'type' ? (w.type && w.type !== 'none' ? `<button type="button" class="primary" data-wiz="next">${L('下一步', '次へ', 'Next')}</button>` : '')
      : w.step === 'place' ? `<button type="button" class="primary" data-wiz="next">${L('下一步', '次へ', 'Next')}</button>`
      : w.step === 'details' ? `<button type="button" class="primary" data-wiz="next">${w.type === 'database' ? L('连接并列出表', '接続して表を一覧', 'Connect and list tables') : L('保存并测试', '保存してテスト', 'Save and test')}</button>`
      : w.step === 'map' ? `<button type="button" class="primary" data-wiz="next" ${w.preview ? '' : 'disabled'}>${L('保存并读取', '保存して読み取り', 'Save and read')}</button>` : '';
    return `<section class="panel wizard">${steps()}${body}<div class="row">${back}${next}</div></section>`;
  }

  // ---- doing ----
  const readInputs = (root) => {
    for (const el of root.querySelectorAll('[data-cfg]')) { if (el.dataset.cfg === 'connName') w.name = el.value.trim(); else w.cfg[el.dataset.cfg] = el.value.trim(); }
    for (const el of root.querySelectorAll('[data-secret]')) w.secret[el.dataset.secret] = el.value;
    for (const el of root.querySelectorAll('[data-nf]')) w.newFactory[el.dataset.nf] = el.value.trim();
  };
  const dbConfig = () => ({ database: w.cfg.database || 'postgres', host: w.cfg.host || '', port: w.cfg.port || '', name: w.cfg.name || '', ssl: w.cfg.ssl ?? '' });
  async function ensurePlace() {
    if (w.scope !== 'new') return w.scope;
    const nf = w.newFactory;
    if (!nf.code || !nf.name) throw Error(L('请填写工厂编码和名称', '工場コードと工場名を入力してください', 'Enter the factory code and name'));
    let d = await api(base() + '/sites', 'POST', { kind: 'factory', code: nf.code, name: nf.name, erpOrg: nf.erpOrg });
    const factory = d.factories.find((f) => f.code === nf.code);
    if (nf.wh) d = await api(base() + '/sites', 'POST', { kind: 'warehouse', code: nf.wh, name: nf.whName || nf.wh, parent: factory.id, erpCode: nf.wh });
    w.scope = factory.id;
    return factory.id;
  }
  function connectionBody(factory) {
    const t = w.type, c = w.cfg;
    let config = {}, secret;
    if (t === 'erpnext') { config = { baseUrl: c.baseUrl, ...(c.company ? { company: c.company } : {}) }; secret = { clientId: w.secret.clientId || '', clientSecret: w.secret.clientSecret || '' }; }
    if (t === 'dolibarr') { config = { baseUrl: c.baseUrl }; secret = { token: w.secret.token || '' }; }
    if (t === 'rest') { config = { baseUrl: c.baseUrl, auth: c.auth || 'bearer', ...env.restTemplate }; if (w.secret.token) secret = { token: w.secret.token }; }
    if (t === 'files') config = { folder: c.folder || 'erp', encoding: c.encoding || 'utf-8' };
    if (t === 'database') { config = { ...dbConfig(), port: Number(c.port) || undefined, itemsQuery: w.preview.itemsQuery, stockQuery: w.preview.stockQuery }; secret = { username: w.secret.username || '', password: w.secret.password || '' }; if (!config.ssl) delete config.ssl; if (!config.port) delete config.port; }
    return { name: w.name || typeName(t), adapter: t, factory: factory || '', intervalSeconds: t === 'files' ? 300 : 60, enabled: true, config, ...(secret ? { secret } : {}) };
  }
  async function save() {
    const factory = await ensurePlace();
    const saved = await api(base() + '/connections', 'POST', connectionBody(factory));
    const tested = await api(base() + '/connections/' + saved.id + '/test', 'POST', {});
    let items;
    if (tested.ok !== false) { const pulled = await api(base() + '/connections/' + saved.id + '/pull', 'POST', {}).catch(() => null); items = pulled?.items; }
    w.result = { ok: tested.ok !== false, message: env.tested(tested), items };
    w.step = 'done';
  }
  async function click(el, root) {
    const act = el.dataset.wiz;
    readInputs(root);
    if (act === 'type') { w.type = el.dataset.value; return true; }
    if (act === 'back') { w.step = { place: 'type', details: 'place', map: 'details' }[w.step] || 'type'; return true; }
    if (act === 'again') { w = fresh(); return true; }
    if (act === 'preview') {
      if (!w.choice.columns.code || !w.choice.columns.qty) throw Error(L('要选物料编码和库存数量两列', '品目コードと在庫数の列を選んでください', 'Pick the item code and stock quantity columns'));
      w.preview = await api(base() + '/wizard/preview', 'POST', { config: dbConfig(), secret: w.secret, choice: { stock: { schema: w.choice.stock.schema, table: w.choice.stock.table }, columns: w.choice.columns, names: w.choice.names?.table ? w.choice.names : null } });
      return true;
    }
    if (act === 'next') {
      if (w.step === 'type') { w.step = 'place'; const d = data(); if (d.connections?.some((c) => !c.factory) && w.scope === '') w.scope = d.factories.find((f) => !d.connections.some((c) => c.factory === f.id))?.id || 'new'; return true; }
      if (w.step === 'place') { if (w.scope === 'new' && (!w.newFactory.code || !w.newFactory.name)) throw Error(L('请填写工厂编码和名称', '工場コードと工場名を入力してください', 'Enter the factory code and name')); w.step = 'details'; return true; }
      if (w.step === 'details') {
        if (w.type === 'database') {
          if (!w.cfg.host || !w.secret.username) throw Error(L('要填写地址和只读账号', 'アドレスと読み取り専用アカウントを入力してください', 'Enter the host and the read-only account'));
          w.tables = (await api(base() + '/wizard/schema', 'POST', { config: dbConfig(), secret: w.secret })).tables;
          if (!w.tables.length) throw Error(L('连上了，但这个账号看不到任何表：请让 ERP 管理员给它库存表的读取权限', '接続できましたが、このアカウントから見える表がありません。在庫の表の読み取り権限を付けてもらってください', 'Connected, but this account sees no tables: ask the ERP administrator to grant read access to the stock table'));
          const best = w.tables.map((t) => ({ t, g: guess(t) })).sort((a, b) => (!!b.g.code + !!b.g.qty + /stock|inv|zaiko|在庫|库存/i.test(b.t.table)) - (!!a.g.code + !!a.g.qty + /stock|inv|zaiko|在庫|库存/i.test(a.t.table)))[0];
          w.choice = { stock: best.t, columns: best.g, names: null };
          // An item table that shares the code column and has names or safety stock the stock table lacks: proposed too.
          const code = best.g.code, missing = ['name', 'unit', 'safety'].filter((k) => !best.g[k]);
          const items = code && missing.length ? w.tables.filter((t) => t !== best.t && t.columns.some((c) => c.name === code)).map((t) => ({ t, g: guess(t) })).find((x) => missing.some((k) => x.g[k])) : null;
          if (items) w.choice.names = { schema: items.t.schema, table: items.t.table, key: code, name: missing.includes('name') ? items.g.name || '' : '', unit: missing.includes('unit') ? items.g.unit || '' : '', safety: missing.includes('safety') ? items.g.safety || '' : '' };
          w.preview = null;
          w.step = 'map';
          return true;
        }
        await save();
        return true;
      }
      if (w.step === 'map') { await save(); return true; }
    }
    return false;
  }
  function change(el) {
    if (el.name === 'wiz-scope') { w.scope = el.value; return true; }
    if (el.dataset.cfg === 'database') { if (w.name && /PostgreSQL|MySQL|SQL Server/.test(w.name)) w.name = ''; w.cfg.database = el.value; w.cfg.port = String(PORT[el.value]); if (el.value === 'mysql' && !w.cfg.ssl) w.cfg.ssl = 'insecure'; return true; }
    if (el.dataset.map === 'stock') { const t = findTable(el.value); w.choice = { stock: t, columns: t ? guess(t) : {}, names: null }; w.preview = null; return true; }
    if (el.dataset.col) { w.choice.columns[el.dataset.col] = el.value; w.preview = null; return true; }
    if (el.dataset.map === 'names') { const t = findTable(el.value); w.choice.names = t ? { schema: t.schema, table: t.table, key: t.columns.find((c) => c.name === w.choice.columns.code)?.name || guess(t).code || '', name: guess(t).name || '', unit: guess(t).unit || '', safety: w.choice.columns.safety ? '' : guess(t).safety || '' } : null; w.preview = null; return true; }
    if (el.dataset.ncol) { w.choice.names[el.dataset.ncol] = el.value; w.preview = null; return true; }
    return false;
  }
  return { view, click, change, reset: () => { w = fresh(); }, readInputs };
}
