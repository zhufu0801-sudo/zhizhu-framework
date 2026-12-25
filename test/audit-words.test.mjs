// The record of operations (操作记录) in the reader's language: the stored line stays as written, the page words it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditWords, auditTemplates } from '../public/audit-words.js';

const root = join(import.meta.dirname, '..'), HAN = /[一-鿿]/;

test('操作记录：句子、插件前缀、嵌套的选项都译出来；名字、编号原样；中文不变；没见过的句子保持原样', () => {
  assert.equal(auditWords('创建助手「工厂助手」', 'ja'), 'アシスタント「工厂助手」を作成');
  assert.equal(auditWords('[插件 finance] 修改记账设置（编辑者不能查看账目，币种 JPY，不算税）', 'en'), 'Changed bookkeeping settings (editors may not see the books, currency JPY, no tax) (plugin finance)');
  assert.equal(auditWords('更新额度提醒设置：预算 80%，余额 用掉 80% 时提醒', 'ja'), '利用枠のお知らせ設定を変更：予算 80%、残高 80% 使用で通知');
  assert.equal(auditWords('批准并执行写操作：erp.erp_transfer（申请 f2bad35f，申请人 佐藤，追踪 0d755631）', 'en'), 'Approved and carried out: erp.erp_transfer (request f2bad35f, asked by 佐藤, trace 0d755631)');
  assert.equal(auditWords('创建助手「工厂助手」', 'zh-CN'), '创建助手「工厂助手」');
  assert.equal(auditWords('从没见过的一句话', 'ja'), '从没见过的一句话');
  assert.equal(auditWords(null, 'ja'), '');
  assert.equal(auditWords('x'.repeat(700), 'en').length, 700);
});

test('操作记录的词表：不重复，占位符对得上，英文里没有中文', () => {
  const seen = new Set();
  for (const [zh, ja, en] of auditTemplates) {
    assert(!seen.has(zh), 'twice: ' + zh); seen.add(zh);
    const slots = zh.split(/\{#?\}/).length - 1;
    for (const text of [ja, en]) { assert(text?.trim(), zh); for (const [, n] of text.matchAll(/\{(\d)~?\}/g)) assert(Number(n) >= 1 && Number(n) <= slots, zh); }
    assert(!HAN.test(en.replace(/知筑/g, '')), en);
  }
});

test('程序写的每一种操作记录都有日文和英文', () => {
  const starts = auditTemplates.map(([zh]) => zh), missing = [];
  let count = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (['node_modules', 'vendor', 'public'].includes(entry.name)) continue;
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) { walk(path); continue; }
      if (!/\.mjs$/.test(entry.name) || /\.test\.mjs$/.test(entry.name)) continue;
      for (const [, before, text, after] of readFileSync(join(root, path), 'utf8').matchAll(/\baudit\(([^'\n]{0,60}?), '((?:\\.|[^'\\])*)'(.)/g)) {
        if (!HAN.test(text) || /[?{]/.test(before)) continue;
        count++;
        // A whole sentence has its own rule; one that goes on after this piece has a rule that begins the same way.
        if (after === ')' ? auditWords(text, 'en') === text : !starts.some((zh) => { const head = zh.split(/\{#?\}/)[0]; return zh.startsWith(text.trimEnd()) || (head.length > 3 && text.startsWith(head)); })) missing.push(path + ': ' + text);
      }
    }
  };
  for (const dir of ['modules', 'plugins']) walk(dir);
  assert(count > 150, 'found ' + count);
  assert.deepEqual(missing, []);
});
