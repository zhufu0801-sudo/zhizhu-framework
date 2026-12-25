// C1 拍照录单 + G6 聊天里一句话登记: a photo of a receipt, invoice or delivery note, a pasted text, or one sentence in
// chat becomes a *pending* entry. Nothing is booked until a person has looked at the fields and pressed 确认;
// then it is written through the bookkeeping or stock plugin as that person, so their permissions and the company's
// approval rules apply exactly as if they had typed it in (a member's stock entry may still wait for approval).
//
//   GET    /api/workspaces/<t>/captures             mine (administrators and editors: everyone's), pending first
//   POST   /api/workspaces/<t>/captures             { file: { name, base64 } } a photo, or { text } a pasted text
//   PUT    /api/workspaces/<t>/captures/<id>        { revision, fields } corrected fields
//   POST   /api/workspaces/<t>/captures/<id>/confirm  { revision, account?, category? } books it
//   DELETE /api/workspaces/<t>/captures/<id>        { revision } throws it away (kept, marked 作废)
import { fail, str, id as newId, now } from '../core/values.mjs';
import { parseIsolated } from '../knowledge/parsers/parse-service.mjs';
import { readDocument, readSentence } from './parse.mjs';
import { tablePrefix } from '../plugins/store.mjs';

const KINDS = ['expense', 'income', 'receive', 'movement'];
const CONFIRM_WORDS = /^(确认|確認|确定|好|登记|はい|ok|yes|y)[。.!！]*$/i, CANCEL_WORDS = /^(取消|作废|不要|キャンセル|いいえ|cancel|no)[。.!！]*$/i;
const CHAT_WINDOW = 30 * 60000;
const LIMITS = { file: 8 * 1024 * 1024, text: 4000, pending: 200 };

