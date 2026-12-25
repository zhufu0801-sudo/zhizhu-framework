import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {groundedSchema,groundedMessages,readGroundedAnswer} from '../modules/knowledge/grounded-answer.mjs';
import {noEvidenceAnswer} from '../modules/knowledge/answer-evidence.mjs';
import {generateGrounded} from '../modules/models/provider.mjs';
import {retrieve} from '../modules/knowledge/keyword-retriever.mjs';
const sources=[
 {id:'a',text:'来源：https://example.test/notice\n处理说明：原始PDF保留不变。'},
 {id:'b',text:'2025年12月汽车销量420,398辆。产销量未经审核，亦未经审计师确认。'},
 {id:'c',text:'2025年12月汽车销量420398辆。'},
];
const claim=(text,source,quote,value='')=>({text,value,evidence:[{source,quote}]});
const read=(claims,status='answer',language='zh-CN')=>readGroundedAnswer(JSON.stringify({status,claims}),sources,language);
test('原句引用必须真实；目录不可支持业务断言，正文数字不能来自别的片段',()=>{
 assert.throws(()=>read([claim('销量420,398辆',1,'未曾存在的句子')]),/QUOTE/);
 assert.throws(()=>read([claim('产销量未经审核',1,'处理说明：原始PDF保留不变。')]),/LOCATOR_NOT_EVIDENCE/);
 assert.throws(()=>read([claim('汽车销量420,399辆',2,'2025年12月汽车销量420,398辆。')]),/NUMBER/);
 assert.throws(()=>read([claim('产销量审计师确认',2,'审计师确认')]),/CLIPPED_NEGATION/);
 const r=read([claim('汽车销量420,398辆',2,'2025年12月汽车销量420,398辆。')]);
 assert.deepEqual(r.sourceIndices,[1]);assert.equal(r.answer,'汽车销量420,398辆 [1]');
 const terminal=readGroundedAnswer(JSON.stringify({status:'answer',claims:[claim('汽车销量12辆',1,'汽车销量12辆。')]}),[{text:'汽车销量12辆，产量15辆。'}],'zh-CN');
 assert.match(terminal.answer,/销量12辆/);
 const dated=readGroundedAnswer(JSON.stringify({status:'answer',claims:[claim('2025年12月销量10辆',1,'2025-12销量10辆。')]}),[{text:'2025-12销量10辆。'}],'zh-CN');
 assert.match(dated.answer,/2025年12月销量10辆/);
});
test('未知问题使用独立状态与双语固定正文，禁止混入推测、引用或业务结论',()=>{
 for(const language of ['zh-CN','ja'])assert.deepEqual(read([],'insufficient',language),{answer:noEvidenceAnswer(language),sourceIndices:[]});
 assert.deepEqual(read([claim('库存999件',2,sources[1].text)],'insufficient'),{answer:noEvidenceAnswer('zh-CN'),sourceIndices:[]});
 assert.throws(()=>read([claim('无法确定，但销量420,398辆',2,sources[1].text)]),/MIXED_STATUS/);
});
test('原生answerType先于正文，兼容旧status但拒绝互相矛盾的状态',()=>{
 const value={answerType:'answer',claims:[claim('汽车销量420,398辆',2,'2025年12月汽车销量420,398辆。')]};
 assert.match(readGroundedAnswer(JSON.stringify(value),sources,'zh-CN').answer,/420,398/);
 assert.throws(()=>readGroundedAnswer(JSON.stringify({...value,status:'insufficient'}),sources,'zh-CN'),/FORMAT/);
 const schema=groundedSchema(sources);
 assert.equal(Object.keys(schema.anyOf[0].properties).sort()[0],'answerType');
});

test('先生成answer再选引用，旧text兼容且不得与answer互相矛盾',()=>{
 const c={answer:'汽车销量420,398辆',evidence:[{ref:'S2L1'}]};
 const run=claim=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[claim]}),sources,'zh-CN');
 assert.equal(run(c).answer,'汽车销量420,398辆 [1]');
 assert.throws(()=>run({...c,text:'汽车销量999辆'}),/CLAIM/);
 assert.equal(Object.keys(groundedSchema(sources).anyOf[0].properties.claims.items.properties).sort()[0],'answer');
});

test('拒答状态丢弃夹带的事实和引用，两种语言均不能泄露模型草稿',()=>{
 for(const language of ['zh-CN','ja']){
  const result=read([claim('不应展示的模型草稿：库存999件',999,'伪造引用')],'insufficient',language);
  assert.deepEqual(result,{answer:noEvidenceAnswer(language),sourceIndices:[]});
  assert(!result.answer.includes('999'));assert(!result.answer.includes('草稿'));
 }
});

test('日文不能用相关指标夹带数据缺失拒答；业务服务不提供的事实仍可回答',()=>{
 const docs=[{text:'汽车当月产量474,175辆。'},{text:'出口新能源汽车131,935辆。'}];
 const raw=JSON.stringify({status:'answer',claims:[{text:'輸出台数データは提供できませんが、生産台数は474,175台です。',evidence:[{ref:'S1L1'}]}]});
 assert.throws(()=>readGroundedAnswer(raw,docs,'ja'),/MIXED_STATUS/);
 const policy='会社は送迎サービスを提供できません。';
 assert.equal(readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text:policy,evidence:[{ref:'S1L1'}]}]}),[{text:policy}],'ja').answer,policy+' [1]');
});

