// AI 隐私盾 (2026-12-21): with ZHIZHU_SHIELD_URL and ZHIZHU_SHIELD_KEY set, every cloud model request
// (Chat Completions) goes through the local privacy gateway instead of straight to the provider.
// The model settings stay as they are (address, key, the company's cloud rules); the gateway forwards
// only to the one provider it was started with and refuses anything else.
//   shieldContext   who is asking: { tenant, user, session, unattended } — set around model work
//   shieldConfig()  null when the gateway is off; otherwise { url, key }
//   shieldCall()    a JSON call to the gateway's own endpoints (dictionary, confirm, status)
import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import { fail } from './values.mjs';

export const shieldContext = new AsyncLocalStorage();
export const withShield = (identity, work) => shieldContext.run(identity, work);
// For model work outside governance tracking: keeps an identity already set, otherwise sets this one.
export const shieldAs = (tenant, user, kind, work) => shieldContext.getStore() ? work()
  : withShield({ tenant, user, session: kind + ':' + new Date().toISOString().slice(0, 10), unattended: false }, work);

export function shieldConfig(env = process.env) {
  const raw = env.ZHIZHU_SHIELD_URL || '';
  if (!raw) return null;
  let u;
  try { u = new URL(raw); } catch { fail(500, '隐私盾地址格式不正确（ZHIZHU_SHIELD_URL）'); }
  // The gateway listens on this computer only: anything else would send data in the clear.
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || !u.port || u.pathname !== '/' || u.search || u.username)
    fail(500, '隐私盾地址只能是本机地址，例如 http://127.0.0.1:8790（ZHIZHU_SHIELD_URL）');
  const key = env.ZHIZHU_SHIELD_KEY || '';
  if (key.length < 32) fail(500, '隐私盾已开启但本机密钥不对（ZHIZHU_SHIELD_KEY）');
  return { url: 'http://127.0.0.1:' + u.port, host: '127.0.0.1:' + u.port, key };
}

// A company can switch the shield off for itself ("AI 隐私盾" page, administrators only): its cloud model requests
// then go straight to the model service, as on a server without the gateway, and can be switched back at any time.
// Registered by modules/shield/service.mjs. A request that cannot be tied to a company stays behind the shield.
//   shieldFor()     shieldConfig() for the company that is asking; null when the gateway is off or the company
//                   switched it off
let switchedOff = () => false;
export const setShieldSwitch = (fn) => { switchedOff = fn; };
export function shieldFor(tenant = shieldContext.getStore()?.tenant, env = process.env) {
  const shield = shieldConfig(env);
  return shield && tenant && switchedOff(tenant) ? null : shield;
}

// Identity headers for the gateway. Without them nothing is sent: the gateway keeps each company's
// placeholders, confirmations and ledger apart by them.
export function shieldHeaders(shield, { purpose = 'chat' } = {}) {
  const who = shieldContext.getStore();
  if (!who?.tenant || !who?.user) fail(409, '隐私盾：无法确定是哪家企业、哪个人发出的请求，已阻止发送', 'SHIELD_IDENTITY');
  return {
    'x-shield-key': shield.key,
    'x-shield-tenant': String(who.tenant),
    'x-shield-user': String(who.user),
    'x-shield-session': String(who.session || 'default').slice(0, 200),
    'x-shield-purpose': purpose,
    ...(who.unattended ? { 'x-shield-unattended': '1' } : {}),
  };
}

export function shieldCall(shield, method, path, body, headers = {}) {
  const data = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request(shield.url + path, {
      method, agent: false, timeout: 15000,
      headers: { Accept: 'application/json', Host: shield.host, 'x-shield-key': shield.key, ...headers,
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => { size += chunk.length; if (size <= 262144) chunks.push(chunk); });
      response.on('end', () => {
        let value = {};
        try { value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
        resolve({ status: response.statusCode, value });
      });
      response.on('error', () => reject(Object.assign(Error('隐私盾没有响应'), { status: 502, reasonCode: 'SHIELD_UNREACHABLE' })));
    });
    request.on('timeout', () => request.destroy(Object.assign(Error('隐私盾没有响应'), { status: 502, reasonCode: 'SHIELD_UNREACHABLE' })));
    request.on('error', (e) => reject(e.reasonCode ? e : Object.assign(Error('连不上隐私盾：请先启动隐私盾（tools\\run_zhizhu_shield.ps1）'), { status: 502, reasonCode: 'SHIELD_UNREACHABLE' })));
    if (data) request.write(data);
    request.end();
  });
}

