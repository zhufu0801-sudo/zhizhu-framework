import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generate } from '../modules/models/provider.mjs';
import { budgetContext } from '../modules/governance/budget.mjs';

test('自动语言按当前问题明确传入两种模型协议，资料和历史不能决定语言', async () => {
  const received = [];
  const model = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received.push(JSON.parse(raw));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({message:{content:'test [1]'},choices:[{message:{content:'test [1]'},finish_reason:'stop'}]}));
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  try {
    for (const protocol of ['ollama','compatible']) {
      const conf = {mode:'local',protocol,baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'};
      for (const [question, expected] of [
        ['AX-100的保修期是多少个月？','请使用简体中文回答'],
        ['AX-100の保証期間は何か月ですか？','必ず日本語'],
        ['What is the warranty period?','相同的语言'],
      ]) {
        await generate(conf,'',{answerLanguage:'auto',mission:'依据资料',grounded:true},question,
          [{name:'日本語の資料',version:1,text:'保証期間は24か月。'}],
          [{question:'以前の質問',answer:'日本語の回答'}]);
        const messages = received.at(-1).messages;
        assert(messages[0].content.includes(expected));
        assert(messages[1].content.includes(question));
        assert(messages[1].content.includes('保証期間は24か月'));
      }
    }
  } finally {
    await new Promise(resolve => model.close(resolve));
  }
});

test('回答和Wiki输出预算覆盖两种协议，截断空正文可诊断且调用前检查预留', async () => {
  let received=[],empty=false;
  const model=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const b=JSON.parse(raw);received.push(b);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({message:{content:empty?'':'草稿 [1]'},done_reason:empty?'length':'stop',choices:[{message:{content:empty?'':'草稿 [1]'},finish_reason:empty?'length':'stop'}]}));});
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  try {
    for(const protocol of ['ollama','compatible']) {
      const conf={mode:'local',protocol,baseUrl:'http://127.0.0.1:'+model.address().port,model:'fixture'};
      const draft=purpose=>generate(conf,'',{mission:'归纳原文',grounded:true},'整理主题',[],[],undefined,{purpose});
      empty=false;
      await draft('chat'); assert.equal(received.at(-1).options?.num_predict||received.at(-1).max_tokens,4096);
      await draft('wiki'); assert.equal(received.at(-1).options?.num_predict||received.at(-1).max_tokens,4096);
      const before=received.length;
      await assert.rejects(()=>budgetContext.run(6000,()=>draft('wiki')),e=>e.status===413);
      assert.equal(received.length,before);
      empty=true;
      await assert.rejects(()=>draft('wiki'),e=>e.code==='MODEL_OUTPUT_LIMIT'&&e.status===502);
    }
  }finally{await new Promise(r=>model.close(r));}
});