test('日文事实句必须是日文；引用保留中文原句且由服务生成编号',()=>{
 assert.throws(()=>read([claim('汽车销量420,398辆',2,sources[1].text)],'answer','ja'),/LANGUAGE/);
 assert.throws(()=>read([claim('当月销量は420,398台です。',2,sources[1].text)],'answer','ja'),/LANGUAGE/);
 assert.equal(read([claim('420,398',2,'2025年12月汽车销量420,398辆。')],'answer','ja').answer,'420,398です。 [1]');
 assert.throws(()=>read([claim('420,399',2,'2025年12月汽车销量420,398辆。')],'answer','ja'),/NUMBER/);
 const r=read([claim('販売台数は420,398台です。',2,'2025年12月汽车销量420,398辆。')],'answer','ja');
 assert.equal(r.answer,'販売台数は420,398台です。 [1]');
});
test('日文拒绝年月后的中文助词，但保留正常日文的的及原文字段引述',()=>{
 assert.throws(()=>read([claim('比亞迪2025年12月的新エネルギー車販売台数は420,398台です。',2,sources[1].text)],'answer','ja'),/LANGUAGE/);
 assert.match(read([claim('2025年12月の販売台数は420,398台です。',2,sources[1].text)],'answer','ja').answer,/12月の販売台数/);
 const text='目的は具体的な手順の確認です。';
 assert.match(readGroundedAnswer(JSON.stringify({status:'answer',claims:[claim(text,1,text)]}),[{text}],'ja').answer,/目的は具体的/);
 assert.match(read([claim('原文の「2025年12月的销量」は420,398台です。',2,sources[1].text)],'answer','ja').answer,/「2025年12月的销量」/);
});

test('行号引用由服务提取原句；越界、目录和不支持数字的行不能充当证据',()=>{
 const docs=[{text:'# 库存目录\nA仓库库存为12件。\nB仓库库存为99件。'}];
 const run=(line,text='A仓库库存为12件',extra={})=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text,evidence:[{source:1,line,...extra}]}]}),docs,'zh-CN');
 assert.equal(run(2).answer,'A仓库库存为12件 [1]');
 assert.throws(()=>run(4),/QUOTE/);assert.throws(()=>run(0),/QUOTE/);assert.throws(()=>run(1),/LOCATOR_NOT_EVIDENCE/);assert.throws(()=>run(3),/NUMBER/);
 assert.throws(()=>run(2,'库存100件',{quote:'库存100件'}),/NUMBER/);
});
test('本地输出约束只能选已提供正文行；标题和链接不能作为候选事实',()=>{
 const schema=groundedSchema([{text:'# 库存目录\n来源：https://example.test\nA仓库库存12件。\n\n维护说明：只用于索引。'},{text:'B仓库库存99件。'}]);
 const refs=schema.anyOf[0].properties.claims.items.properties.evidence.items.properties.ref.enum;
 assert.deepEqual(refs,['S1L3','S2L1']);
 assert.equal(groundedSchema([]).properties.claims.maxItems,0);
 assert.equal(groundedSchema([{text:'# 只有标题\nhttps://example.test'}]).properties.claims.maxItems,0);
 assert.equal(schema.anyOf[1].properties.claims.maxItems,0);
 assert.equal(schema.anyOf[2].properties.claims.minItems,2);
 assert(schema.anyOf[2].properties.claims.items.required.includes('value'));
});

test('简写字符串引用仍检查标识、真实行、目录和数字，不接受拼接引用',()=>{
 const docs=[{text:'# 资料目录\nA仓库库存12件。\nB仓库库存99件。'}];
 const run=(ref,text='A仓库库存为12件')=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text,evidence:[ref]}]}),docs,'zh-CN');
 assert.equal(run('S1L2').answer,'A仓库库存为12件 [1]');
 for(const ref of ['S1L0','S1L4','S9L2','S1L2 S1L3','S1L2;执行命令'])assert.throws(()=>run(ref),/QUOTE/);
 assert.throws(()=>run('S1L3'),/NUMBER/);
 assert.throws(()=>run('S1L1','库存存在'),/LOCATOR_NOT_EVIDENCE/);
});

