import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ja } from '../public/ja.js';
import { en } from '../public/en.js';
import { translateMessage } from '../public/i18n.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const scripts = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : scripts(path);
  return path.endsWith('.js') && !/[\\/](ja|en)\.js$/.test(path) ? [path] : [];
});

test('English catalog covers every Japanese entry and has no empty values', () => {
  const missing = Object.keys(ja).filter(key => !(key in en));
  assert.deepEqual(missing, []);
  assert(Object.values(en).every(value => typeof value === 'string' && value.trim()));
  assert(Object.keys(en).length >= Object.keys(ja).length);
});

test('two-language L() strings in pages fall back to the English catalog', () => {
  const call = /\bL\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*(['"])((?:\\.|(?!\3).)*)\3\s*\)/g;
  const missing = [];
  for (const file of [...scripts(join(root, 'public')), ...scripts(join(root, 'plugins'))]) {
    for (const match of readFileSync(file, 'utf8').matchAll(call)) {
      if (!(match[2] in en)) missing.push(file.slice(root.length).split(sep).join('/') + ': ' + match[2]);
    }
  }
  assert.deepEqual(missing, []);
});

test('server errors translate to English', () => {
  assert.equal(translateMessage('没有这个行业包', 'en'), 'This industry pack does not exist');
  assert.equal(translateMessage('请先填写 Bot ID 和 Secret', 'en'), 'Enter the Bot ID and Secret first');
  assert.match(translateMessage('10 秒内没有连上钉钉：timeout', 'en'), /^Could not connect to DingTalk within 10 seconds: timeout$/);
});
