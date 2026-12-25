// D4 candidate knowledge from daily work, D5 the weekly Wiki check, D8 Chinese–Japanese documents, D9 meeting
// recordings. Fictional data; the model and the speech service are scripted local servers.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { harness, fakeModel } from './helpers/agent.mjs';
import { readCandidate } from '../modules/knowledge/harvest.mjs';
import { langOf } from '../modules/knowledge/bilingual.mjs';
import { langOf as pageLangOf } from '../public/ui/lang.js';
import { multipart } from '../modules/knowledge/audio.mjs';

async function company(t) {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'ollama', baseUrl: model.url, model: 'fixture' });
  return { h, model };
}
const setCloud = (h) => { const db = h.db(), m = JSON.parse(db.prepare('SELECT model FROM tenants').get().model); db.prepare('UPDATE tenants SET model=?').run(JSON.stringify({ ...m, mode: 'cloud' })); };

test('部件：候选知识的读取、语言判断（服务器和页面一致）、录音的 multipart', () => {
  assert.deepEqual(readCandidate('好的：{"title":"换供应商前先查资质","text":"供应商资质过期时，先换供应商再采购。"}'), { title: '换供应商前先查资质', text: '供应商资质过期时，先换供应商再采购。' });
  assert.equal(readCandidate('{"skip":true}'), null);
  assert.equal(readCandidate('没有 JSON'), null);
  for (const [text, lang] of [['報告書は月末までに提出してください。', 'ja'], ['报销单要在月底前提交。', 'zh-CN'], ['Submit the report by the end of the month.', 'en'], ['', '']]) {
    assert.equal(langOf(text), lang);
    assert.equal(pageLangOf(text), lang);
  }
  const m = multipart({ model: 'whisper-1' }, { name: 'a.mp3', type: 'audio/mpeg', bytes: Buffer.from('ID3') });
  assert.match(m.contentType, /^multipart\/form-data; boundary=/);
  assert.match(m.body.toString(), /name="model"\r\n\r\nwhisper-1[\s\S]*filename="a.mp3"\r\nContent-Type: audio\/mpeg\r\n\r\nID3/);
});

test('D4 沉淀知识：从审批说明整理出候选，审核后才成为资料（带来源）；不重复收集；不采用；成员不能用；云端模型要确认', async (t) => {
  const { h, model } = await company(t);
  await h.call('owner', h.base + '/plugins/inventory', 'PUT', { revision: 0, enabled: true });
  await h.call('owner', h.base + '/inventory/products', 'POST', { code: 'P-1', name: '钢管（架空）', unit: '根', opening: 0, safety: 0, price: 100 });
  for (const qty of [3, 4]) {
    const r = await h.call('member', h.base + '/plugins/inventory/tools/inventory_create_order', 'POST', { arguments: { kind: 'purchase', lines: JSON.stringify([{ code: 'P-1', qty }]) } });
    await h.call('owner', h.base + '/approvals/' + r.approval.id + '/reject', 'POST', { note: qty === 3 ? '东邦钢材的资质证书已过期，先换供应商再采购' : '数量太少，合并到月底一起买' });
  }
  const H = h.as + '/harvest';
  await h.call('member', H, 'GET', undefined, 403);
  await h.call('owner', H + '/collect', 'POST', { kinds: [] }, 400);
  model.reset((request) => (/资质/.test(JSON.stringify(request)) ? { content: '{"title":"供应商资质过期先换供应商","text":"供应商的资质证书过期时，不下采购单，先换有效资质的供应商。"}' } : { content: '{"skip":true}' }));
  const r = await h.call('owner', H + '/collect', 'POST', { kinds: ['approvals'], days: 30 });
  assert.deepEqual([r.looked, r.made, r.skipped], [2, 1, 1]);
  // Collecting again looks at nothing new.
  assert.equal((await h.call('owner', H + '/collect', 'POST', { kinds: ['approvals'], days: 30 })).looked, 0);
  const [c] = (await h.call('owner', H)).items;
  assert.equal(c.state, 'pending');
  assert.match(c.source, /审批说明/);
  // Nothing in the documents before acceptance.
  assert.equal((await h.call('owner', h.as + '/docs')).some((d) => d.name === c.title), false);
  const accepted = await h.call('owner', H + '/' + c.id + '/accept', 'POST', { title: '换供应商前先查资质', text: c.text });
  assert.equal(accepted.state, 'accepted');
  const doc = (await h.call('owner', h.as + '/docs')).find((d) => d.name === '换供应商前先查资质');
  assert.match(doc.text, /来源：审批说明/);
  await h.call('owner', H + '/' + c.id + '/accept', 'POST', {}, 409);
  // Pasted minutes, then rejected.
  model.reset(() => ({ content: '{"title":"设备点检改为每周一","text":"折弯机的点检从每月改为每周一上午。"}' }));
  await h.call('owner', H + '/collect', 'POST', { kinds: ['text'], text: '12 月生产例会：折弯机点检改为每周一上午做。', sourceName: '12 月生产例会' });
  const minutes = (await h.call('owner', H)).items.find((x) => x.kind === 'text');
  assert.equal((await h.call('owner', H + '/' + minutes.id + '/reject', 'POST', { note: '还没定' })).state, 'rejected');
  // A cloud model needs consent for this text.
  setCloud(h);
  assert.match((await h.call('owner', H + '/collect', 'POST', { kinds: ['text'], text: '新的记录内容十个字以上。' }, 409)).error, /云端/);
});