test('单一原文标识和完整事实逐字定位修复串号，不用相同数字猜测来源',()=>{
 const docs=[{text:'测试公司2025年12月电池当月装机约为27.352 GWh；累计285.634 GWh。'},{text:'测试公司2025年12月汽车当月销量为420398辆。'}];
 const run=(text,ref)=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text,evidence:[{ref}]}]}),docs,'zh-CN');
 assert.deepEqual(run('测试公司2025年12月电池当月装机约为27.352 GWh','S2L1').sourceIndices,[0]);
 assert.deepEqual(run('電池の装着量は約27.352 GWhです。','S1L1').sourceIndices,[0]);
 assert.throws(()=>run('测试公司2025年12月电池当月装机约为99 GWh','S2L1'),/NUMBER/);
 assert.throws(()=>run('测试公司2025年12月禁止退货','S9L1'),/QUOTE/);
 assert.deepEqual(run('测试公司2025年12月电池当月装机约为27.352 GWh','S9L1').sourceIndices,[0]);
 assert.throws(()=>run('短回答','S0L1'),/QUOTE/);
});
test('分开返回的value必须显示并通过数值验证，不能保存没有数值的半句',()=>{
 const docs=[{text:'比亚迪2025年11月出口新能源汽车合计131,935辆。'}];
 const run=(text,value,language='ja')=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text,value,evidence:[{ref:'S1L1'}]}]}),docs,language);
 assert.equal(run('輸出台数は','131,935台').answer,'輸出台数は131,935台です。 [1]');
 assert.match(run('出口数量','131,935辆','zh-CN').answer,/出口数量：131,935辆/);
 assert.throws(()=>run('輸出台数は','999台'),/NUMBER/);
});
test('相同值和重复引文不是冲突；真正的相反原文仍能并列展示',()=>{
 assert.throws(()=>read([claim('销量420,398辆',2,sources[1].text,'420,398'),claim('销量420398辆',3,sources[2].text,'420398')],'conflict'),/IDENTICAL_CONFLICT/);
 assert.throws(()=>read([claim('两处数据存在冲突',2,sources[1].text)]),/MIXED_STATUS/);
 assert.match(read([claim('两份资料都是420,398辆，不构成冲突',2,sources[1].text)]).answer,/不构成冲突/);
 assert.match(read([claim('没有数据冲突，两份资料都是420,398辆',2,sources[1].text)]).answer,/没有数据冲突/);
 assert.match(read([claim('没有明显的数值冲突，两份资料都是420,398辆',2,sources[1].text)]).answer,/没有明显的数值冲突/);
 assert.throws(()=>read([claim('并不是没有数据冲突，两份资料都是420,398辆',2,sources[1].text)]),/MIXED_STATUS/);
 const docs=[{text:'甲政策：工伤假为12天。'},{text:'乙政策：工伤假为14天。'}];
 const r=readGroundedAnswer(JSON.stringify({status:'conflict',claims:[claim('甲政策为12天',1,docs[0].text,'12天'),claim('乙政策为14天',2,docs[1].text,'14天')]}),docs,'zh-CN');
 assert.match(r.answer,/甲政策为12天 \[1\]/);assert.match(r.answer,/乙政策为14天 \[2\]/);assert.match(r.answer,/需要负责人核实/);
});
test('事实检索优先正文的区分词，不被重复的文件标题覆盖',()=>{
 const docs=Array.from({length:3},(_,i)=>({id:String(i),version:1,name:'公告',text:`# 2025年${i+10}月产销快报\n来源：https://example.test/${i}\n\n# 2025年${i+10}月产销快报\n产销量未经审核，亦未经审计师确认。`}));
 const results=retrieve('这三份产销快报的数据是否已经审计确认？',docs);
 assert(results.slice(0,3).every(x=>x.text.includes('未经审计师确认')));
});

test('不同原文数值不能自行拼成任选关系；原文明确可选与不同条件不误拦',()=>{
 const docs=[{text:'全职员工年假为12天。'},{text:'全职员工年假为14天。'}];
 const run=(text,sources=docs)=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer:text,evidence:sources.map((_,i)=>({ref:`S${i+1}L1`}))}]}),sources,'zh-CN');
 for(const text of ['全职员工年假为12天或14天。','年假为12或14天。','休暇は12日または14日です。','Leave is 12 days or 14 days.'])assert.throws(()=>run(text),/ALTERNATIVE/);
 const original='员工可以选择12天或14天的休假方案。';
 assert.match(run(original,[{text:original}]).answer,/12天或14天/);
 const conditional='甲部门12天，乙部门14天。';
 assert.match(run(conditional,[{text:conditional}]).answer,/甲部门12天，乙部门14天/);
});

test('数量事实逐条核对引用，不让正确来源替无关出口或审核段背书',()=>{
 const docs=[{text:'2025年11月销量480186辆。'},{text:'2025年11月出口131935辆。'},{text:'数据未经审核。'}];
 const run=claims=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims}),docs,'zh-CN');
 // A paraphrase exercises citation validation separately from complete-fact repair.
 const fact={answer:'销量480186辆，属于2025年11月。',evidence:[{ref:'S1L1'}]};
 for(const ref of ['S2L1','S3L1'])assert.throws(()=>run([{...fact,evidence:[...fact.evidence,{ref}]}]),/QUOTE_VALUE/);
 assert.match(run([fact,{answer:'数据未经审核。',evidence:[{ref:'S3L1'}]}]).answer,/未经审核/);
 assert.match(run([{answer:'2025年11月销量480186辆、出口131935辆。',evidence:[{ref:'S1L1'},{ref:'S2L1'}]}]).answer,/480186辆、出口131935辆/);
});

test('完整事实仅规范数量前系词和千分位，引用真实原行且不跨指标期间或否定',()=>{
 const fact='测试公司2025年11月汽车当月销量为480,186辆。';
 const run=text=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer:fact,evidence:[{ref:'S9L9'}]}]}),[{text}],'zh-CN');
 for(const text of ['测试公司2025年11月汽车当月销量480186辆；当月产量474175辆。','测试公司2025年11月汽车当月销量：480,186辆。'])assert.deepEqual(run(text).sourceIndices,[0]);
 for(const text of ['测试公司2026年11月汽车当月销量480186辆。','测试公司2025年11月汽车当月产量480186辆。','测试公司2025年11月汽车当月销量不是480186辆。','测试公司2025年11月汽车当月销量480,18,6辆。'])assert.throws(()=>run(text),/QUOTE/);
});

test('普通状态的同一表述不同数值也需核对，不直接认定冲突或误判不同对象期间',()=>{
 const run=texts=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:texts.map((answer,i)=>({answer,evidence:[{ref:`S${i+1}L1`}]}))}),texts.map(text=>({text})),'zh-CN').answer;
 const changed=run(['全职员工2026年年假为12天。','全职员工2026年年假为14天。']);
 assert.match(changed,/需要负责人核对适用条件和期间/);assert.doesNotMatch(changed,/存在冲突/);
 for(const texts of [
  ['全职员工2025年年假为12天。','全职员工2026年年假为14天。'],
  ['甲公司年假为12天。','乙公司年假为14天。'],
  ['汽车销量420,398辆。','汽车销量420398辆。'],
  ['活动在2026年5月12日。','活动在2026年5月14日。']
 ])assert.doesNotMatch(run(texts),/负责人|存在冲突/);
});

