// Documents: how far each may be relied on (official / reference / awaiting review), told to the model with the
// sources, and reminders to the owner when a review date arrives or a document is about to expire. Fictional data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeModel } from './helpers/agent.mjs';
import { localDay } from '../modules/core/values.mjs';

const day = (offset) => localDay(offset);

test('资料权威等级：可设可清除，只有编辑者能改，回答时随资料告诉模型', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  const rule = (await h.call('owner', h.as + '/docs', 'POST', { name: '安全库存规则（虚构）', text: '座布的安全库存为每月销量的1.5倍。', category: '生产', access: 'all' })).id;
  const old = (await h.call('owner', h.as + '/docs', 'POST', { name: '旧版库存规则（虚构）', text: '座布的安全库存为每月销量的1倍。', category: '生产', access: 'all' })).id;
  const at = h.as + '/quality-tools/authority';
  await h.call('member', at, 'PUT', { doc: rule, level: 'official' }, 403);
  await h.call('owner', at, 'PUT', { doc: rule, level: 'final' }, 400);
  await h.call('owner', at, 'PUT', { doc: 'nope', level: 'official' }, 404);
  await h.call('owner', at, 'PUT', { doc: rule, level: 'official' });
  await h.call('owner', at, 'PUT', { doc: old, level: 'review' });
  const view = await h.call('owner', h.as + '/quality-tools');
  assert.deepEqual(view.authority.map((x) => [x.name, x.level]).sort(), [['安全库存规则（虚构）', 'official'], ['旧版库存规则（虚构）', 'review']]);
  assert.equal((await h.call('owner', h.as + '/docs')).find((d) => d.id === rule).authority, 'official');

  // The model is told which source is the official one and which awaits review.
  model.reset(() => ({ content: '座布的安全库存为每月销量的1.5倍 [1]。' }));
  await h.call('owner', h.as + '/chat', 'POST', { question: '座布的安全库存怎么算？', draft: true });
  const prompt = JSON.stringify(model.requests.at(-1).body);
  assert.match(prompt, /唯一口径/);
  assert.match(prompt, /待复核/);

  // Cleared again: nothing is said about it any more.
  await h.call('owner', at, 'PUT', { doc: old, level: '' });
  assert.deepEqual((await h.call('owner', h.as + '/quality-tools')).authority.map((x) => x.level), ['official']);
});

test('资料提醒：到了复核日期没复核、7 天内过期，各提醒责任人一次', async (t) => {
  const h = await harness(t, { grounded: false });
  const due = (await h.call('owner', h.as + '/docs', 'POST', { name: '设备点检表（虚构）', text: '折弯机每周点检一次。', category: '设备', access: 'all' })).id;
  await h.call('owner', h.as + '/docs', 'POST', { name: '年末促销价（虚构）', text: '12月促销价九折。', category: '销售', access: 'all', expires: day(3) });
  await h.call('owner', h.as + '/docs', 'POST', { name: '明年计划（虚构）', text: '明年新增一条产线。', category: '生产', access: 'all', expires: day(60) });
  const ownerId = (await h.call('owner', '/me')).user.id;
  const version = (await h.call('owner', h.as + '/docs')).find((d) => d.id === due).version;
  await h.call('owner', h.as + '/quality-tools/review', 'PUT', { doc: due, owner: ownerId, due: day(-1), version });
  // The reminders run hourly, and once right after a start.
  await h.restart();
  const titles = async () => {
    for (let i = 0; i < 40; i++) {
      const items = (await h.call('owner', h.base + '/notifications')).items.filter((n) => n.kind === 'alert').map((n) => n.title['zh-CN']);
      if (items.length >= 2) return items.sort();
      await new Promise((r) => setTimeout(r, 100));
    }
    return [];
  };
  assert.deepEqual(await titles(), ['资料到了复核日期：设备点检表（虚构）', '资料快过期：年末促销价（虚构）']);
  // The sentence under the title is 知筑's own, so it comes in all three languages: a Japanese reader gets Japanese.
  const bodies = (await h.call('owner', h.base + '/notifications')).items.filter((n) => n.kind === 'alert').map((n) => n.body);
  for (const body of bodies) {
    assert.deepEqual(Object.keys(body), ['zh-CN', 'ja', 'en']);
    assert.match(body.ja, /確認日|有効期限/); assert.doesNotMatch(body.ja, /过期|请|复核/); assert.match(body.en, /^(Review date|Valid until) \d{4}-/);
  }
  // Once per date: another start sends nothing new.
  await h.restart();
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await h.call('owner', h.base + '/notifications')).items.filter((n) => n.kind === 'alert').length, 2);
  // The member is no editor: nothing for them.
  assert.equal((await h.call('member', h.base + '/notifications')).items.filter((n) => n.kind === 'alert').length, 0);
});

test('全公司术语表：口语和型号互相找得到，所有助手共用，最多 500 行，只有编辑者能改', async (t) => {
  const model = await fakeModel(t);
  const h = await harness(t, { grounded: false });
  await h.call('owner', h.base + '/model', 'PUT', { mode: 'local', protocol: 'compatible', baseUrl: model.url, model: 'fixture' });
  await h.call('owner', h.as + '/docs', 'POST', { name: '设备点检（虚构）', text: 'PB-200 每周点检一次。', category: '设备', access: 'all' });
  model.reset(() => ({ content: '每周一次。' }));
  const ask = async () => { await h.call('owner', h.as + '/chat', 'POST', { question: '折床要多久保养一次？', draft: true }); return JSON.stringify(model.requests.at(-1)?.body || ''); };
  assert.doesNotMatch(await ask(), /PB-200 每周点检一次/);
  const at = h.as + '/quality-tools/glossary';
  await h.call('member', at, 'PUT', { text: 'PB-200=折床' }, 403);
  await h.call('owner', at, 'PUT', { text: Array.from({ length: 501 }, (_, i) => '词' + i + '=别名' + i).join('\n') }, 400);
  await h.call('owner', at, 'PUT', { text: 'PB-200=折床|プレスブレーキ\n点检=保养' });
  assert.equal((await h.call('owner', h.as + '/quality-tools')).glossary.text, 'PB-200=折床|プレスブレーキ\n点检=保养');
  assert.match(await ask(), /PB-200 每周点检一次/);
});
