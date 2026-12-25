// AI 隐私盾 in 知筑 (2026-12-21). The gateway itself is a separate program on the same computer
// (ai-privacy-shield, shield/zhizhu_gateway.py); 知筑 sends cloud model requests through it when
// ZHIZHU_SHIELD_URL is set (modules/core/shield.mjs). Here: the company's settings for it.
//   /api/workspaces/<t>/shield/stop   POST { stopped }   /ledger   GET: the latest records, without content
//   /api/workspaces/<t>/shield   GET (administrators): whether the gateway is on, the settings, the gateway's counts
//                                PUT { revision, terms, maskPrices, unattendedAfterRedaction, autoNames }
//   /api/workspaces/<t>/shield/switch   POST { active }: this company through the gateway or not
// terms: the company's dictionary, one term per line; "机密: …" asks a person every time, "核心: …" never leaves.
// "除外: …" keeps a name out of the ones collected by themselves (names.mjs).
// Kept sealed (the terms are what the company wants protected) and given to the gateway on first use.
import { fail, now, hash } from '../core/values.mjs';
import { shieldConfig, shieldCall, shieldHeaders, setShieldDictionary, setShieldSwitch, withShield } from '../core/shield.mjs';
import { createNames, nameForms } from './names.mjs';

// active: false — this company's cloud requests do not go through the gateway (its own switch, see /switch).
const DEFAULTS = Object.freeze({ terms: '', maskPrices: true, unattendedAfterRedaction: false, autoNames: true, active: true });
const MAX_TERMS = 100;
const LEVEL = /^\s*(机密|機密|核心|confidential|core)\s*[:：]\s*(.*)$/i;
const EXCEPT = /^\s*(?:除外|排除|対象外|except)\s*[:：]\s*(.*)$/i;

export function termLines(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}
export function checkTerms(text) {
  if (typeof text !== 'string' || text.length > 200000) fail(400, '保密词典格式不正确');
  const lines = termLines(text);
  if (lines.filter((line) => !EXCEPT.test(line)).length > MAX_TERMS || lines.length > 1000) fail(400, '保密词典最多 ' + MAX_TERMS + ' 条');
  lines.forEach((line, index) => {
    const term = (line.match(LEVEL)?.[2] ?? line.match(EXCEPT)?.[1] ?? line).trim();
    if (term.length < 2 || term.length > 4096) fail(400, '保密词典第 ' + (index + 1) + ' 条太短或太长（每条 2–4096 个字）');
  });
  return lines;
}