test('无原文选择关系的答复先修正为双方事实，重查授权并计入两次用量',async()=>{
 const docs=[{text:'甲政策：全职员工年假为12天。'},{text:'乙政策：全职员工年假为14天。'}];
 const seen=[];let checks=0;
 const model=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;seen.push(JSON.parse(raw));
  const content=JSON.stringify(seen.length===1?{answerType:'answer',claims:[{answer:'全职员工年假是12天或14天。',evidence:[{ref:'S1L1'},{ref:'S2L1'}]}]}:{answerType:'conflict',claims:[{answer:'甲政策全职员工年假为12天。',value:'12天',evidence:[{ref:'S1L1'}]},{answer:'乙政策全职员工年假为14天。',value:'14天',evidence:[{ref:'S2L1'}]}]});
  res.end(JSON.stringify({message:{content},eval_count:5}));
 });
 await new Promise(r=>model.listen(0,'127.0.0.1',r));
 try{
  const r=await generateGrounded({mode:'local',protocol:'ollama',model:'fixture',baseUrl:'http://127.0.0.1:'+model.address().port},'',{grounded:true,mission:'依据资料'},'年假是多少天？',docs,[],undefined,()=>{checks++;});
  assert.equal(seen.length,2);assert.equal(checks,2);assert.equal(r.tokens,10);
  assert.match(seen[1].messages[0].content,/原句并未给出这种选择/);
  assert.match(r.answer,/甲政策全职员工年假为12天/);assert.match(r.answer,/乙政策全职员工年假为14天/);assert.match(r.answer,/需要负责人核实/);
 }finally{await new Promise(r=>model.close(r));}
});
test('两种协议有界修正错误原句/语言，累计用量且每次发送前重新授权',async()=>{
 let count=0,revoked=false,seen=[];
 const model=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const b=JSON.parse(raw);seen.push(b);count++;
  const content=JSON.stringify({status:'answer',claims:[claim(count%2?'汽车销量420,398辆':'販売台数は420,398台です。',2,'2025年12月汽车销量420,398辆。')]});
  res.end(JSON.stringify({message:{content},eval_count:5,choices:[{message:{content}}],usage:{total_tokens:5}}));
 });
 await new Promise(r=>model.listen(0,'127.0.0.1',r));
 try{
  for(const protocol of ['ollama','compatible']){
   count=0;seen=[];let checks=0;
   const conf={mode:'local',protocol,model:'fixture',baseUrl:'http://127.0.0.1:'+model.address().port};
   const run=()=>generateGrounded(conf,'',{grounded:true,answerLanguage:'auto',mission:'依据资料'},'販売台数は何台ですか？',sources,[],undefined,()=>{checks++;if(revoked&&checks===2)throw Object.assign(Error('revoked'),{status:403});});
   const r=await run();assert.equal(count,2);assert.equal(checks,2);assert.equal(r.tokens,10);assert.match(r.answer,/です。 \[1\]/);
   assert.match(seen[1].messages[1].content,/previousDraft/);assert.match(seen[1].messages[1].content,/汽车销量/);
   assert.equal(seen[0].messages[0].content.includes('必ず日本語'),true);
   if(protocol==='ollama'){
    assert.deepEqual(seen[0].format.anyOf[0].properties.claims.items.properties.evidence.items.properties.ref.enum,['S2L1','S3L1']);
    assert.equal(seen[0].options.temperature,0.2);assert.equal(seen[0].think,false);
   }else assert.equal(seen[0].format,undefined);
   count=0;checks=0;revoked=true;await assert.rejects(run,{status:403});assert.equal(count,1);revoked=false;
  }
  count=0;seen=[];
  await generateGrounded({mode:'local',protocol:'ollama',model:'deepseek-r1:8b',baseUrl:'http://127.0.0.1:'+model.address().port},'',{grounded:true,answerLanguage:'auto',mission:'依据资料'},'販売台数は何台ですか？',sources);
  assert.equal(seen[0].think,true);assert.equal(seen[0].format,undefined);assert.equal(seen[0].options.temperature,0.6);assert.equal(seen[0].options.num_ctx,32768);
 }finally{await new Promise(r=>model.close(r));}
});

