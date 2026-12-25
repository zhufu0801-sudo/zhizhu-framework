// One language on the screen: what the system itself writes is shown in the reader's language, and each company
// keeps the interface language it was last used in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { logWords } from '../plugins/erp/public/log-words.js';
import { argumentName } from '../public/ui/argument-value.js';
import { translateMessage } from '../public/i18n.js';
import { readChoices, languageFor } from '../public/ui/company-language.js';

const root = new URL('../', import.meta.url), read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

test('ERP 日志：服务器写的每一种记录都有日文和英文，名称、编码、ERP 自己的话保持原样', () => {
  assert.equal(logWords('デモ ERP（サンプル）：更新 5 个物料', 'ja'), 'デモ ERP（サンプル）：5 品目を更新');
  assert.equal(logWords('条码 4901 → M-1', 'en'), 'Barcode 4901 → M-1');
  assert.equal(logWords('调拨 D-HQ → D-F1：急ぎ，DB-1005 × 5（祝福 批准）', 'ja'), '移動 D-HQ → D-F1：急ぎ、DB-1005 × 5（承認：祝福）');
  assert.equal(logWords('Dolibarr：连不上 Dolibarr：ECONNREFUSED', 'ja', (x) => x.replace('连不上 Dolibarr：', 'Dolibarr に接続できません：')), 'Dolibarr：Dolibarr に接続できません：ECONNREFUSED');
  assert.equal(logWords('条码 4901 → M-1', 'zh-CN'), '条码 4901 → M-1');
  // Every fixed sentence passed to log() in the plugin: filled in with samples, nothing Chinese may be left of it.
  const calls = [...read('plugins/erp/plugin.mjs').matchAll(/\blog\((?:row\.)?tenant, '(\w+)', (.+)\);/g)].filter(([, kind]) => kind !== 'error');
  assert(calls.length >= 12);
  for (const [, kind, code] of calls) for (const [before, direction] of [[null, 'in'], [{}, 'out']]) {
    const said = new Function('row', 'before', 'name', 'changed', 'result', 'barcode', 'code', 'n', 'note', 'common', 'qty', 'approval', 'm', 'expected', 'actual', 'return ' + code)(
      { name: 'ERP', code: 'A-1', barcode: '49', qty: 3, warehouse_code: 'W' }, before, 'ERP', 5, { items: 6 }, '49', 'A-1', 2, '调拨 W → V', { code: 'A-1' }, 4, { approvedBy: { name: 'Sato' } }, { direction }, 1, 2);
    for (const lang of ['ja', 'en']) assert(!/[个条码调拨连读试写标记删据]|扫描|物料|新建|修改|以 ERP/.test(logWords(said, lang)), kind + ' · ' + said + ' → ' + logWords(said, lang));
  }
  assert(read('plugins/erp/public/index.js').includes('logWords(l.text,lang,tr)'));
});

test('审批页：每个会改数据的工具，参数名都有三种语言', () => {
  assert.deepEqual(['zh-CN', 'ja', 'en'].map((l) => argumentName('quantity', {}, l)), ['数量', '数量', 'Quantity']);
  assert.deepEqual(['zh-CN', 'ja', 'en'].map((l) => argumentName('lines', { description: 'JSON 数组：商品编码、数量、单价' }, l, (x) => translateMessage(x, l))), ['商品编码、数量、单价', '商品コード・数量・単価', 'product code, quantity, unit price']);
  for (const name of fs.readdirSync(new URL('plugins/', root))) {
    const file = new URL('plugins/' + name + '/plugin.json', root);
    if (!fs.existsSync(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const tool of (manifest.contributes?.tools || manifest.tools || []).filter((x) => x.readOnly === false)) for (const [key, property] of Object.entries(tool.inputSchema?.properties || {})) {
      const [zh, ja, en] = ['zh-CN', 'ja', 'en'].map((l) => argumentName(key, property, l, (x) => translateMessage(x, l)));
      assert(zh !== key && en !== key && !/[一-鿿]/.test(en) && (ja !== zh || !/[单设备额区间编备]/.test(ja)), name + ' ' + tool.name + '.' + key + ': ' + [zh, ja, en].join(' / '));
    }
  }
});

test('界面语言跟着公司走：换公司就换成那家上次用的语言；没选过的不变，坏数据不影响', () => {
  const choices = readChoices(JSON.stringify({ a: 'ja', b: 'zh-CN', c: 'xx', d: 3 }));
  assert.deepEqual(choices, { a: 'ja', b: 'zh-CN' });
  assert.deepEqual([languageFor(choices, 'a', 'zh-CN'), languageFor(choices, 'a', 'ja'), languageFor(choices, 'new', 'ja'), languageFor(choices, 'constructor', 'ja')], ['ja', '', '', '']);
  for (const bad of [null, '', '[1]', '{', '"ja"']) assert.deepEqual(readChoices(bad), {});
  for (const page of ['public/app.js', 'public/ask.js', 'public/ui/back-nav.js']) assert(/import '\.\/(ui\/)?company-language\.js';/.test(read(page)), page);
});

test('浏览器标题：每个页面写三种语言，或由页面自己设', () => {
  for (const file of fs.readdirSync(new URL('public/', root)).filter((f) => f.endsWith('.html'))) {
    const title = /<title>([^<]*)<\/title>/.exec(read('public/' + file))?.[1] || '', own = ['index', 'ask', 'portal', 'knowledge', 'wiki', 'guest'].includes(file.replace('.html', ''));
    if (!own) assert.equal(title.split(' / ').length, 3, file + ': ' + title);
  }
});
