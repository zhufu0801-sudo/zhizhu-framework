import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

const root = path.resolve(import.meta.dirname, '..');

test('手机网页版：每个页面都能添加到主屏幕，图标和清单按正确类型返回', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zz-mobile-')), app = createApp({ dataDir: dir });
  try {
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + app.server.address().port;

    // The manifest names an app that opens on the question page, full screen, with icons that exist.
    const manifest = await fetch(origin + '/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
    const app_ = await manifest.json();
    assert.equal(app_.display, 'standalone');
    assert.equal(app_.start_url, '/ask');
    assert(app_.icons.some((icon) => icon.sizes === '192x192') && app_.icons.some((icon) => icon.sizes === '512x512'));
    for (const icon of [...app_.icons.map((i) => i.src), '/icons/apple-touch-icon.png']) {
      const got = await fetch(origin + icon);
      assert.equal(got.status, 200, icon);
      assert.equal(got.headers.get('content-type'), 'image/png', icon);
      const bytes = Buffer.from(await got.arrayBuffer());
      assert.deepEqual([...bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], icon + ' 不是 PNG');
      assert.deepEqual(bytes, fs.readFileSync(path.join(root, 'public', icon)), icon + ' 传输后内容变了');
    }

    // Core pages and a plugin's page all carry the home-screen tags, once, inside <head>.
    for (const page of ['/', '/ask', '/portal', '/setup', '/plugins/tables/index.html']) {
      const got = await fetch(origin + page), text = await got.text();
      assert.equal(got.status, 200, page);
      assert.match(got.headers.get('content-type'), /^text\/html/, page);
      assert.equal(text.split('rel="manifest"').length, 2, page);
      assert(text.indexOf('rel="manifest"') < text.indexOf('</head>'), page);
      assert(text.includes('name="apple-mobile-web-app-capable" content="yes"') && text.includes('rel="apple-touch-icon"'), page);
      assert.match(text, /<meta name="viewport" content="[^"]*width=device-width/, page + ' 缺少 viewport');
      // Cache negotiation still works for the page as served.
      const etag = got.headers.get('etag');
      assert.equal((await fetch(origin + page, { headers: { 'If-None-Match': etag } })).status, 304, page);
    }

    // Scripts and styles are sent untouched.
    const script = await fetch(origin + '/ask.js');
    assert.match(script.headers.get('content-type'), /^text\/javascript/);
    assert(!(await script.text()).includes('rel="manifest"'));
    assert.match((await fetch(origin + '/ask.css')).headers.get('content-type'), /^text\/css/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('手机网页版：触摸设备上的输入框不小于 16px，避免 iPhone 聚焦时放大页面', () => {
  for (const file of ['style.css', 'portal.css', 'ask.css'])
    assert.match(fs.readFileSync(path.join(root, 'public', file), 'utf8'), /@media \(pointer:coarse\)\{input,select,textarea\{font-size:16px!important\}\}/, file);
});