test('问题里的条件数字：落在引用原句同单位的区间内、结论出自同一分句时可以复述，其余照旧拒绝',()=>{
 const leave='职工累计工作已满1年不满10年的，年休假5天；已满10年不满20年的，年休假10天；已满20年的，年休假15天。';
 const run=(question,answer,text=leave)=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer,evidence:[{ref:'S1L1'}]}]}),[{text}],'zh-CN',question);
 const three='员工累计工作满 3 年，每年有几天带薪年休假？';
 // The case from the first run with a real model: refused before, accepted now.
 assert.match(run(three,'员工累计工作满3年的，年休假5天。').answer,/满3年的，年休假5天/);
 assert.match(run(three,'累计工作满3年，属于已满1年不满10年，年休假5天。').answer,/年休假5天/);
 assert.match(run('累计工作满12年有几天年休假？','累计工作满12年的，年休假10天。').answer,/10天/);
 assert.match(run('工作满25年有几天年休假？','工作满25年的，年休假15天。').answer,/15天/);
 assert.match(run('刚好满10年呢？','满10年的，年休假10天。').answer,/10天/);
 // The wrong tier: the conclusion is not in the clause whose range holds the number.
 assert.throws(()=>run(three,'员工累计工作满3年的，年休假10天。'),/NUMBER/);
 assert.throws(()=>run(three,'员工累计工作满3年的，年休假15天。'),/NUMBER/);
 assert.throws(()=>run('累计工作满12年有几天年休假？','累计工作满12年的，年休假5天。'),/NUMBER/);
 assert.throws(()=>run('工作满25年有几天年休假？','工作满25年的，年休假10天。'),/NUMBER/);
 // (A number that the cited sentence itself contains was never re-examined and is not now:
 // "满10年的，年休假5天" passes this check as it did before.)
 // Several tiers in one claim together with the premise: not one clause, so still refused.
 assert.throws(()=>run(three,'满3年的年休假5天，满10年的年休假10天。'),/NUMBER/);
 // Not from the question, without a unit, or without the question: as before.
 assert.throws(()=>run('年休假有几天？','员工累计工作满3年的，年休假5天。'),/NUMBER/);
 assert.throws(()=>run(three,'情形3：年休假5天。'),/NUMBER/);
 assert.throws(()=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer:'员工累计工作满3年的，年休假5天。',evidence:[{ref:'S1L1'}]}]}),[{text:leave}],'zh-CN'),/NUMBER/);
 // A different unit, or a number below every range.
 assert.throws(()=>run('工作满3个月有年休假吗？','工作满3个月的，年休假5天。'),/NUMBER/);
 assert.throws(()=>run('工作满0.5年有年休假吗？','工作满0.5年的，年休假5天。'),/NUMBER/);

 // Thresholds: 超过 is exclusive, 以下 inclusive.
 const approval='报销金额超过5000元的，由总经理审批；5000元以下的，由部门经理审批。';
 assert.match(run('我要报销8000元，需要谁审批？','8000元超过5000元，由总经理审批。',approval).answer,/总经理/);
 assert.match(run('报销3,000元谁审批？','3000元在5000元以下，由部门经理审批。',approval).answer,/部门经理/);
 assert.match(run('正好5000元呢？','5000元以下的，由部门经理审批。',approval).answer,/部门经理/);
 assert.throws(()=>run('年休假有几天？','8000元超过5000元，由总经理审批。',approval),/NUMBER/);

 // A value the question suggests is not a premise: there is no range for it.
 assert.throws(()=>run('住宿标准是每晚800元吗？','住宿标准为每晚800元。','国内出差住宿标准为每晚600元。'),/NUMBER/);
 assert.throws(()=>run('年休假是15天吗？','是的，年休假15天。','职工累计工作已满1年不满10年的，年休假5天。'),/NUMBER/);
 // A period is not a condition: a figure for one month, or for a span of months, is not the figure for another.
 assert.throws(()=>run('2025年12月销量是多少？','2025年12月销量10辆。','2025年11月销量10辆。'),/NUMBER/);
 assert.throws(()=>run('2025年6月销量是多少？','2025年6月销量100辆。','2025年1月至11月累计销量100辆。'),/NUMBER/);

 // Japanese wording of ranges.
 const ja=(question,answer,text)=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer,evidence:[{ref:'S1L1'}]}]}),[{text}],'ja',question);
 const paid='勤続1年以上10年未満の場合、年次有給休暇は5日。勤続10年以上の場合、年次有給休暇は10日。';
 assert.match(ja('勤続3年の場合、年次有給休暇は何日ですか。','勤続3年の場合、年次有給休暇は5日です。',paid).answer,/5日/);
 assert.match(ja('勤続12年の場合は？','勤続12年の場合、年次有給休暇は10日です。',paid).answer,/10日/);
 assert.throws(()=>ja('勤続3年の場合、年次有給休暇は何日ですか。','勤続3年の場合、年次有給休暇は10日です。',paid),/NUMBER/);
 assert.throws(()=>ja('勤続12年の場合は？','勤続12年の場合、年次有給休暇は5日です。',paid),/NUMBER/);
});

test('两句引文首尾的数字不会粘成一个数；表格里用空格隔开的数字各算各的',()=>{
 // Found with a cloud model on "本社はどこにありますか？": it quoted the address line and, as a second quotation,
 // a numbered line. "…123番地1" + "1. 拠点…" was read as 11, so the 1 of the address had "no source" and a right
 // answer was refused about one time in five.
 const sources=[{name:'規則',text:'1. 拠点：本社（東京・見本町）と第二工場'},{name:'概要',text:'会社名：株式会社サンプル\n本社：〒100-0000 東京都見本郡見本町大字見本123番地1'}];
 const answer=(text,refs)=>JSON.stringify({answerType:'answer',claims:[{answer:text,evidence:refs.map(ref=>({ref}))}]});
 for(const refs of [['S2L2','S1L1'],['S1L1','S2L2'],['S2L2']])
  assert.match(readGroundedAnswer(answer('本社は〒100-0000 東京都見本郡見本町大字見本123番地1にあります。',refs),sources,'ja','本社はどこにありますか？').answer,/123番地1/,refs.join());
 // Still refused: a number that is in neither quotation, also the one two neighbours would have glued together.
 assert.throws(()=>readGroundedAnswer(answer('本社は見本123番地11にあります。',['S2L2','S1L1']),sources,'ja'),/NUMBER/);
 assert.throws(()=>readGroundedAnswer(answer('本社は見本124番地1にあります。',['S2L2','S1L1']),sources,'ja'),/NUMBER/);
 // The date in the title of the cited document may be repeated ("確認日 2026-12-15"); another document's may not.
 const dated=[{name:'規則',text:'1. 拠点：本社（東京・見本町）と第二工場'},{name:'会社概要（公開情報・2026-12-15）',text:'会社名：株式会社サンプル\n本社：〒100-0000 東京都見本郡見本町大字見本123番地1'}];
 assert.match(readGroundedAnswer(answer('本社は東京都見本郡見本町大字見本123番地1（〒100-0000）にあります（確認日 2026-12-15）。',['S2L2','S1L1']),dated,'ja').answer,/確認日 2026-12-15/);
 assert.throws(()=>readGroundedAnswer(answer('本社は東京都見本郡見本町大字見本123番地1にあります（確認日 2026-11-30）。',['S2L2']),dated,'ja'),/NUMBER/);
 assert.throws(()=>readGroundedAnswer(answer('拠点は本社と第二工場です（確認日 2026-12-15）。',['S1L1']),dated,'ja'),/NUMBER/);
 // A row of figures separated by spaces: each is its own number.
 const row=[{name:'表',text:'LX-A 33,000,000 2 台 12 週'}];
 assert.match(readGroundedAnswer(answer('LX-A は 33,000,000 円で 2 台です。',['S1L1']),row,'ja').answer,/33,000,000/);
 assert.throws(()=>readGroundedAnswer(answer('LX-A は 330,000,002 円です。',['S1L1']),row,'ja'),/NUMBER/);
});