export function createCaptures(context) {
  const { db, get, all, run, audit, vault, rate } = context;
  db.exec(`CREATE TABLE IF NOT EXISTS captures(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,user TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,data TEXT NOT NULL,raw TEXT NOT NULL DEFAULT '',result TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL,created TEXT NOT NULL,decided TEXT,decided_by TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS captures_scope ON captures(tenant,state,created);`);
  const seal = (v) => vault.seal(JSON.stringify(v)), open = (v) => (v ? JSON.parse(vault.open(v)) : {});
  const isAdmin = (m) => m.role === 'owner' || m.role === 'editor';
  const enabled = (t, name) => !!context.plugins?.enabled(t, name);
  const userOf = (id) => get('SELECT id,email,name FROM users WHERE id=?', id);

  async function products(t, u) {
    if (!enabled(t, 'inventory')) return [];
    try { return (await context.plugins.call(t, u, 'inventory', 'GET')).products.filter((p) => p.active); } catch { return []; }
  }
  function country(t) {
    if (!enabled(t, 'finance')) return '';
    // The bookkeeping plugin's own setting (read only here): which country's tax rules the company books under.
    try { return JSON.parse(get('SELECT tax FROM "' + tablePrefix('finance') + 'settings" WHERE tenant=?', t)?.tax || '{}').country || ''; } catch { return ''; }
  }
  function view(row, m) {
    const data = open(row.data), maker = userOf(row.user);
    return { id: row.id, source: row.source, kind: row.kind, state: row.state, fields: data, raw: m && (isAdmin(m) || m.user === row.user) ? (row.raw ? vault.open(row.raw) : '') : '',
      result: row.result ? JSON.parse(row.result) : null, revision: row.revision, created: row.created, decided: row.decided, decidedBy: row.decided_by, by: maker?.name || '', mine: m?.user === row.user };
  }
  function create(t, u, source, kind, fields, raw) {
    if (get("SELECT COUNT(*) n FROM captures WHERE tenant=? AND state='pending'", t).n >= LIMITS.pending) fail(429, '待确认的登记太多了（200 条），请先处理一些');
    const id = newId();
    run('INSERT INTO captures(id,tenant,user,source,kind,state,data,raw,revision,created) VALUES(?,?,?,?,?,?,?,?,?,?)', id, t, u.id, source, kind, 'pending', seal(fields), raw ? vault.seal(raw) : '', 1, now());
    audit(t, u.id, '新的待确认登记（' + { photo: '拍照', text: '粘贴文字', chat: '聊天' }[source] + '）');
    // Bookkeeping needs someone who can book: tell them, so a receipt does not wait unseen.
    if (kind === 'expense' || kind === 'income') {
      const bookers = all("SELECT user FROM members WHERE tenant=? AND role='owner'", t).map((x) => x.user).filter((x) => x !== u.id);
      if (bookers.length) context.notifications?.notify(t, bookers, { kind: 'task', link: '/captures', title: { 'zh-CN': '有单据等你确认入账', ja: '記帳待ちの伝票があります', en: 'A receipt is waiting to be booked' }, body: (u.name || '') + '：' + (fields.party || '') + (fields.amount ? ' ' + fields.amount : '') });
    }
    return get('SELECT * FROM captures WHERE id=?', id);
  }
  async function fromDocument(t, u, text, source) {
    const plain = String(text || '').trim();
    if (!plain) fail(422, '没有从图片里认出文字：请拍清楚一些、整张单据入镜，或直接粘贴文字');
    const read = readDocument(plain, { products: await products(t, u), country: country(t) });
    if (read.kind === 'receive' && !enabled(t, 'inventory')) fail(409, '这是送货单，但进销存没有启用');
    if ((read.kind === 'expense' || read.kind === 'income') && !enabled(t, 'finance')) fail(409, '这是收据或发票，但记账没有启用');
    return create(t, u, source, read.kind, read, plain.slice(0, LIMITS.text));
  }

  // Fields a person may correct before booking; each is checked again by the plugin when it is booked.
  function clean(kind, input = {}, before = {}) {
    const f = { ...before };
    if (input.day !== undefined) f.day = /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : fail(400, '日期须为 YYYY-MM-DD');
    if (input.party !== undefined) f.party = str(String(input.party), 80, false);
    if (input.note !== undefined) f.note = str(String(input.note), 200, false);
    if (kind === 'expense' || kind === 'income') {
      if (input.amount !== undefined) { const a = Number(input.amount); f.amount = Number.isFinite(a) && a > 0 && a < 1e12 ? Math.round(a * 100) / 100 : fail(400, '金额须为大于 0 的数字'); }
      if (input.kind !== undefined) f.kind = ['expense', 'income'].includes(input.kind) ? input.kind : fail(400, '类型无效');
      if (input.tax !== undefined) f.tax = { ...(before.tax || {}), ...(input.tax.rate !== undefined ? { rate: input.tax.rate === '' || input.tax.rate === null ? null : Number(input.tax.rate) } : {}), ...(input.tax.invoiceNo !== undefined ? { invoiceNo: str(String(input.tax.invoiceNo), 60, false) } : {}), ...(input.tax.partyTaxId !== undefined ? { partyTaxId: str(String(input.tax.partyTaxId), 40, false) } : {}) };
    }
    if (kind === 'receive' && input.items !== undefined) {
      if (!Array.isArray(input.items) || input.items.length > 50) fail(400, '送货单最多 50 行');
      f.items = input.items.map((i) => ({ code: str(String(i.code || ''), 40), name: str(String(i.name || ''), 80, false), unit: str(String(i.unit || ''), 10, false), qty: Number(i.qty) > 0 ? Number(i.qty) : fail(400, '数量须为大于 0 的数字') }));
    }
    if (kind === 'movement') {
      if (input.qty !== undefined) f.qty = Number(input.qty) > 0 ? Number(input.qty) : fail(400, '数量须为大于 0 的数字');
      if (input.move !== undefined) f.move = ['in', 'out'].includes(input.move) ? input.move : fail(400, '方向无效');
      if (input.product !== undefined) f.product = str(String(input.product), 80);
      if (input.reason !== undefined) f.reason = str(String(input.reason), 20);
    }
    return f;
  }
  const mine = (t, m, id) => {
    const row = get('SELECT * FROM captures WHERE id=? AND tenant=?', String(id || ''), t) || fail(404, '没有这条登记');
    if (!isAdmin(m) && row.user !== m.user) fail(404, '没有这条登记');
    return row;
  };
  const pending = (row, revision) => {
    if (row.state !== 'pending') fail(409, '这条登记已经处理过了');
    if (revision !== undefined && revision !== row.revision) fail(409, '内容已变化，请刷新后重试');
  };

  // Booking: through the plugin, as the person who confirms. Its answer is kept as the result.
  async function book(t, u, row, extra = {}) {
    const f = open(row.data);
    let result;
    if (row.kind === 'expense' || row.kind === 'income') {
      const kind = f.kind || row.kind;
      const tax = country(t) && f.tax ? { ...(f.tax.rate !== null && f.tax.rate !== undefined ? { rate: f.tax.rate } : {}), included: f.tax.included !== false, invoiceNo: f.tax.invoiceNo || '', partyTaxId: f.tax.partyTaxId || '' } : undefined;
      const entry = await context.plugins.call(t, u, 'finance', 'POST', ['entries'], { kind, amount: f.amount, day: f.day || undefined, party: f.party || '', category: str(String(extra.category || ''), 20), account: extra.account, paid: extra.paid !== false, note: (f.note ? f.note + '；' : '') + { photo: '拍照录入', text: '粘贴录入', chat: '聊天登记' }[row.source], ref: f.tax?.invoiceNo ? String(f.tax.invoiceNo).slice(0, 40) : '', ...(tax ? { tax } : {}) });
      result = { booked: 'finance', id: entry.id };
    } else if (row.kind === 'receive') {
      // A delivery note: one stock-in per line, as a purchase, with the note's date.
      if (!f.items?.length) fail(400, '送货单里没有认出物料，请先补上');
      const done = [];
      for (const item of f.items) done.push(await context.plugins.call(t, u, 'inventory', 'POST', ['movements'], { product: (await products(t, u)).find((p) => p.code === item.code)?.id || fail(400, '没有这个商品：' + item.code), kind: 'in', qty: item.qty, reason: 'purchase', day: f.day || undefined, ref: '', note: (f.party ? f.party + ' ' : '') + '送货单拍照录入' }));
      result = { booked: 'inventory', lines: done.length, pending: done.filter((x) => x.pending).length };
    } else {
      const r = await context.plugins.call(t, u, 'inventory', 'POST', ['movements'], { product: f.product, kind: f.move, qty: f.qty, reason: f.reason, note: { chat: '聊天登记', text: '粘贴录入', photo: '拍照录入' }[row.source] + (f.said ? '：' + String(f.said).slice(0, 60) : '') });
      result = { booked: 'inventory', pending: !!r.pending, stock: r.stock ?? null };
    }
    run("UPDATE captures SET state='done',result=?,revision=revision+1,decided=?,decided_by=? WHERE id=?", JSON.stringify(result), now(), u.name || '', row.id);
    audit(t, u.id, '确认登记：' + { expense: '支出', income: '收入', receive: '送货单入库', movement: '出入库' }[row.kind]);
    return result;
  }

  async function routes({ t, m, u, p, method, body = {}, url }) {
    const [, , , , id, action] = p;
    if (m.role === 'implementer') fail(403, '实施维护账号不能登记单据');
    if (!id && method === 'GET') {
      const state = ['pending', 'done', 'discarded'].includes(url?.searchParams.get('state')) ? url.searchParams.get('state') : 'pending';
      const rows = isAdmin(m) ? all('SELECT * FROM captures WHERE tenant=? AND state=? ORDER BY created DESC LIMIT 100', t, state) : all('SELECT * FROM captures WHERE tenant=? AND user=? AND state=? ORDER BY created DESC LIMIT 100', t, u.id, state);
      return { items: rows.map((r) => view(r, { ...m, user: u.id })), finance: enabled(t, 'finance'), inventory: enabled(t, 'inventory'), country: country(t) };
    }
    if (!id && method === 'POST') {
      rate('captures:' + u.id, 20);
      if (body.file) {
        const file = body.file;
        if (typeof file !== 'object' || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.(png|jpe?g)$/i.test(file.name)) fail(400, '请上传 PNG 或 JPEG 照片');
        const buffer = Buffer.from(file.base64, 'base64');
        if (!buffer.length) fail(400, '请上传 PNG 或 JPEG 照片');
        if (buffer.length > LIMITS.file) fail(413, '照片不能超过 8 MB');
        const text = await parseIsolated(file.name.toLowerCase(), buffer);
        return view(await fromDocument(t, u, String(text || '').replace(/^第 \d+ 页 \[OCR[^\n]*\n/gm, ''), 'photo'), { ...m, user: u.id });
      }
      const text = str(String(body.text ?? ''), LIMITS.text);
      // One line that names a product and a quantity is a stock entry; anything longer is a document.
      const said = text.includes('\n') ? null : readSentence(text, await products(t, u));
      if (said?.kind === 'movement') return view(create(t, u, 'text', 'movement', { ...said, said: text }, text), { ...m, user: u.id });
      return view(await fromDocument(t, u, text, 'text'), { ...m, user: u.id });
    }
    const row = mine(t, { ...m, user: u.id }, id);
    if (!action && method === 'PUT') {
      pending(row, body.revision);
      const fields = clean(row.kind, body.fields || {}, open(row.data));
      run('UPDATE captures SET data=?,revision=revision+1 WHERE id=?', seal(fields), row.id);
      return view(get('SELECT * FROM captures WHERE id=?', row.id), { ...m, user: u.id });
    }
    if (action === 'confirm' && method === 'POST') {
      pending(row, body.revision);
      // Claimed first, so two clicks (or the page and the chat) cannot book it twice.
      if (!run("UPDATE captures SET state='booking' WHERE id=? AND state='pending'", row.id).changes) fail(409, '这条登记已经处理过了');
      try { await book(t, u, row, body); }
      catch (error) { run("UPDATE captures SET state='pending' WHERE id=? AND state='booking'", row.id); throw error; }
      return view(get('SELECT * FROM captures WHERE id=?', row.id), { ...m, user: u.id });
    }
    if (!action && method === 'DELETE') {
      pending(row, body.revision);
      run("UPDATE captures SET state='discarded',revision=revision+1,decided=?,decided_by=? WHERE id=?", now(), u.name || '', row.id);
      audit(t, u.id, '作废一条待确认登记');
      return { discarded: true };
    }
    return undefined;
  }

  // G6: a message in a chat app. A sentence that names a product and a quantity becomes a pending entry and the reply
  // says what would be booked; "确认" within 30 minutes books it, "取消" throws it away. Anything else returns null and
  // goes to the assistant as before.
  async function fromChat(t, userId, text, lang = 'zh-CN', origin = '') {
    const say = (zh, ja, en) => (lang === 'ja' ? ja : lang === 'en' ? en : zh);
    const u = userOf(userId), m = context.member(t, userId);
    if (!u || m.role === 'implementer') return null;
    const q = String(text || '').trim();
    const last = get("SELECT * FROM captures WHERE tenant=? AND user=? AND source='chat' AND state='pending' AND created>? ORDER BY created DESC LIMIT 1", t, userId, new Date(Date.now() - CHAT_WINDOW).toISOString());
    if (last && CONFIRM_WORDS.test(q)) {
      if (!run("UPDATE captures SET state='booking' WHERE id=? AND state='pending'", last.id).changes) return say('这条已经处理过了。', 'この登録は処理済みです。', 'This one was already handled.');
      try {
        const r = await book(t, u, last);
        return r.pending ? say('已提交，等管理员批准后登记。', '申請しました。管理者の承認後に登録されます。', 'Sent: it is recorded once an administrator approves it.') : say('已登记。', '登録しました。', 'Recorded.') + (r.stock !== null && r.stock !== undefined ? say('现在库存 ', '現在の在庫 ', ' Stock now: ') + r.stock + '。' : '');
      } catch (error) {
        run("UPDATE captures SET state='pending' WHERE id=? AND state='booking'", last.id);
        if (!Number.isInteger(error?.status)) throw error;
        return say('没能登记：', '登録できませんでした：', 'Could not record: ') + String(error.message).slice(0, 200);
      }
    }
    if (last && CANCEL_WORDS.test(q)) {
      run("UPDATE captures SET state='discarded',revision=revision+1,decided=?,decided_by=? WHERE id=?", now(), u.name || '', last.id);
      return say('好的，这条作废了。', 'わかりました。取り消しました。', 'OK, discarded.');
    }
    if (!enabled(t, 'inventory')) return null;
    const said = readSentence(q, await products(t, u));
    if (!said) return null;
    if (said.unknown) return say(`没找到这个物料，没有登记。请写上物料编码，或在网页上登记：${origin}/captures`, `この品目が見つからず、登録していません。品目コードを書くか、画面で登録してください：${origin}/captures`, `Could not find that item; nothing recorded. Write its code, or record it on the web: ${origin}/captures`);
    create(t, u, 'chat', 'movement', { ...said, said: q }, q);
    const verb = said.move === 'out' ? say('出库', '出庫', 'out') : said.reason === 'return' ? say('退回入库', '返品入庫', 'return in') : say('入库', '入庫', 'in');
    return say(`要登记：${verb} ${said.code} ${said.name} ${said.qty} ${said.unit}。回复“确认”登记，回复“取消”作废（30 分钟内有效），或在网页上修改：${origin}/captures`,
      `登録内容：${verb} ${said.code} ${said.name} ${said.qty} ${said.unit}。「確認」と返信すると登録、「キャンセル」で取り消し（30 分以内）。画面で修正もできます：${origin}/captures`,
      `To record: ${verb} ${said.code} ${said.name} ${said.qty} ${said.unit}. Reply “yes” to record or “cancel” to discard (within 30 minutes), or change it on the web: ${origin}/captures`);
  }
  return { routes, fromChat };
}
