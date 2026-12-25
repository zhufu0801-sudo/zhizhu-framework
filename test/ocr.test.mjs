import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseIsolated } from '../modules/knowledge/parsers/parse-service.mjs';
import { imageSize } from '../modules/knowledge/parsers/ocr.mjs';
import { createApp } from '../server.mjs';
const asset = (n) => fs.readFileSync(new URL('./fixtures/' + n, import.meta.url));
function digitalPdf(pages = 1) {
  const font = pages + 3,
    content = pages + 4,
    stream = 'BT /F1 30 Tf 50 700 Td (Travel allowance 500) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' +
      Array.from({ length: pages }, (_, i) => i + 3 + ' 0 R').join(' ') +
      '] /Count ' +
      pages +
      ' >>',
    ...Array.from(
      { length: pages },
      () =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`,
    ),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n',
    offsets = [];
  objects.forEach((s, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${s}\nendobj\n`;
  });
  const at = Buffer.byteLength(pdf);
  return Buffer.from(
    pdf +
      'xref\n0 ' +
      (objects.length + 1) +
      '\n0000000000 65535 f \n' +
      offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`,
  );
}
test('PDF默认保留文字层、显式全页OCR及页数上限', async () => {
  const pdf = digitalPdf();
  assert(!(await parseIsolated('digital.pdf', pdf)).includes('[OCR'));
  const forced = await parseIsolated('mixed.pdf', pdf, { forceOcr: true });
  assert(forced.includes('[OCR'));
  assert(forced.includes('500'));
  await assert.rejects(parseIsolated('too-many.pdf', digitalPdf(11), { forceOcr: true }), /10页/);
});
test('本地真实OCR：中日英PNG、JPEG和扫描PDF页码', async (t) => {
  for (const name of ['ocr-policy.png', 'ocr-policy.jpg', 'ocr-scan.pdf'])
    await t.test(name, async () => {
      const text = await parseIsolated(name, asset(name));
      assert(text.includes('第 1 页 [OCR'));
      assert(text.includes('500'));
      assert(text.includes('报销'));
      assert(text.includes('宿泊'));
      assert(text.includes('Travel'));
      assert(text.includes('人工核对'));
    });
});
test('OCR恶意尺寸、损坏输入及取消', async () => {
  const bad = Buffer.from(asset('ocr-policy.png'));
  bad.writeUInt32BE(99999, 16);
  assert.throws(() => imageSize(bad), /像素/);
  await assert.rejects(
    parseIsolated('fake.png', Buffer.from('https://external.invalid/private')),
    /PNG/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    parseIsolated('cancel.png', asset('ocr-policy.png'), { signal: controller.signal }),
    /取消/,
  );
  const running = new AbortController(),
    promise = parseIsolated('running.png', asset('ocr-policy.png'), { signal: running.signal });
  running.abort();
  await assert.rejects(promise, /取消/);
});
test('OCR持久化导入：预检、人工修正、确认幂等与重启', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-import-'));
  let app = createApp({ dataDir: dir }),
    cookie = '',
    origin;
  async function start() {
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    origin = 'http://127.0.0.1:' + app.server.address().port;
  }
  async function api(p, method = 'GET', body) {
    const r = await fetch(origin + '/api' + p, {
      method,
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data));
    return data;
  }
  await start();
  try {
    await api('/register', 'POST', {
      email: 'ocr@fixture.test',
      password: 'fixture-password',
      name: 'OCR',
      company: 'fictional',
    });
    const t = (await api('/me')).workspaces[0].id,
      base = '/workspaces/' + t,
      aid = (await api(base + '/assistants', 'POST', { name: 'OCR测试', mission: '依资料回答' }))
        .id,
      ap = base + '/assistants/' + aid;
    const j = await api(ap + '/imports', 'POST', {
      requestKey: 'ocr-fixture',
      name: 'ocr-policy.png',
      base64: asset('ocr-policy.png').toString('base64'),
    });
    let result;
    for (let i = 0; i < 400; i++) {
      result = await api(ap + '/imports/' + j.id);
      if (['review', 'failed'].includes(result.state)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(result.state, 'review');
    assert(result.text.includes('500'));
    assert.equal((await api(ap + '/docs')).length, 0);
    await app.close();
    app = createApp({ dataDir: dir });
    await start();
    assert.equal((await api(ap + '/imports/' + j.id)).state, 'review');
    const corrected = '人工核对：住宿报销上限500元。宿泊費の上限500元。',
      body = { name: '核对后资料', access: 'admin', text: corrected };
    const saved = await api(ap + '/imports/' + j.id + '/commit', 'POST', body),
      again = await api(ap + '/imports/' + j.id + '/commit', 'POST', body);
    assert.equal(saved.id, again.id);
    const docs = await api(ap + '/docs');
    assert.equal(docs.length, 1);
    assert.equal(docs[0].text, corrected);
    assert.equal(docs[0].access, 'admin');
  } finally {
    await app.close();
  }
});