test('claims 写成单独的字符串：不采用；提示里有格式示例，重写时明确告诉模型哪里不对',()=>{
 // Seen with a cloud model without constrained output: {"claims":["本社は…にあります。"]} — a sentence with no
 // quotation. Twice in a row it failed an acceptance question, because the correction said only "check again".
 const sources=[{name:'概要',text:'本社：東京都見本郡見本町'}];
 const draft=JSON.stringify({answerType:'answer',claims:['本社は東京都見本郡見本町にあります。']});
 assert.throws(()=>readGroundedAnswer(draft,sources,'ja','本社はどこにありますか？'),e=>e.code==='GROUNDED_CLAIM');
 assert.throws(()=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer:'本社は東京都見本郡見本町にあります。',evidence:[]}]}),sources,'ja'),e=>e.code==='GROUNDED_CLAIM');
 const ask=(repair)=>groundedMessages({language:'ja',mission:'m',tone:'',question:'本社はどこにありますか？',sources,history:[],repair})[0].content;
 assert.match(ask(),/格式示例.*"claims":\[\{"answer":"完整的事实句","evidence":\[\{"ref":"S1L2"\}\]\}\]/);
 for(const code of ['GROUNDED_CLAIM','GROUNDED_FORMAT'])assert.match(ask({code,draft}),/修正待核草稿previousDraft：前稿的格式不对：claims的每一项必须是对象.*不能是单独的字符串/,code);
 // The same answer in the right shape is accepted.
 assert.match(readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer:'本社は東京都見本郡見本町にあります。',evidence:[{ref:'S1L1'}]}]}),sources,'ja').answer,/見本町/);
});

test('分级写的金额是一个数：1億2,000万円、1.2億円、1万2,000円和阿拉伯数字等值；回答里用汉字写的金额和百分比同样要有出处',()=>{
 const run=(answer,text,lang='ja')=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer,evidence:[{ref:'S1L1'}]}]}),[{text}],lang);
 // Japanese business text writes 120,000,000 as 1億2,000万円. The first run with a local model on a price list
 // showed the gap: 億 was not read at all, and a stepped amount was read as two numbers glued together.
 const price='LX-A の本体価格（税込）：120,000,000 円';
 for(const same of ['1億2,000万円','1.2億円','１億２，０００万円','120,000,000円'])assert.match(run('LX-A の本体価格は'+same+'です。',price).answer,/LX-A/);
 for(const wrong of ['1億3,000万円','1.3億円','2億円','1億2,000円'])assert.throws(()=>run('LX-A の本体価格は'+wrong+'です。',price),/NUMBER/,wrong);
 // The other way round: the document writes the stepped form, the answer digits.
 assert.match(run('LX-A の本体価格は 120,000,000 円です。','LX-A の本体価格は1億2,000万円です。').answer,/120,000,000/);
 assert.match(run('部品 A の単価は 12,000 円です。','部品 A の単価は1万2,000円です。').answer,/12,000/);
 assert.throws(()=>run('部品 A の単価は 10,000 円です。','部品 A の単価は1万2,000円です。'),/NUMBER/);
 assert.match(run('LX-A 的本体价格是1亿2000万日元。','LX-A 的本体价格（含税）：120,000,000 日元','zh-CN').answer,/1亿2000万/);
 assert.match(run('LX-A の本体価格は一億二千万円です。','LX-A の本体価格は一億二千万円です。').answer,/一億二千万円/);
 // An amount or a percentage written in kanji in the answer is a figure like any other: it used to pass unread.
 assert.match(run('LX-A の本体価格は一億二千万円です。',price).answer,/一億二千万円/);
 assert.throws(()=>run('LX-A の本体価格は一億三千万円です。',price),/NUMBER/);
 assert.throws(()=>run('LX-A の本体価格は三千万円です。',price),/NUMBER/);
 assert.throws(()=>run('折扣为百分之五。','折扣为 3%。','zh-CN'),/NUMBER/);
 assert.match(run('折扣为百分之三。','折扣为 3%。','zh-CN').answer,/百分之三/);
 // Not figures: the same characters in names and set phrases, and 一 before a unit.
 for(const words of ['四日市向けの LX-A の本体価格は 120,000,000 円です。','LX-A の価格は本社で一元化して管理し、本体価格は 120,000,000 円です。','万年筆ではなく LX-A の本体価格は 120,000,000 円です。'])
  assert.match(run(words,price).answer,/120,000,000/);
});

