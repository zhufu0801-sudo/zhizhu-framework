import test from 'node:test';import assert from 'node:assert/strict';
import { wizardPackage, wizardForm } from '../public/features/onboarding/wizard.js';
import { parseRequirements } from '../modules/onboarding/requirements.mjs';
import { setLocale } from '../public/i18n.js';
const fields={name:'测试助手',audience:'员工',mission:'依据获准资料回答',templateId:'employee',language:'ja',materials:' 手册\r\n\r\n制度 ',question0:'需要什么？',expected0:'发票|申请单'};
test('填写向导复用需求包校验，空白资料与仅内网策略不被表单扩大',()=>{
 const p=wizardPackage({...fields,modelPolicy:'cloud-allowed',apiKey:'untrusted'}),v=parseRequirements(p);
 assert.deepEqual(p.materials,['手册','制度']);assert.equal(p.tests.length,1);assert.equal(v.config.modelPolicy,'local-only');assert.deepEqual(v.docs,[]);
 assert(!('apiKey' in p));assert.throws(()=>wizardPackage({...fields,expected0:''}));assert.throws(()=>wizardPackage({...fields,question0:'',expected0:''}));
 assert.throws(()=>parseRequirements(wizardPackage({...fields,materials:Array(31).fill('手册').join('\n')})));
 assert.throws(()=>parseRequirements(wizardPackage({...fields,expected0:'|'})));
});
test('填写向导转义返回编辑内容，双语标签与业务文本分开',()=>{
 setLocale('zh-CN');assert(wizardForm({...fields,name:'"><script>alert(1)</script>'}).includes('&lt;script&gt;'));assert(!wizardForm({...fields,name:'<script>'}).includes('<script>'));
 setLocale('ja');const view=wizardForm(fields);assert(view.includes('役割と回答範囲'));assert(view.includes('依据获准资料回答'));setLocale('zh-CN');
});