test('D5 Wiki 每周检查：来源失效会被查出并通知；成员不能看；现在检查', async (t) => {
  const { h } = await company(t);
  const doc = await h.call('owner', h.as + '/docs', 'POST', { name: '设备规程（架空）', text: '折弯机不可戴手套操作。', category: '安全', access: 'all' });
  const db = h.db(), aid = h.aid;
  const d = db.prepare('SELECT * FROM docs WHERE id=?').get(doc.id);
  const crypto = await import('node:crypto');
  db.prepare("INSERT INTO wiki_pages(id,tenant,assistant,title,body,deps,updated) VALUES(?,?,?,?,?,?,?)").run('w1', h.tenant, aid, '设备安全', '不可戴手套。[1]', JSON.stringify([{ id: d.id, version: d.version, digest: crypto.createHash('sha256').update(d.text).digest('hex'), access: 'all', expires: '' }]), new Date().toISOString());
  await h.call('member', h.base + '/wiki-weekly', 'GET', undefined, 403);
  const first = await h.call('owner', h.base + '/wiki-weekly', 'POST', {});
  assert.equal(first.checked, 1);
  // The source changes: the next check finds the page stale and tells the editors.
  await h.call('owner', h.as + '/docs/' + doc.id, 'PUT', { name: '设备规程（架空）', text: '折弯机不可戴手套操作。2026 年起加：必须戴护目镜。', category: '安全', access: 'all', version: 1 });
  const second = await h.call('owner', h.base + '/wiki-weekly', 'POST', {});
  assert.equal(second.errors >= 1, true);
  const runs = (await h.call('owner', h.base + '/wiki-weekly')).runs;
  assert.equal(runs[0].errors >= 1, true);
  assert(db.prepare("SELECT title FROM notifications WHERE title LIKE '%Wiki 每周检查%'").all().length >= 1);
});