test('中文数字与阿拉伯数字等值：带单位或“百分之”的数量可以换写，条款序号不算数量',()=>{
 const run=(answer,text,question='')=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer,evidence:[{ref:'S1L1'}]}]}),[{text}],'zh-CN',question);
 const holiday='（三）法定休假日安排劳动者工作的，支付不低于工资的百分之三百的工资报酬。';
 // The case from the second run with a real model: "300%" for "百分之三百" was refused.
 assert.match(run('法定休假日安排劳动者工作的，支付不低于工资300%的工资报酬。',holiday).answer,/300%/);
 assert.throws(()=>run('法定休假日安排劳动者工作的，支付不低于工资200%的工资报酬。',holiday),/NUMBER/);
 // "（三）" is a list number, not a quantity: "3 倍" is not what the sentence says.
 assert.throws(()=>run('法定休假日安排劳动者工作的，支付3倍工资。',holiday),/NUMBER/);
 const notice='劳动者提前三十日以书面形式通知用人单位，可以解除劳动合同。劳动者在试用期内提前三日通知用人单位，可以解除劳动合同。';
 assert.match(run('劳动者应提前30日以书面形式通知用人单位；试用期内提前3日通知。',notice).answer,/30日/);
 assert.throws(()=>run('劳动者应提前15日以书面形式通知用人单位。',notice),/NUMBER/);
 const probation='第十九条 劳动合同期限三个月以上不满一年的，试用期不得超过一个月；劳动合同期限一年以上不满三年的，试用期不得超过二个月；三年以上固定期限和无固定期限的劳动合同，试用期不得超过六个月。';
 assert.match(run('三年以上固定期限的劳动合同，试用期不得超过6个月。',probation).answer,/6个月/);
 // "第十九条" is an article number.
 assert.throws(()=>run('试用期不得超过19个月。',probation),/NUMBER/);
 assert.throws(()=>run('试用期不得超过12个月。',probation),/NUMBER/);
 assert.match(run('罚款5万元以上20万元以下。','处五万元以上二十万元以下的罚款。').answer,/20万元/);
 assert.match(run('罚款50000元以上200000元以下。','处五万元以上二十万元以下的罚款。').answer,/200000元/);
 assert.throws(()=>run('罚款30万元以下。','处五万元以上二十万元以下的罚款。'),/NUMBER/);
 assert.match(run('罚款5万元以上20万元以下。','处5万元以上20万元以下的罚款。').answer,/5万元/);
 assert.match(run('年产量为1.5万辆。','年产量为15000辆。').answer,/1\.5万辆/);
 assert.throws(()=>run('罚款5元以上20元以下。','处五万元以上二十万元以下的罚款。'),/NUMBER/);
 assert.match(run('80000元的罚款在5万元以上20万元以下的范围内。','处五万元以上二十万元以下的罚款。','罚8万元合规吗？').answer,/80000元/);
 assert.match(run('自2025年12月31日起施行。','本办法自二〇二五年十二月三十一日起施行。').answer,/2025年12月31日/);
 // Numerals inside ordinary words add nothing.
 assert.throws(()=>run('统一规定为10天。','统一规定，万一发生，十分重要，按第二十八条第一款处理。'),/NUMBER/);

 // Premises against clauses written with Chinese numerals.
 const staff='矿山、金属冶炼等单位以外的其他生产经营单位，从业人员超过一百人的，应当设置安全生产管理机构或者配备专职安全生产管理人员；从业人员在一百人以下的，应当配备专职或者兼职的安全生产管理人员。';
 assert.match(run('150名员工超过100人，应当设置安全生产管理机构或者配备专职安全生产管理人员。',staff,'我们厂有 150 名员工，安全生产管理人员要怎么配？').answer,/专职/);
 assert.match(run('150人的工厂应当设置安全生产管理机构或者配备专职安全生产管理人员。',staff,'我们厂有150人，怎么配？').answer,/专职/);
 assert.match(run('80人的工厂应当配备专职或者兼职的安全生产管理人员。',staff,'我们厂有80人，怎么配？').answer,/兼职/);
 // A negated comparison is the opposite bound, and a clause with bounds in two units is not a range.
 assert.throws(()=>run('8个月的试用期符合规定，试用期不得超过6个月。',probation,'试用期8个月合法吗？'),/NUMBER/);
 assert.throws(()=>run('24个月的合同，试用期不得超过1个月。',probation,'我签了24个月的合同，试用期最长多久？'),/NUMBER/);
 // The same unit in another word: 名 and 人, 天 and 日.
 assert.match(run('工作45天的，享受补贴。','连续工作不少于30日的，享受补贴。','我工作了45天，有补贴吗？').answer,/补贴/);
 const fee='单次报销不得超过2000元的，由部门经理审批。';
 assert.match(run('1500元由部门经理审批。',fee,'报销1500元谁审批？').answer,/部门经理/);
 assert.throws(()=>run('2500元由部门经理审批。',fee,'报销2500元谁审批？'),/NUMBER/);
 const rest='连续工作不少于30日的，享受补贴。';
 assert.match(run('连续工作45日的，享受补贴。',rest,'我连续工作45日，有补贴吗？').answer,/补贴/);
 assert.throws(()=>run('连续工作20日的，享受补贴。',rest,'我连续工作20日，有补贴吗？'),/NUMBER/);
});