// The company's dictionary, pushed to the gateway when it does not have the current one (first use,
// gateway restarted, dictionary changed). Registered by modules/shield/service.mjs.
let dictionaryOf = null;
export const setShieldDictionary = (fn) => { dictionaryOf = fn; };
export async function pushShieldDictionary(shield) {
  const who = shieldContext.getStore();
  if (!dictionaryOf || !who?.tenant) fail(409, '隐私盾：企业的保密词典还没有准备好', 'SHIELD_DICTIONARY');
  const dictionary = dictionaryOf(who.tenant);
  const r = await shieldCall(shield, 'PUT', '/shield/dictionary', dictionary, shieldHeaders(shield));
  if (r.status !== 200) fail(502, '隐私盾没有接受保密词典（' + (r.value?.error?.code === 'DICTIONARY_TERM_UNSUPPORTED' ? '第 ' + r.value.error.number + ' 条无法识别，请改写或删掉' : r.value?.error?.code || r.status) + '）', 'SHIELD_DICTIONARY');
  return dictionary.revision;
}
export const shieldRevision = (tenant) => (dictionaryOf ? dictionaryOf(tenant).revision : '');

// What the gateway's refusals mean, in words a person can act on.
const BLOCKED = {
  CORE_REQUIRES_LOCAL: '内容里有“核心”级保密词条，隐私盾不允许发给云端模型',
  UNATTENDED_CONFIRMATION: '这是无人值守的任务（定时任务等），内容需要人确认后才能发给云端模型，已阻止',
  EGRESS_DICTIONARY_TERM: '发出前的最后检查发现保密词条原文，已阻止',
  COMPANY_PROHIBITION: '企业规定不允许这样发送',
  CONTENT_LIMIT: '内容太长，超出隐私盾能检查的范围，已阻止',
  STRUCTURE_INCOMPLETE: '有一段内容太长或格式不完整，隐私盾没能检查完，已阻止',
  LOG_TOO_LARGE: '有一段内容太长，隐私盾没能检查完，已阻止',
  COMPANY_STOPPED: '企业管理员已停止向云端模型发送。要恢复，请管理员到“AI 隐私盾”页操作',
  MAPPING_CAPACITY: '这个会话里要遮盖的不同名称和数值太多，已阻止。请缩小查询范围，或稍后再试',
  STRUCTURE_LIMIT: '内容的层次或条数太多，隐私盾没能检查完，已阻止。请缩小查询范围',
  EMERGENCY_STOP: '隐私盾已紧急停用，没有发送',
  ACTOR_SUSPENDED: '隐私盾已停用这个账号的发送',
  RECIPIENT_SUSPENDED: '隐私盾已停用向这个模型服务发送',
};
export function shieldError(status, value) {
  const e = value?.error || {}, code = e.code || '';
  const make = (message, reasonCode, extra = {}) => Object.assign(Error(message), { status, reasonCode, ...extra });
  if (code === 'SHIELD_CONFIRM_REQUIRED')
    return make('隐私盾：这次要发给云端模型的内容需要你确认', 'SHIELD_CONFIRM', { status: 409, shield: { operation: e.operation, level: e.level, reason: e.reason, sessionGrantable: !!e.sessionGrantable, findings: e.findings || [] } });
  if (code === 'SHIELD_BLOCKED') return make('隐私盾：' + (BLOCKED[e.reason] || '已阻止发送（' + e.reason + '）'), 'SHIELD_BLOCKED', { status: 403 });
  if (code === 'SHIELD_DICTIONARY_STALE') return make('隐私盾需要更新保密词典', 'SHIELD_DICTIONARY_STALE', { status: 409 });
  if (code === 'SHIELD_UPSTREAM_MISMATCH') return make('隐私盾连接的模型服务和这里设置的不一样，已阻止（请用同一个服务地址启动隐私盾）', 'SHIELD_UPSTREAM', { status: 409 });
  if (code === 'SHIELD_DAILY_LIMIT') return make('隐私盾今天的发送次数已到上限', 'SHIELD_LIMIT', { status: 429 });
  if (code === 'SHIELD_STORAGE') return make('隐私盾写不进外发账本（磁盘可能满了），没有发送。请管理员检查磁盘空间', 'SHIELD_STORAGE', { status: 503 });
  if (code === 'SHIELD_LOCAL_ONLY') return make('隐私盾拒绝了这次连接：本机密钥不对', 'SHIELD_KEY', { status: 502 });
  if (code === 'SHIELD_UNSUPPORTED_CONTENT') return make('隐私盾：请求里有它检查不了的内容（图片、文件、声音或文字以外的数值），已阻止发送', 'SHIELD_BLOCKED', { status: 403 });
  if (code === 'UPSTREAM_STATUS') return make('模型服务返回 HTTP ' + e.upstream, 'MODEL_HTTP', { status: 502, upstream: e.upstream });
  return make('隐私盾拒绝了这次发送（' + (code || status) + '）', 'SHIELD_REFUSED', { status: status >= 500 ? 502 : status });
}