test('D8 中日双语：标为译本；原文改了译本标“待更新”并通知；确认更新；同语言和自己不能关联；用模型生成译本；机密不发云端', async (t) => {
  const { h, model } = await company(t);
  const zh = await h.call('owner', h.as + '/docs', 'POST', { name: '报销制度（架空）', text: '出差住宿每晚不超过 600 元，需在月底前提交报销单。', category: '财务', access: 'all' });
  const ja = await h.call('owner', h.as + '/docs', 'POST', { name: '経費精算規程（架空）', text: '出張の宿泊費は一泊 600 元までです。月末までに精算書を提出してください。', category: '財務', access: 'all' });
  const zh2 = await h.call('owner', h.as + '/docs', 'POST', { name: '差旅补充（架空）', text: '高铁二等座可以报销，飞机需要事先审批。', category: '财务', access: 'all' });
  const D = h.as + '/docs/';
  await h.call('owner', D + ja.id + '/translation', 'POST', { of: ja.id }, 400);
  assert.match((await h.call('owner', D + zh2.id + '/translation', 'POST', { of: zh.id }, 400)).error, /同一种语言/);
  await h.call('member', D + ja.id + '/translation', 'POST', { of: zh.id }, 403);
  await h.call('owner', D + ja.id + '/translation', 'POST', { of: zh.id });
  let docs = await h.call('owner', h.as + '/docs');
  const jaView = docs.find((d) => d.id === ja.id), zhView = docs.find((d) => d.id === zh.id);
  assert.deepEqual([jaView.lang, jaView.translationOf.name, jaView.translationOf.stale, zhView.lang, zhView.translations.length], ['ja', '报销制度（架空）', false, 'zh-CN', 1]);
  // The original changes.
  await h.call('owner', D + zh.id, 'PUT', { name: '报销制度（架空）', text: '出差住宿每晚不超过 650 元，需在月底前提交报销单。', category: '财务', access: 'all', version: 1 });
  docs = await h.call('owner', h.as + '/docs');
  assert.equal(docs.find((d) => d.id === ja.id).translationOf.stale, true);
  assert(h.db().prepare("SELECT title FROM notifications WHERE title LIKE '%译本待更新%'").all().length >= 1);
  await h.call('owner', D + ja.id + '/translation', 'PUT', {});
  assert.equal((await h.call('owner', h.as + '/docs')).find((d) => d.id === ja.id).translationOf.stale, false);
  // Made by the model: a new document bound to the original, marked as machine translation.
  model.reset(() => ({ content: '高速鉄道の二等席は精算できます。飛行機は事前承認が必要です。' }));
  const made = await h.call('owner', D + zh2.id + '/translate', 'POST', { lang: 'ja' });
  const tr = (await h.call('owner', h.as + '/docs')).find((d) => d.id === made.id);
  assert.match(tr.name, /日文译本/);
  assert.match(tr.text, /机器翻译/);
  assert.equal(tr.translationOf.id, zh2.id);
  await h.call('owner', D + zh2.id + '/translate', 'POST', { lang: 'zh-CN' }, 400);
  // A restricted document is not sent to a cloud model.
  h.db().prepare('INSERT INTO doc_classifications(tenant,doc,level) VALUES(?,?,?)').run(h.tenant, zh.id, 'restricted');
  setCloud(h);
  assert.match((await h.call('owner', D + zh.id + '/translate', 'POST', { lang: 'en' }, 409)).error, /机密/);
});

test('D9 会议录音：管理员设置转写服务（密钥不回传）；上传录音转成资料；格式、未设置、云端未确认、成员都被拒', async (t) => {
  const { h } = await company(t);
  const seen = [];
  const speech = http.createServer(async (req, res) => {
    let raw = Buffer.alloc(0);
    for await (const c of req) raw = Buffer.concat([raw, c]);
    seen.push({ url: req.url, auth: req.headers.authorization || '', type: req.headers['content-type'], body: raw.toString('latin1') });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ text: '今天的生产例会决定：折弯机每周一上午点检，负责人是李工。' }));
  });
  await new Promise((r) => speech.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => speech.close(r)));
  const R = h.as + '/recordings', audio = Buffer.from('ID3fake-mp3-bytes').toString('base64');
  await h.call('owner', R, 'POST', { name: 'a.mp3', type: 'audio/mpeg', base64: audio }, 409);
  await h.call('member', h.base + '/speech', 'PUT', { mode: 'local', baseUrl: 'http://127.0.0.1:' + speech.address().port + '/v1' }, 403);
  const saved = await h.call('owner', h.base + '/speech', 'PUT', { mode: 'local', baseUrl: 'http://127.0.0.1:' + speech.address().port + '/v1', model: 'whisper-1', key: 'local-key' });
  assert.deepEqual([saved.settings.hasKey, JSON.stringify(saved).includes('local-key')], [true, false]);
  await h.call('owner', R, 'POST', { name: 'a.txt', type: 'text/plain', base64: audio }, 400);
  await h.call('member', R, 'POST', { name: 'a.mp3', type: 'audio/mpeg', base64: audio }, 403);
  const r = await h.call('owner', R, 'POST', { name: '12月生产例会.mp3', type: 'audio/mpeg', base64: audio, category: '会议记录' });
  assert.equal(seen[0].url, '/v1/audio/transcriptions');
  assert.equal(seen[0].auth, 'Bearer local-key');
  assert.match(seen[0].type, /^multipart\/form-data/);
  assert.match(seen[0].body, /whisper-1[\s\S]*12/);
  const doc = (await h.call('owner', h.as + '/docs')).find((d) => d.id === r.id);
  assert.equal(doc.name, '12月生产例会（录音转写）');
  assert.match(doc.text, /折弯机每周一上午点检[\s\S]*会议录音转写/);
  // A cloud service needs consent.
  h.db().prepare("UPDATE speech_settings SET mode='cloud'").run();
  assert.match((await h.call('owner', R, 'POST', { name: 'b.mp3', type: 'audio/mpeg', base64: audio }, 409)).error, /云端/);
});