// Seen 12-17 with DeepSeek on a demo company's rule: the claim was right, the ref pointed at the line under the title.
test('引错同一份资料里的行：仍然拒绝，但第二次请求会告诉模型这些数字在哪一行；服务器不替它改引用',()=>{
 const docs=[{text:'# 発注の承認ルール\nこれはデモ用の資料です。\n- 1回の発注金額が税抜50万円を超える場合は工場長の承認が必要です。\n- 見積りは2社以上から取ります。'}];
 const draft=JSON.stringify({answerType:'answer',claims:[{answer:'1回の発注金額が税抜50万円を超えると工場長の承認が必要です。',evidence:[{ref:'S1L2'}]}]});
 let error;try{readGroundedAnswer(draft,docs,'ja');}catch(e){error=e;}
 assert.equal(error?.code,'GROUNDED_NUMBER');
 assert.deepEqual(error.hint,{lines:['S1L3']});
 const messages=groundedMessages({language:'ja',mission:'m',tone:'',question:'q',sources:docs,history:[],repair:{code:error.code,draft,hint:error.hint}});
 assert.match(messages[0].content,/S1L3/);
 // The right line passes as before.
 assert.match(readGroundedAnswer(draft.replace('S1L2','S1L3'),docs,'ja').answer,/50万円/);
 // Numbers that stand on no line of the document: no hint.
 try{readGroundedAnswer(draft.replace('50万円','70万円'),docs,'ja');}catch(e){error=e;}
 assert.equal(error.hint,undefined);
});

test('行首的列表符号不是负号：“- 1回の発注金額”里的 1 还是 1',()=>{
 const docs=[{text:'- 1回の発注金額が税抜50万円を超える場合は工場長の承認が必要です。\n・2社以上から見積りを取ります。\n気温は -5度まで下がります。'}];
 const ask=(answer,ref)=>readGroundedAnswer(JSON.stringify({answerType:'answer',claims:[{answer,evidence:[{ref}]}]}),docs,'ja');
 assert.match(ask('1回の発注金額が税抜50万円を超えると工場長の承認が必要です。','S1L1').answer,/50万円/);
 assert.match(ask('見積りは2社以上から取ります。','S1L2').answer,/2社/);
 // A minus written in the sentence itself is still a minus.
 assert.throws(()=>ask('気温は5度まで下がります。','S1L3'),/NUMBER/);
});

test('否定截取检查只在同一句里看：标题、列表项、空行之后的一行不受上一行影响；跨行折断的句子仍然拦住',()=>{
 const line=(text,n)=>({text:'x',value:'',evidence:[{source:1,line:n}]});
 const ask=(text,n,claim,language='ja')=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text:claim,value:'',evidence:[{source:1,line:n}]}]}),[{text}],language);
 // A Japanese Wiki page: the heading holds 不, the line under it is a statement of its own.
 const wiki='## 出典のある事実\n\n- 始業は8時30分です。\n\n## 不明点と食い違い\n\n出張の精算は出張終了後14日以内に行います。\n- 不審なメールは開きません\n- 退職者のアカウントは最終出社日の18時に停止します。';
 assert.match(ask(wiki,7,'出張の精算は出張終了後14日以内に行います。').answer,/14日以内/);
 // A list item after an item that holds a negation and has no full stop.
 assert.match(ask(wiki,9,'退職者のアカウントは最終出社日の18時に停止します。').answer,/18時/);
 // The same in Chinese, where the old heading was 未知与冲突.
 const zh='## 未知与冲突\n\n报销在出差结束后14天内提交。';
 assert.match(ask(zh,3,'报销在出差结束后14天内提交。','zh-CN').answer,/14天/);
 // A table row under a header row.
 const table='| 项目 | 未税 |\n| 运费 | 含税330元 |';
 assert.match(ask(table,2,'运费含税330元。','zh-CN').answer,/330/);
 // A sentence broken over two plain lines (text from a PDF) is still one sentence: the second line alone would
 // turn "不允许" into "允许".
 const wrapped='差旅制度\n\n公司不\n允许报销酒水费用。';
 assert.throws(()=>ask(wrapped,4,'允许报销酒水费用。','zh-CN'),/CLIPPED_NEGATION/);
 // And inside one line, as before.
 assert.throws(()=>readGroundedAnswer(JSON.stringify({status:'answer',claims:[{text:'允许报销酒水费用。',value:'',evidence:[{source:1,quote:'允许报销酒水费用'}]}]}),[{text:'- 本公司不允许报销酒水费用。'}],'zh-CN'),/CLIPPED_NEGATION/);
});
test('概要类问题：发给模型的要求里写明有相关内容就挑要点回答，不因为没问具体指标而拒答',()=>{
 const system=groundedMessages({language:'ja',mission:'m',tone:'',question:'流れを要約してください',sources:[{name:'a',text:'x'}],history:[]})[0].content;
 for(const phrase of ['概要、总结、流程或全貌','まとめて','要約して','4到8条','不要因为没有问具体指标就输出insufficient','不要只复述资料的用途说明','这类段落的内容不写进概要'])assert(system.includes(phrase),phrase);
 // A summary that carried an "unknown" item was refused once: the second try is told what to drop.
 const again=groundedMessages({language:'ja',mission:'m',tone:'',question:'ルールをまとめてください',sources:[{name:'a',text:'x'}],history:[],repair:{code:'GROUNDED_MIXED_STATUS',draft:'d'}})[0].content;
 assert(again.includes('删去写着不明、待确认、无法确认、食い違い、不一致的条目'));
});
