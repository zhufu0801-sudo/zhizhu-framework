import test from 'node:test';
import assert from 'node:assert/strict';
import { lintWiki } from '../modules/wiki/lint.mjs';
const page = (x = {}) => ({ id: 'a', title: '主题', body: '# 要点\n事实 [1]。', deps: JSON.stringify([{id:'doc'}]), revision: 2, ...x });
test('Wiki lint：引用、段落提示和损坏依赖可诊断，不修改输入', () => {
  const pages = [page(), page({id:'b',title:'空页',body:'',deps:'bad'}),page({id:'c',title:'引用问题',body:'# 事实\n缺少引用的段落。\n\n错误编号 [0] [2]。'})];
  const before = JSON.stringify(pages);
  const r = lintWiki(pages, () => true);
  assert.equal(r.checkedPages,3); assert.deepEqual(r.pages[0].issues,[]);
  assert.deepEqual(r.pages[1].issues.map(x=>x.code),['missing_sources','empty_body']);
  assert.deepEqual(r.pages[2].issues.find(x=>x.code==='invalid_citations').numbers,[0,2]);
  assert.equal(r.pages[2].issues.find(x=>x.code==='paragraph_without_citation').line,2);
  assert.equal(JSON.stringify(pages),before);
  for(const deps of ['null','[null]','[]','{}'])assert(lintWiki([page({deps})],()=>{throw Error('must not validate malformed deps')}).issueCount>0);
});
test('Wiki lint：规范化同名仅提示，失效来源可检查且不泄露正文', () => {
  const r = lintWiki([page({title:'ＡＢＣ　方案',body:'机密正文 [1]'}),page({id:'b',title:'abc 方案'})],()=>false);
  for(const p of r.pages)assert.deepEqual(p.issues.map(x=>x.code),['stale_sources','duplicate_title']);
  assert.deepEqual(r.pages[0].issues[1].related,['b']);
  assert(!JSON.stringify(r).includes('机密正文'));
  assert(lintWiki([page({body:'没有标注引用。'})],()=>true).pages[0].issues.some(x=>x.code==='missing_citations'));
});
