// Connects the REAL instance on this computer (http://127.0.0.1:4321) to a cloud model.
// The person at the keyboard signs in as a company administrator and enters the model's API key
// themselves. The key is not shown, not written to any file by this script, and sent only to the
// instance on this computer, which stores it encrypted with its own master key.
// It then checks the connection with one short answer and, if asked, switches on the 数据表 plugin.
//   node scripts/model-key.mjs [env file with OPENAI_API_KEY=…]
// PORT (as in .env) or ZHIZHU_ORIGIN chooses another local instance.
import fs from 'node:fs';
import { hidden, ask, keyFromText, clipboardText } from './key-input.mjs';

export const origin = (process.env.ZHIZHU_ORIGIN || 'http://127.0.0.1:' + (process.env.PORT || 4321)).replace(/\/$/, '');
{
  const url = new URL(origin);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname))
    throw new Error('这个脚本只连接本机的实例（默认 http://127.0.0.1:4321）');
}

// The connection offered when nothing is filled in yet.
export const DEFAULT_MODEL = Object.freeze({
  mode: 'cloud', protocol: 'responses', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.1-terra', reasoningEffort: '',
  outputTokens: 16000, contextTokens: 262144, timeoutSeconds: 300, tokenParameter: 'max_completion_tokens', temperatureMode: 'omit',
});
const SETTINGS = ['mode', 'protocol', 'baseUrl', 'model', 'outputTokens', 'contextTokens', 'timeoutSeconds', 'tokenParameter', 'temperatureMode', 'reasoningEffort'];
export const settingsOf = (model) => Object.fromEntries(SETTINGS.filter((key) => model[key] !== undefined).map((key) => [key, model[key]]));
// A connection worth keeping: a cloud service that someone already filled in.
export const hasCloudConnection = (model) => model.mode === 'cloud' && !!model.baseUrl && !!model.model;
const describe = (m) => `${m.model}（${m.baseUrl}，${m.protocol === 'responses' ? 'Responses 接口' : m.protocol === 'compatible' ? 'Chat Completions 接口' : 'Ollama'}）`;

export function client() {
  let cookie = '';
  return async function call(route, method = 'GET', body) {
    let response;
    try {
      response = await fetch(origin + '/api' + route, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(330000),
      });
    } catch (error) {
      throw Object.assign(new Error(`连接 ${origin} 失败（${error.cause?.code || error.name}）`), { status: 0 });
    }
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) throw Object.assign(new Error(data.error || 'HTTP ' + response.status), { status: response.status, data });
    return data;
  };
}

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      if ((await (await fetch(origin + '/api/health', { signal: AbortSignal.timeout(2000) })).json()).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`知筑没有响应：${origin}。请先双击 start.cmd，并保持那个窗口开着。`);
}

async function signIn(api) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const email = await ask('管理员账号（邮箱）> ');
    if (!email) throw new Error('没有输入账号');
    const password = await hidden('密码> ', (text) => String(text).split(/\r?\n/)[0]);
    try {
      await api('/login', 'POST', { email, password });
      return;
    } catch (error) {
      if (error.status !== 401 && error.status !== 400) throw error;
      console.log('账号或密码不对' + (attempt < 3 ? '，请再试一次。' : '。'));
    }
  }
  throw new Error('三次都没有登录成功。忘记密码可以在登录页用“账号安全”找回，或请实施人员重置。');
}

async function chooseCompany(api) {
  const owned = (await api('/me')).workspaces.filter((w) => w.role === 'owner');
  if (!owned.length) throw new Error('这个账号不是任何企业的管理员，不能设置模型');
  if (owned.length === 1) return owned[0];
  console.log('这个账号管理多个企业：');
  owned.forEach((w, i) => console.log(`  ${i + 1}. ${w.name}`));
  const n = Number(await ask('输入序号后回车> '));
  return owned[n - 1] || (() => { throw new Error('没有这个序号'); })();
}

async function readKey(model) {
  const file = process.argv[2];
  if (file) {
    const key = keyFromText(fs.readFileSync(file, 'utf8'));
    if (!key) throw new Error('这个文件里没有找到密钥（应有一行 OPENAI_API_KEY=…）：' + file);
    console.log('已从拖入的文件读取密钥。');
    return key;
  }
  console.log(model.hasKey ? '已经保存过密钥。直接回车沿用它；要换新的，粘贴后回车。' : '请先把 API key 复制到剪贴板（整行 OPENAI_API_KEY=… 也可以），然后二选一：');
  if (!model.hasKey) {
    console.log('  1. 点一下这个窗口，直接按回车：从剪贴板读取。');
    console.log('  2. 在这里粘贴（Ctrl+V 或鼠标右键），看到一串 * 后按回车。');
    console.log('密钥不会显示出来。');
  }
  const line = await hidden('API key> ');
  let key = keyFromText(line);
  if (!key && !line.trim() && !model.hasKey) {
    key = keyFromText(clipboardText());
    if (key) console.log('已从剪贴板读取。');
  }
  if (!key && !(model.hasKey && !line.trim())) throw new Error('没有收到有效的密钥（应为一整段不含空格的字符，至少 20 位）。请先复制密钥，再重新运行。');
  return key;
}

