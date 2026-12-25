// What the server refuses, in the reader's language: a sentence is translated as a whole or stays as it is. It used to
// be replaced word by word, so a Japanese or English page could show half of each language, and the pages of plugins
// no longer found the sentence in their own lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { messages } from '../public/messages.js';
import { translateMessage, translateSentence } from '../public/i18n.js';

const root = join(import.meta.dirname, '..'), HAN = /[一-鿿]/, KANA = /[ぁ-ヺ]/;

test('整句翻译：普通的句子、带名字和数字的句子、流程的“第 N 步”', () => {
  assert.equal(translateSentence('没有这个商品', 'ja'), 'この商品はありません');
  assert.equal(translateSentence('没有这个商品“ノズル”', 'en'), 'No such product: “ノズル”');
  assert.equal(translateSentence('第 {} 行角色须为member或editor'.replace(' {} ', '7'), 'ja'), '7 行目の権限は member か editor にしてください');
  assert.equal(translateSentence('第 3 步：“允许提交写操作申请”只能是开或关', 'ja'), 'ステップ 3：「書き込みの申請を許可」はオンかオフだけです');
  assert.equal(translateSentence('没有这个商品', 'zh-CN'), '没有这个商品');
});

test('译不全就整句保持原样，不出现半句中文半句外文；插件页还能认出自己的句子', () => {
  assert.equal(translateSentence('没有这个部件（架空的新句子）', 'en'), '没有这个部件（架空的新句子）');
  assert.equal(translateSentence('ERP 的接口地址无效', 'en'), 'ERP 的接口地址无效');
  // Covered word by word, with a detail after the colon that is not ours to translate.
  assert.match(translateSentence('10 秒内没有连上钉钉：超时', 'en'), /^Could not connect to DingTalk within 10 seconds: 超时$/);
  assert.equal(translateSentence(undefined, 'ja'), '');
  assert.equal(translateSentence('<b>x</b>', 'en'), '<b>x</b>');
});

test('整句词表：不重复，三种语言齐全，占位符对得上', () => {
  assert.equal(new Set(messages.map(([zh]) => zh)).size, messages.length);
  for (const row of messages) {
    assert.equal(row.length, 3, row[0]);
    const [zh, ja, en] = row, slots = zh.split('{}').length - 1;
    assert(ja.trim() && en.trim(), zh);
    for (const text of [ja, en]) for (const [, n] of text.matchAll(/\{(\d)\}/g)) assert(Number(n) >= 1 && Number(n) <= slots, zh);
    assert(!HAN.test(en.replace(/知筑|中文=日本語|“ERP 库存”/g, '')), 'English: ' + en);
    assert(KANA.test(ja) || /対応形式/.test(ja), 'Japanese: ' + ja);
  }
});

// Every refusal written as one plain sentence, and every sentence in a plugin's own list.
const said = () => {
  const out = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      // An add-on brings its own words (extras/<name>); it may stand among the plugins while the tests run.
      if (['node_modules', 'vendor', 'public'].includes(entry.name) || existsSync(join(root, 'extras', entry.name))) continue;
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) { walk(path); continue; }
      if (!/\.mjs$/.test(entry.name) || /\.test\.mjs$/.test(entry.name)) continue;
      const text = readFileSync(join(root, path), 'utf8');
      for (const [, s] of text.matchAll(/\bfail\(\s*\d{3}\s*,\s*'((?:\\.|[^'\\])*)'\s*[,)]/g)) if (HAN.test(s)) out.set(s.replace(/\\(.)/g, '$1'), path);
      for (const [, body] of text.matchAll(/\n(?:export )?const (?:MESSAGES|M) = (?:Object\.freeze\()?\{([\s\S]*?)\n\}/g)) for (const [, s] of body.matchAll(/:\s*'((?:\\.|[^'\\])*)'/g)) if (HAN.test(s)) out.set(s.replace(/\\(.)/g, '$1'), path);
    }
  };
  for (const dir of ['modules', 'plugins']) walk(dir);
  return out;
};
test('服务器会说的每一句拒绝都有日文和英文', () => {
  const own = Object.fromEntries(['tables', 'erp', 'inventory', 'finance'].map((name) => [name, readFileSync(join(root, 'plugins', name, 'public/index.js'), 'utf8')]));
  const missing = [], all = said();
  assert(all.size > 700, 'found ' + all.size);
  for (const [zh, path] of all) {
    const plugin = /^plugins\/(tables|erp|inventory|finance)\//.exec(path)?.[1];
    // These pages carry their own lists.
    if (plugin && own[plugin].includes("'" + zh.replace(/'/g, "\\'"))) continue;
    const rest = (text) => text.replace(/“[^”]*”|「[^」]*」|知筑|中文=日本語/g, '');
    if (HAN.test(rest(translateSentence(zh, 'en')))) missing.push('en ' + path + ' ' + zh);
    const ja = rest(translateSentence(zh, 'ja'));
    if (HAN.test(ja) && ja === rest(zh)) missing.push('ja ' + path + ' ' + zh);
  }
  assert.deepEqual(missing, []);
});