export function createShield(context) {
  const { db, get, run, audit, owner, vault } = context, collected = createNames(context);
  db.exec('CREATE TABLE IF NOT EXISTS shield_settings(tenant TEXT PRIMARY KEY, revision INTEGER NOT NULL, config TEXT NOT NULL, updated TEXT NOT NULL, updated_by TEXT NOT NULL)');
  function read(t) {
    const row = get('SELECT * FROM shield_settings WHERE tenant=?', t);
    return { ...DEFAULTS, ...(row ? JSON.parse(vault.open(row.config)) : {}), revision: row?.revision || 0, updated: row?.updated || '' };
  }
  // The collected names, without those the company excepted (either form of a name excepts both).
  function autoNames(t, s, lines, fresh) {
    if (!s.autoNames) return [];
    const except = new Set(lines.flatMap((line) => nameForms(line.match(EXCEPT)?.[1] ?? '')).map((x) => x.toLowerCase()));
    return collected.collect(t, fresh).names.filter((name) => !nameForms(name).some((x) => except.has(x.toLowerCase())));
  }
  // What the gateway is given. The revision changes with the content, so a gateway that has an older
  // dictionary (or none, after a restart) asks for it again.
  function dictionary(t) {
    const s = read(t), lines = termLines(s.terms), terms = lines.filter((line) => !EXCEPT.test(line)), names = autoNames(t, s, lines);
    if (s.autoNames) {
      const { missing, full } = collected.collect(t);
      if (missing.length) fail(503, '隐私盾：客户和供应商的名称没有读到，没有发送。请稍后再试；一直这样时请管理员看“AI 隐私盾”页', 'SHIELD_NAMES');
      if (full) fail(409, '隐私盾：客户和供应商的名称太多，超出隐私盾能处理的数量，没有发送。请管理员在“AI 隐私盾”页处理', 'SHIELD_NAMES');
    }
    return { names, revision: 'r' + s.revision + '-' + hash(JSON.stringify([terms, s.maskPrices, s.unattendedAfterRedaction, names])).slice(0, 16), terms, maskPrices: s.maskPrices, unattendedAfterRedaction: s.unattendedAfterRedaction };
  }
  setShieldDictionary(dictionary);
  setShieldSwitch((t) => read(t).active === false);
  const save = (t, u, prev, config) => run('INSERT INTO shield_settings VALUES(?,?,?,?,?) ON CONFLICT(tenant) DO UPDATE SET revision=excluded.revision,config=excluded.config,updated=excluded.updated,updated_by=excluded.updated_by',
    t, prev.revision + 1, vault.seal(JSON.stringify(config)), now(), u.id);

  async function routes({ t, m, u, p, method, body }) {
    owner(m);
    // The company's stop switch and its latest ledger records, both kept by the gateway.
    if (p[4] === 'stop' || p[4] === 'ledger') {
      if (p[5] || method !== (p[4] === 'stop' ? 'POST' : 'GET')) fail(405, '不支持的操作');
      const shield = shieldConfig() || fail(409, '隐私盾没有开启');
      if (p[4] === 'stop' && typeof body?.stopped !== 'boolean') fail(400, '隐私盾设置无效');
      const r = await withShield({ tenant: t, user: u.id, session: 'status' }, () => shieldCall(shield, method, '/shield/' + p[4], p[4] === 'stop' ? { stopped: body.stopped } : undefined, shieldHeaders(shield)))
        .catch(() => fail(502, '连不上隐私盾，没有执行'));
      if (r.status !== 200) fail(502, '隐私盾没有执行（' + (r.value?.error?.code || r.status) + '）');
      if (p[4] === 'stop') audit(t, u.id, body.stopped ? '隐私盾：紧急停止本企业向云端模型发送' : '隐私盾：恢复本企业向云端模型发送');
      return r.value;
    }
    // The company's own switch: off sends its cloud requests straight to the model service, with nothing replaced.
    // The other settings and the dictionary are kept for when it is switched back on.
    if (p[4] === 'switch') {
      if (p[5] || method !== 'POST') fail(405, '不支持的操作');
      if (typeof body?.active !== 'boolean') fail(400, '隐私盾设置无效');
      const prev = read(t);
      if (prev.active !== body.active) {
        save(t, u, prev, { autoNames: prev.autoNames, terms: prev.terms, maskPrices: prev.maskPrices, unattendedAfterRedaction: prev.unattendedAfterRedaction, active: body.active });
        audit(t, u.id, body.active ? '隐私盾：本企业重新开启，云端模型请求经隐私盾发出' : '隐私盾：本企业关闭，云端模型请求不再经隐私盾，内容不做遮盖');
      }
      return { active: read(t).active, revision: read(t).revision };
    }
    if (p[4]) fail(404, '不存在');
    if (method === 'GET') {
      const s = read(t), shield = shieldConfig();
      let gateway = null;
      if (shield) {
        try {
          const r = await withShield({ tenant: t, user: u.id, session: 'status' }, () => shieldCall(shield, 'GET', '/shield/status', undefined, shieldHeaders(shield)));
          gateway = r.status === 200 ? r.value : { error: r.value?.error?.code || 'HTTP ' + r.status };
        } catch { gateway = { error: 'unreachable' }; }
      }
      const lines = termLines(s.terms), names = autoNames(t, s, lines, true), { sources, failed, missing, full } = collected.collect(t);
      return { enabled: !!shield, settings: { ...s, count: lines.filter((line) => !EXCEPT.test(line)).length }, gateway,
        names: { count: names.length, list: names.slice(0, 500), ...(s.autoNames ? { sources, failed, missing, full } : { sources: [], failed: [], missing: [], full: false }) } };
    }
    if (method === 'PUT') {
      const prev = read(t);
      if (body.revision !== prev.revision) fail(409, '设置已变化，请刷新');
      const terms = checkTerms(body.terms ?? '');
      for (const key of ['maskPrices', 'unattendedAfterRedaction']) if (typeof body[key] !== 'boolean') fail(400, '隐私盾设置无效');
      if (body.autoNames !== undefined && typeof body.autoNames !== 'boolean') fail(400, '隐私盾设置无效');
      const config = { autoNames: body.autoNames ?? prev.autoNames, terms: terms.join('\n'), maskPrices: body.maskPrices, unattendedAfterRedaction: body.unattendedAfterRedaction, active: prev.active };
      save(t, u, prev, config);
      // The terms themselves stay out of the audit log.
      audit(t, u.id, '更新隐私盾设置：保密词典 ' + terms.length + ' 条，客户和供应商名' + (config.autoNames ? '自动遮盖' : '不自动遮盖') + '，金额和图号' + (config.maskPrices ? '遮盖' : '不遮盖') + '，定时任务' + (config.unattendedAfterRedaction ? '可以发送遮盖后的内容' : '不能发送需要确认的内容'));
      return { ...read(t), count: terms.length };
    }
    fail(405, '不支持的操作');
  }
  return { routes, dictionary };
}