export async function offerTables(api, base) {
  let listed;
  try { listed = await api(base + '/plugins'); } catch { return; }
  const tables = listed.plugins.find((p) => p.name === 'tables');
  if (!tables) return;
  if (tables.enabled) { console.log('「数据表」插件已经启用。'); return; }
  if (tables.status !== 'loaded') { console.log('「数据表」插件没有通过加载检查，请在“插件”页面查看原因。'); return; }
  console.log('');
  console.log('「数据表」插件还没有启用。启用后，管理员可以在页面上建表，或把 Excel / CSV（例如员工名单）直接导入成表。');
  console.log('启用不会把表里的数据发给云端模型：要让助手读表，还需要另外在“插件”页面勾选“允许发送到云端模型”。');
  if ((await ask('现在启用吗？输入 y 后回车启用，直接回车跳过> ')).toLowerCase() !== 'y') { console.log('已跳过。以后可以在“插件”页面启用。'); return; }
  await api(base + '/plugins/tables', 'PUT', { revision: tables.revision, enabled: true });
  console.log('「数据表」插件已启用。');
}

async function main() {
  console.log('知筑正式实例：' + origin);
  await waitForServer();
  const api = client();
  await signIn(api);
  const company = await chooseCompany(api),
    base = '/workspaces/' + company.id;
  console.log('企业：' + company.name);

  let model = await api(base + '/model');
  let settings = settingsOf(model);
  if (hasCloudConnection(model)) console.log('现在的模型连接：' + describe(model) + (model.hasKey ? '，已有密钥' : '，还没有密钥'));
  else {
    console.log('还没有连接云端模型。将使用：' + describe(DEFAULT_MODEL) + '，和演示走查时跑通的一样。');
    const name = await ask('直接回车确认；要用别的模型，输入模型名后回车> ');
    if (name && /\s/.test(name)) throw new Error('模型名不能有空格');
    settings = { ...DEFAULT_MODEL, ...(name ? { model: name } : {}) };
  }
  console.log('');
  // A new connection drops a key saved for another address, so it needs one now.
  const key = await readKey({ ...model, hasKey: hasCloudConnection(model) && model.hasKey });
  try {
    await api(base + '/model', 'PUT', { revision: model.revision, ...settings, ...(key ? { apiKey: key } : {}) });
  } catch (error) {
    throw new Error('保存模型设置没有成功：' + error.message + (/主机名|解析/.test(error.message) ? '。请检查这台电脑能否上网、能否访问 ' + settings.baseUrl : ''));
  }
  console.log(key ? `密钥已保存（${key.length} 个字符，由知筑用本机主密钥加密存放）。` : '模型设置已保存，密钥沿用原来的。');

  model = await api(base + '/model');
  try {
    const listed = await api(base + '/model/test', 'POST', {});
    console.log(`连接测试通过：这个密钥可以使用 ${listed.models.length} 个模型。`);
    if (!listed.selectedAvailable) {
      const similar = listed.models.filter((name) => /^gpt|^o\d/.test(name)).slice(0, 8);
      console.log(`注意：所选模型 ${model.model} 不在其中。可用的有：${similar.join('、') || listed.models.slice(0, 8).join('、')} 等。`);
      console.log('请在“模型连接”页面换一个模型名后保存，或重新运行本脚本并输入模型名。');
      return;
    }
  } catch (error) {
    throw new Error('连接测试没有通过：' + error.message + '。请检查密钥是否正确、这台电脑能否访问 ' + model.baseUrl);
  }
  console.log('正在让模型回答一个测试问题（会用掉很少的额度）…');
  try {
    const probe = await api(base + '/model/probe', 'POST', { confirm: true });
    console.log(`生成测试通过${probe.tokens ? `（约 ${probe.tokens} 个 token）` : ''}。模型已经可以用了。`);
  } catch (error) {
    throw new Error('生成测试没有通过：' + error.message + '。连接是通的，但这个模型不能正常回答；可以在“模型连接”页面换一个模型再试');
  }

  await offerTables(api, base);
  console.log('');
  console.log('下一步：打开 ' + origin + ' ，按工作台上“开始使用”的步骤创建助手、放入资料、验收并发布。');
  console.log('密钥已经存进知筑。剪贴板里如果还留着密钥，可以随便复制一段别的文字把它覆盖掉。');
}

if (process.argv[1] && process.argv[1].endsWith('model-key.mjs'))
  main().catch((error) => {
    console.log('');
    console.log('没有完成：' + error.message);
    process.exitCode = 1;
  });
