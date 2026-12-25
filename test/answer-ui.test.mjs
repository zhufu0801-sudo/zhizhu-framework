import test from 'node:test';import assert from 'node:assert/strict';import {answerHtml} from '../public/ui/answer.js';
import {operationsExtra} from '../public/operations-extra.js';
test('运营页面同时显示诊断、预算与备份，动态诊断值转义',()=>{
 const html=operationsExtra({settings:{},usage:{},alerts:[]},{configured:false},(zh)=>zh,{version:'<script>',deployment:'local',model:{},imports:[],wiki:[]});
 assert(html.includes('运行诊断'));assert(html.includes('Token 与估算金额预算'));assert(html.includes('自动备份状态'));assert(!html.includes('<script>'));assert(html.includes('&lt;script&gt;'));
});
test('回答仅渲染有限Markdown，引用限定现有来源，HTML和属性均转义',()=>{
 const output=answerHtml('## 标准\n- **住宿** `500` [1] [2]\n| 项目 | 金额 |\n| --- | --- |\n| 住宿 | 500 |\n<img src=x onerror=alert(1)>',[{name:'制度'}],'test"bad');
 assert(output.includes('<strong>住宿</strong>'));assert(output.includes('<table>'));assert(output.includes('data-source-target="test&quot;bad-1"'));assert(!output.includes('bad-2'));assert(!output.includes('<img'));assert(output.includes('&lt;img'));assert(!answerHtml('[click](javascript:alert(1))').includes('<a'));
});
