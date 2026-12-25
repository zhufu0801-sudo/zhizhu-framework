// Customer and supplier names for the privacy shield, collected from the company's own data (2026-12-22), so
// nobody has to type them into the dictionary. Sources: columns of data tables that hold such names, the party
// of stock orders, and the machinery extension's lists. Read here by the server for the shield only; the names
// go to the gateway on this computer, never to a model.
const PARTY = '客户|客戶|顾客|顧客|お客様|得意先|取引先|納入先|供应商|供應商|供货商|厂商|仕入先|発注先|外注先|最终客户|最終客户|エンドユーザー?|最終顧客|納品先|甲方|协力会社|協力会社|buyers?|customers?|clients?|suppliers?|vendors?';
// A column called 客户 / 顧客名 / Supplier name, in any table.
export const PARTY_FIELD = new RegExp('^(?:' + PARTY + ')\\s*(?:企业|公司|会社)?[\\s_]*(?:名称|名|全称|簡称|简称|name)?\\s*(?:[(（][^()（）]{0,12}[)）])?$', 'i');
// In a table that is itself a list of customers or suppliers: the column with the company's name.
export const PARTY_TABLE = new RegExp('^[^\\s非]{0,8}(?:' + PARTY + ')\\s*(?:名单|列表|清单|信息|资料|档案|主数据|台账|管理|一覧|リスト|マスタ|マスター|台帳|情報|表|list|master)*$', 'i');
export const NAME_FIELD = /^(?:名称|名前|全称|公司|公司名|公司名称|企业|企业名称|会社|会社名|社名|name|company|company\s*name)$/i;

const LEGAL = /株式会社|有限会社|合同会社|合資会社|合名会社|（株）|\(株\)|㈱|（有）|\(有\)|㈲|股份有限公司|有限责任公司|有限公司|\b(?:co\.?,?\s*ltd|corporation|corp|inc|gmbh|ltd|llc|limited|company)\b\.?/gi;
const VAGUE = /^(?:其他|其它|その他|無し|なし|不明|未定|个人|個人|个人客户|個人客|散客|现金|現金|自社|本社|内部|社内|other|others|none|unknown|n\/a|user|model|role|content|system|assistant|function|tool|customer|client|supplier|vendor|buyer|name|part|company|sample|general|standard|international|global|test|テスト|测试|[-—ー*?？.]+)$/i;

// The name as written, without its legal form, and without remarks in brackets
// ("株式会社サンプル精機（大阪）" → also "サンプル精機(大阪)" and "サンプル精機").
export function nameForms(value) {
  const name = String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 200 || VAGUE.test(name) || /^[\d\s.,\-/:]+$/.test(name)) return [];
  const forms = [name], tidy = (x) => x.replace(/\s+/g, ' ').replace(/^[\s,.、・]+|[\s,.、・]+$/g, '');
  for (const form of [tidy(name.replace(LEGAL, ' ')), tidy(name.replace(LEGAL, ' ').replace(/\([^()]*\)|【[^】]*】/g, ' '))])
    if (!forms.includes(form) && form.length >= (/^[\x20-\x7e]*$/.test(form) ? 4 : 3) && !VAGUE.test(form)) forms.push(form);
  return forms;
}

export const MAX_NAMES = 15000; // the gateway takes 20000
const KEEP_MS = 30000;

export function createNames(context) {
  const { all, get, db } = context, cache = new Map(), last = new Map(); // last: company → source → its names when they were last read
  // The machinery extension is delivered as a package of its own; its tables are read as they are.
  function machinery(t) {
    const out = [];
    for (const [table, column] of [['customers', 'name'], ['suppliers', 'name'], ['orders', 'customer'], ['shop', 'customer']]) {
      const name = 'plg_machinery__' + table;
      if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", name)) continue;
      if (!db.prepare('PRAGMA table_info("' + name + '")').all().some((c) => c.name === column)) continue;
      out.push(...all('SELECT DISTINCT "' + column + '" AS v FROM "' + name + '" WHERE tenant=? LIMIT 20000', t).map((r) => r.v));
    }
    return out;
  }
  // { names, sources: [{ source, count }], failed: [source], missing: [source], full }
  // A source that cannot be read keeps the names read before (failed); one never read since the start is
  // missing: then nothing may be sent, as nobody could tell which names go out (service.mjs).
  function collect(t, fresh = false) {
    const known = cache.get(t);
    if (!fresh && known && Date.now() - known.at < KEEP_MS) return known.value;
    const names = new Set(), sources = [], failed = [], missing = [];
    if (!last.has(t)) last.set(t, new Map());
    const before = last.get(t), seen = new Set();
    const add = (source, read) => {
      seen.add(source);
      try {
        const mine = new Set(), forms = new Set();
        for (const value of read()) { const of = nameForms(value); if (of.length) mine.add(of[0]); for (const form of of) forms.add(form); }
        before.set(source, { count: mine.size, forms });
      } catch (error) {
        (before.has(source) ? failed : missing).push(source);
        console.error(JSON.stringify({ event: 'shield_names_failed', source, error: String(error?.code || error?.name || 'error') }));
      }
      const known = before.get(source);
      if (known?.count) sources.push({ source, count: known.count });
      for (const form of known?.forms || []) names.add(form);
    };
    const chosen = get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='object_sources'")
      ? all("SELECT source AS 'table',key_field AS field FROM object_sources WHERE tenant=? AND type IN ('customer','supplier')", t) : [];
    for (const { plugin, read } of context.plugins?.partyNames?.(t, { chosen, PARTY_FIELD, PARTY_TABLE, NAME_FIELD }) || []) add(plugin, read);
    add('machinery', () => machinery(t));
    // A plugin that is no longer loaded: its names still stand in histories and documents.
    for (const source of [...before.keys()].filter((x) => !seen.has(x))) add(source, () => { throw Error('not loaded'); });
    const list = [...names].sort();
    const value = { names: list.slice(0, MAX_NAMES), sources, failed, missing, full: list.length > MAX_NAMES };
    cache.set(t, { at: Date.now(), value });
    return value;
  }
  return { collect };
}
