import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
test('Wiki 检查界面：中日文、转义和成员入口限制', async () => {
  const source = fs.readFileSync(new URL('../public/wiki.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '');
  const root = {innerHTML:'',addEventListener(){}};
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  const run = new AsyncFunction('document','localStorage','fetch','setInterval','esc','translateMessage', source + `
    return (locale, role, report) => {
      lang=locale; me={workspaces:[{id:'t',name:'Test',role}]}; t='t'; aid='a'; assistants=[{id:'a',name:'Test'}];
      lintReport=report; render(); return root.innerHTML;
    };`);
  const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const render = await run({querySelector:()=>root,documentElement:{}},{getItem:()=>null},async()=>{throw Error('not logged in')},()=>{},escape,x=>x);
  const report={checkedPages:1,issueCount:1,pages:[{id:'x',title:'<img src=x onerror=alert(1)>',issues:[{code:'paragraph_without_citation',line:2}]}]};
  const zh=render('zh-CN','owner',report);
  assert(zh.includes('检查知识页面')); assert(zh.includes('此段可能缺少引用'));
  assert(!zh.includes('<img')); assert(zh.includes('&lt;img'));
  const ja=render('ja','editor',report);assert(ja.includes('ナレッジを点検'));assert(ja.includes('この段落には引用がない可能性'));
  assert(!render('zh-CN','member',null).includes('data-action="lint"'));
  assert(render('zh-CN','owner',{checkedPages:0,issueCount:0,pages:[]}).includes('仍需人工核实事实'));
});
