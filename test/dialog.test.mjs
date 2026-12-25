import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness } from './helpers/agent.mjs';

// Confirm and prompt boxes are drawn in the page (public/ui/dialog.js). A browser's own confirm() is answered
// "cancel" without being shown by embedded browsers, and a button that asks first then does nothing at all.
const root = new URL('../', import.meta.url);
const pages = [
  ...fs.readdirSync(new URL('public/', root)).filter((f) => f.endsWith('.js')).map((f) => 'public/' + f),
  ...fs.readdirSync(new URL('public/ui/', root)).filter((f) => f.endsWith('.js')).map((f) => 'public/ui/' + f),
  ...fs.readdirSync(new URL('plugins/', root)).flatMap((p) => { const dir = new URL(`plugins/${p}/public/`, root); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => `plugins/${p}/public/${f}`) : []; }),
];

test('页面脚本不再用浏览器自带的 confirm、prompt、alert；用到页面确认框的文件都引入了它', () => {
  assert(pages.length > 60, 'page scripts found: ' + pages.length);
  let users = 0;
  for (const f of pages) {
    if (f.endsWith('ui/dialog.js')) continue; // its comments name what it replaces
    const s = fs.readFileSync(new URL(f, root), 'utf8');
    assert(!/(?<![\w.$])(?:window\.)?(?:confirm|prompt|alert)\(/.test(s), f + ' calls a browser dialog');
    if (!/(confirmBox|promptBox)\(/.test(s)) continue;
    users++;
    assert.match(s, /import \{[^}]*\} from '(?:\.\/ui|\.|\/ui)\/dialog\.js';/, f + ' imports the dialog module');
    // Asked and waited for: a box that is not awaited would count as "yes" at once.
    for (const call of s.matchAll(/(.{0,6})(?:confirmBox|promptBox)\(/g)) assert(/await $|[{,]$|import \{$/.test(call[1]) || call[1].endsWith('await '), f + ': ' + call[0]);
  }
  assert(users >= 20, 'files that ask before acting: ' + users);
});

// A small stand-in for the browser: enough of the document for the box to be built, shown, answered and removed.
function fakePage(lang = 'zh-CN') {
  const made = [];
  const element = (tag) => {
    const listeners = {};
    const el = {
      tag, children: [], attributes: {}, className: '', textContent: '', value: '', open: false, removed: false, focused: false,
      setAttribute(k, v) { this.attributes[k] = v; }, append(...kids) { this.children.push(...kids); },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      showModal() { this.open = true; }, close() { this.open = false; }, remove() { this.removed = true; }, focus() { this.focused = true; }, select() {},
      // Dispatch as a browser would: every listener of that type, with what the box may call on the event.
      fire(type, extra = {}) { const event = { type, target: this, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...extra }; for (const fn of listeners[type] || []) fn(event); return event; },
    };
    made.push(el);
    return el;
  };
  const body = element('body'), head = element('head'), active = element('button');
  const document = { documentElement: { lang }, activeElement: active, head, body, createElement: element, contains: () => true };
  return { document, made, body, head, active, find: (test) => made.filter(test) };
}
async function load(page) {
  const source = fs.readFileSync(new URL('public/ui/dialog.js', root), 'utf8').replace(/^export const /gm, 'const ');
  return new Function('document', 'localStorage', source + '\nreturn { confirmBox, promptBox };')(page.document, { getItem: () => null });
}
const parts = (page) => {
  const box = page.find((e) => e.tag === 'dialog').at(-1);
  const [cancel, ok] = page.find((e) => e.tag === 'button' && e !== page.active).slice(-2);
  return { box, cancel, ok, text: page.find((e) => e.tag === 'p').at(-1), field: page.find((e) => e.tag === 'input').at(-1) };
};

test('确认框：确定为真，取消、Esc、点框外为假；按语言显示按钮；答完后框拿掉、焦点回到原处；页面自己的监听收不到框里的事件', async () => {
  const page = fakePage('ja'), { confirmBox } = await load(page);
  let asked = confirmBox('この記録を削除しますか？\n元に戻せません。');
  let { box, cancel, ok, text } = parts(page);
  assert.deepEqual([box.open, box.className, box.attributes.role, text.textContent, ok.textContent, cancel.textContent, ok.focused], [true, 'zz-ask', 'alertdialog', 'この記録を削除しますか？\n元に戻せません。', 'OK', 'キャンセル', true]);
  assert.equal(page.body.children.includes(box), true);
  // The message is put in as text, never as markup.
  assert.equal(box.attributes['aria-labelledby'], text.id);
  assert.equal(ok.fire('click').type, 'click');
  assert.equal(await asked, true);
  assert.deepEqual([box.open, box.removed, page.active.focused], [false, true, true]);
  // One style sheet for the page however many boxes are shown.
  assert.equal(page.head.children.length, 1);

  asked = confirmBox('x'); ({ box, cancel } = parts(page)); cancel.fire('click'); assert.equal(await asked, false);
  asked = confirmBox('x'); ({ box } = parts(page)); const esc = box.fire('cancel'); assert.deepEqual([await asked, esc.prevented], [false, true]);
  asked = confirmBox('x'); ({ box } = parts(page)); box.fire('click'); assert.equal(await asked, false);
  // A click on the text inside the box is not "outside", and nothing in the box reaches the page's listeners.
  asked = confirmBox('x'); ({ box, ok, text } = parts(page));
  for (const listener of ['click', 'keydown', 'input', 'change', 'submit']) assert.equal(box.fire(listener, { target: text }).stopped, true, listener);
  assert.equal(box.removed, false);
  ok.fire('click'); ok.fire('click');
  assert.equal(await asked, true);
  assert.equal(page.head.children.length, 1);

  const zh = fakePage('zh-CN'), cn = await load(zh); cn.confirmBox('删除？');
  assert.deepEqual([parts(zh).ok.textContent, parts(zh).cancel.textContent], ['确定', '取消']);
  const en = fakePage('en'), us = await load(en); us.confirmBox('Delete?');
  assert.deepEqual([parts(en).ok.textContent, parts(en).cancel.textContent], ['OK', 'Cancel']);
});

test('输入框：确定给出文字（可以是空的），取消给出 null；回车等于确定，输入法选字时的回车不算', async () => {
  const page = fakePage(), { promptBox } = await load(page);
  let asked = promptBox('不采用的原因（可空）：');
  let { field, ok, cancel } = parts(page);
  assert.deepEqual([field.value, field.focused, field.maxLength], ['', true, 500]);
  ok.fire('click');
  assert.equal(await asked, '');
  asked = promptBox('原因：', '已有的字'); ({ field, cancel } = parts(page));
  assert.equal(field.value, '已有的字');
  cancel.fire('click');
  assert.equal(await asked, null);
  asked = promptBox('原因：'); ({ field } = parts(page));
  field.value = '数量录错了';
  assert.equal(field.fire('keydown', { key: 'Enter', isComposing: true }).prevented, false);
  assert.equal(parts(page).box.removed, false);
  assert.equal(field.fire('keydown', { key: 'Enter', isComposing: false }).prevented, true);
  assert.equal(await asked, '数量录错了');
});

test('页面能通过 HTTP 取到确认框模块，不用登录', async (t) => {
  const h = await harness(t, { grounded: false });
  const r = await fetch(h.url('/ui/dialog.js'));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.match(await r.text(), /export const confirmBox/);
});
