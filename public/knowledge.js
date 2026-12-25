import {esc} from './ui/primitives.js';
import {pageName} from './ui/pages.js';
import {translateMessage} from './i18n.js';
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',me,t,aid,assistants=[],draft,documents=[],state,connection,preview,suggestion=null,busy=false;
const root=document.querySelector('#knowledge'),L=(z,j,e)=>lang==='ja'?j:lang==='en'?(e??translateMessage(z,'en')):z;
const option=(v,label,selected)=>'<option value="'+esc(v)+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>';
const base=()=>'/workspaces/'+t+'/assistants/'+aid;
const owner=()=>me?.workspaces.find(w=>w.id===t)?.role==='owner';
const uid=()=>crypto.randomUUID();
const field=(label,name,area=false)=>'<label>'+label+(area?'<textarea class="compact" required name="'+name+'"></textarea>':'<input required maxlength="100" name="'+name+'">')+'</label>';
const select=(label,name,items)=>'<label>'+label+'<select name="'+name+'" required>'+items.map(x=>option(x.id,x.label||x.name)).join('')+'</select></label>';
const submit=label=>'<button class="primary">'+label+'</button>';
function note(s){document.querySelector('#notice').textContent=s;clearTimeout(window.knowledgeNote);window.knowledgeNote=setTimeout(()=>{document.querySelector('#notice').textContent='';},7000);}
async function api(path,method='GET',body){
  const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const d=await r.json();if(!r.ok)throw Error(d.error);return d;
}
function evidenceForm(){return select(L('来源资料','出典資料'),'document',documents)+field(L('支持这条知识的原句','根拠となる原文'),'quote',true);}
function proofs(x){return '<div class="sources">'+x.evidence.map(e=>'<details><summary>'+esc(e.source.name)+' · v'+e.source.version+'</summary><pre>'+esc(e.quote)+'</pre></details>').join('')+'</div>';}
function form(title,id,body){return '<details><summary>'+title+'</summary><form id="'+id+'">'+body+submit(L('保存草稿','下書きを保存'))+'</form></details>';}
function render(){
  document.documentElement.lang=lang;document.title=L('知识与接入','ナレッジ連携','Knowledge & sources');
  root.innerHTML='<header><strong>'+L('知识与接入','ナレッジ連携')+'</strong><nav><a href="/">'+L('工作台','管理画面')+'</a><a href="/wiki">Wiki</a><a href="/portal">'+L('员工问答','従業員チャット')+'</a><select id="locale" aria-label="Language">'+option('zh-CN','简体中文',lang==='zh-CN')+option('ja','日本語',lang==='ja')+option('en','English',lang==='en')+'</select></nav></header>';
  if(!me){root.innerHTML+='<main class="auth"><h1>'+L('先登录企业账号','企業アカウントでログイン')+'</h1><a href="/portal">'+L('前往登录','ログインへ')+'</a></main>';return;}
  const workspaces=me.workspaces.filter(w=>(w.role==='owner'||w.role==='editor'));
  if(!workspaces.length){root.innerHTML+='<main class="content">'+L('需要管理员或编辑者权限。','管理者または編集者の権限が必要です。')+'</main>';return;}
  root.innerHTML+='<div class="layout"><aside><label>'+L('企业空间','ワークスペース')+'<select id="workspace">'+workspaces.map(w=>option(w.id,w.name,w.id===t)).join('')+'</select></label><label>'+L('助手','アシスタント')+'<select id="assistant">'+assistants.map(a=>option(a.id,a.name,a.id===aid)).join('')+'</select></label><button data-action="refresh">'+L('刷新状态','状態を更新')+'</button><p class="muted">'+L('先上传并核对原文，再整理关系、术语与 Wiki。','原文を確認してから、関係・用語・Wiki を整理します。')+'</p></aside><main class="content">'+(draft&&state?content():'<h1>'+L('请先创建助手','先にアシスタントを作成してください')+'</h1>')+'</main></div>';
}
// AI candidates: the model proposes concepts and relations from chosen documents, each with its sentence.
function suggestBlock(){
  let h='<details '+(suggestion?'open':'')+'><summary>'+L('让 AI 从资料里提候选概念和关系','AI に資料から概念と関係の候補を挙げてもらう','Let AI suggest concepts and relations')+'</summary>'
    +'<form id="suggest"><p class="muted">'+L('一次最多 5 份。每条候选都附资料里的原句，原句对不上的会被丢掉。加入后是草稿，仍要逐条审核、验收发布后才用于回答。','一度に最大5件。候補には資料の原文が付き、原文と一致しないものは除外します。追加後は下書きで、1件ずつ確認し、検証・公開するまで回答には使いません。','Up to 5 documents. Each candidate carries its sentence; ones that do not match are dropped. Added candidates are a draft until reviewed and published.')+'</p>'
    +'<label>'+L('资料（可多选）','資料（複数選択可）','Documents')+'<select name="documents" multiple size="5" required>'+documents.map(d=>option(d.id,d.name)).join('')+'</select></label>'
    +'<label class="check"><input type="checkbox" name="allowCloud">'+L('模型在云端时，同意把所选资料的正文发给它','モデルがクラウドの場合、選んだ資料の本文を送ることに同意する','If the model is in the cloud, send the chosen documents to it')+'</label>'
    +submit(L('提取候选','候補を抽出','Suggest'))+'</form>';
  if(suggestion){
    h+=suggestion.candidates.length?'<form id="adopt"><p>'+L('候选 ','候補 ','Candidates ')+suggestion.candidates.length+(suggestion.dropped?L('，丢弃原句对不上的 ','、原文と一致せず除外 ',', dropped ')+suggestion.dropped:'')+'</p>'
      +suggestion.candidates.map((c,i)=>'<label class="check candidate"><input type="checkbox" name="pick" value="'+i+'" checked><span><strong>'+(c.kind==='concept'?esc(c.label)+'</strong> · '+L('概念','概念','Concept')+'<br>'+esc(c.definition):esc(c.from)+' → '+esc(c.relation)+' → '+esc(c.to)+'</strong> · '+esc(c.fromType)+' / '+esc(c.toType))+'<br><span class="muted">'+esc(c.documentName)+'：'+esc(c.quote)+'</span></span></label>').join('')
      +submit(L('加入草稿（之后仍需审核）','下書きに追加（確認が必要）','Add to draft (review still needed)'))+'</form>'
      :'<p class="muted">'+L('没有找到能附上原句的候选。','原文を付けられる候補は見つかりませんでした。','No candidate with a matching sentence was found.')+'</p>';
    if(suggestion.unread?.length)h+='<p class="muted">'+(suggestion.cut?.length?L('模型的回复写到一半被截断（输出额度不够），可以少选几份或在“模型连接”里调高输出额度：','モデルの返答が途中で切れました（出力上限不足）。資料を減らすか「モデル接続」で出力上限を上げてください：','The model\'s reply was cut off (output limit). Choose fewer documents or raise the output limit: '):L('模型对这些资料的回复读不出来，可以再试一次：','次の資料はモデルの返答を読み取れませんでした。もう一度お試しください：','The model\'s reply could not be read for: '))+suggestion.unread.map(esc).join('、')+'</p>';
    if(suggestion.truncated?.length)h+='<p class="muted">'+L('这些资料太长，只读了前 12000 字：','長い資料は先頭12000字のみ読みました：','Only the first 12,000 characters were read: ')+suggestion.truncated.map(esc).join('、')+'</p>';
  }
  return h+'</details>';
}
function content(){
  const s=state.structure,o=s.ontology,g=s.graph;
  const modes=[['auto',L('自动：按问题选原文、Wiki、概念和关系或业务数据；拿不准时问模型','自動：質問に応じて原文・Wiki・概念と関係・業務データを選択（判断できない時はモデルに確認）','Auto: text, Wiki, concepts and relations, or business data by question (asks the model when unsure)')],['rag',L('RAG · 查原文与已审核 Wiki','RAG · 原文と確認済み Wiki')],['graphrag',L('GraphRAG · 查关系及原文','GraphRAG · 関係と原文')],['ontology',L('Ontology · 统一术语后查资料','Ontology · 用語を統一して検索')],['wiki',L('LLM Wiki · 只查已审核词条','LLM Wiki · 確認済みページを検索')],['combined',L('组合使用四种方式','4方式を組み合わせる')]];
  let h='<h1>'+pageName('knowledge',lang)+'</h1><p class="mode-note">'+L('同一份原文可以用于检索、关系图谱、业务概念和 Wiki。审核后仍需到“助手”页验收并发布，员工才会使用新的配置。','同じ原文を検索・関係グラフ・業務概念・Wiki に活用できます。確認後、「アシスタント」で検証・公開すると従業員に反映されます。')+'</p><form id="mode"><label>'+L('助手如何读取知识','ナレッジの読み取り方法')+'<select name="knowledgeMode">'+modes.map(([v,n])=>option(v,n,(draft.config.knowledgeMode||'rag')===v)).join('')+'</select></label>'+submit(L('保存读取方式','読み取り方法を保存'))+'</form>';
  h+='<section><h2>'+L('原文与 Wiki','原文と Wiki')+'</h2><p>'+documents.length+L(' 份原文。展开查看，复制支持概念或关系的原句。',' 件の原文。展開して根拠となる原文をコピーできます。')+'</p><div class="row"><a href="/?page=assistants">'+L('上传和管理资料','資料の取り込みと管理')+'</a><a href="/folders?workspace='+encodeURIComponent(t)+'&assistant='+encodeURIComponent(aid)+'">'+L('资料文件夹同步','資料フォルダの同期')+'</a><a href="/wiki?workspace='+encodeURIComponent(t)+'&assistant='+encodeURIComponent(aid)+'">'+L('生成与审核 Wiki','Wiki の生成・確認')+'</a></div>'+documents.map(d=>'<details><summary>'+esc(d.name)+' · v'+d.version+' · '+(d.access==='admin'?L('仅管理员/编辑者','管理者・編集者のみ'):L('按资料权限','資料の権限に従う'))+'</summary>'+(d.origin?'<p>'+L('导入来源：','取り込み元：')+esc(d.origin.service||d.origin.kind)+' · '+esc(d.origin.importedAt||'')+'</p>':'')+'<pre class="source-text">'+esc(d.text)+'</pre></details>').join('')+'</section>';
  h+='<section><h2>'+L('本体与关系','オントロジーと関係')+'</h2><p class="status">'+(state.totalItems&&state.validItems!==state.totalItems?L('部分原文已变化，请重新核对。','一部の出典に変更があります。再確認してください。'):state.reviewed?L('结构已审核；仍需助手验收发布。','構造は確認済みです。検証・公開が必要です。'):L('结构草稿，尚未用于员工回答。','構造の下書きです。従業員の回答にはまだ使用されません。'))+' '+state.validItems+'/'+state.totalItems+L(' 条依据仍有效。',' 件の根拠が有効です。')+'</p>';
  h+=suggestBlock();
  h+=form(L('添加对象类型，例如客户、产品','オブジェクト型を追加（顧客・製品など）'),'type',field(L('类型名称','型の名前'),'label'));
  h+=o.types.length?'<p>'+L('对象类型：','オブジェクト型：')+o.types.map(x=>esc(x.label)).join('、')+'</p>':'';
  h+=form(L('添加业务概念与别名','業務概念と別名を追加'),'concept',field(L('概念名称','概念名'),'label')+'<label>'+L('别名，用逗号分隔（可选）','別名（カンマ区切り・任意）')+'<input name="aliases"></label>'+field(L('业务定义及适用范围','業務定義と適用範囲'),'definition',true)+evidenceForm());
  h+=o.concepts.map(c=>'<article class="evidence"><h3>'+esc(c.label)+'</h3><p>'+esc(c.definition)+'</p><p class="muted">'+esc(c.aliases.join('、'))+'</p>'+proofs(c)+'<button data-remove="concept" data-id="'+esc(c.id)+'">'+L('删除概念','概念を削除')+'</button></article>').join('');
  h+=form(L('添加实体，例如某位客户、某件产品','エンティティを追加（特定の顧客・製品など）'),'entity',field(L('实体名称','エンティティ名'),'label')+select(L('对象类型','オブジェクト型'),'type',o.types));
  h+=g.entities.length?'<p>'+L('实体：','エンティティ：')+g.entities.map(x=>esc(x.label)).join('、')+'</p>':'';
  h+=form(L('连接两个实体，并附原文','2つのエンティティを原文付きでつなぐ'),'edge',select(L('起点实体','始点'),'from',g.entities)+field(L('关系，例如供应、属于','関係（供給・所属など）'),'relation')+select(L('终点实体','終点'),'to',g.entities)+field(L('关系说明及适用条件','関係の説明と適用条件'),'statement',true)+evidenceForm());
  h+=g.relations.map(e=>'<article class="evidence"><h3>'+esc(g.entities.find(n=>n.id===e.from)?.label)+' → '+esc(o.relations.find(n=>n.id===e.type)?.label)+' → '+esc(g.entities.find(n=>n.id===e.to)?.label)+'</h3><p>'+esc(e.statement)+'</p>'+proofs(e)+'<button data-remove="edge" data-id="'+esc(e.id)+'">'+L('删除关系','関係を削除')+'</button></article>').join('');
  h+='<p class="muted">'+L('图谱最多沿已授权关系扩展两步；概念用于别名检索和业务定义。实体同名不会自动合并。','グラフは権限のある関係を最大2段階たどります。概念は別名検索と業務定義に使用し、同名エンティティは自動統合しません。')+'</p><form id="review"><label class="check"><input type="checkbox" name="reviewed" required>'+L('我已逐条核对含义、条件和原文依据','意味・条件・原文の根拠を1件ずつ確認しました')+'</label>'+submit(L('审核当前结构','現在の構造を確認済みにする'))+'</form><details><summary>'+L('高级：编辑完整结构','詳細：構造全体を編集')+'</summary><form id="structure"><label>'+L('结构 JSON','構造 JSON')+'<textarea name="json" rows="15">'+esc(JSON.stringify(s,null,2))+'</textarea></label>'+submit(L('保存并重新审核','保存して再確認へ'))+'</form></details></section>';
  h+='<section><h2>'+L('通用知识包','共通ナレッジパッケージ')+'</h2><p>'+L('导入包含原文、关系、本体和 Wiki 的 JSON 包。先预览，后入库；外部内容和权限不会自动获得本地授权。','原文・関係・オントロジー・Wiki を含む JSON パッケージをプレビューしてから取り込みます。外部の内容や権限をそのまま承認することはありません。')+'</p><form id="import"><label>'+L('选择知识包（最多4MB）','パッケージを選択（最大4MB）')+'<input type="file" name="file" accept=".json" required></label>'+submit(L('预览知识包','プレビュー'))+'</form><p><button data-action="export">'+L('导出当前助手知识包','現在のナレッジをエクスポート')+'</button></p></section>';
  if(owner()){
    const c=connection||{};
    h+='<section><h2>'+L('外部 HTTP 检索','外部 HTTP 検索')+'</h2><p>'+L('连接实现约定检索接口的系统。结果先预览并导入本地，再按本地流程审核发布。外部变化需重新检索核对，删除连接不会删除已导入资料。','検索インターフェースに対応したシステムへ接続します。結果をプレビュー・取り込み後、ローカルで確認・公開します。外部の変更は再検索して確認してください。接続を削除しても取り込み済み資料は残ります。')+'</p><details><summary>'+L('配置连接','接続設定')+'</summary><form id="connection"><label>'+L('连接名称','接続名')+'<input required name="name" value="'+esc(c.name||'')+'"></label><label>'+L('网络范围','ネットワーク範囲')+'<select name="mode">'+option('local',L('内网 / 本机','イントラネット・ローカル'),c.mode!=='cloud')+option('cloud',L('公网 HTTPS','公開 HTTPS'),c.mode==='cloud')+'</select></label><label>'+L('服务基础地址（不含 /retrieval）','ベース URL（/retrieval を除く）')+'<input name="baseUrl" type="url" required value="'+esc(c.baseUrl||'')+'"></label><label>'+L('知识库标识','ナレッジ ID')+'<input name="knowledgeId" required value="'+esc(c.knowledgeId||'')+'"></label><label>'+L('访问密钥（留空保留现有值）','アクセスキー（空欄なら現在の値を保持）')+'<input name="apiKey" type="password" autocomplete="new-password"></label><label class="check"><input name="clearKey" type="checkbox">'+L('清除已保存密钥','保存済みキーを削除')+'</label>'+submit(L('保存连接','接続を保存'))+'</form><p>'+L('已保存密钥：','保存済みキー：')+(c.hasKey?L('有','あり'):L('无','なし'))+'</p><button data-action="disconnect">'+L('移除连接','接続を削除')+'</button></details><form id="retrieve">'+field(L('检索问题（将发送到外部系统）','検索する質問（外部システムに送信）'),'query')+submit(L('检索并预览','検索してプレビュー'))+'</form></section>';
  }
  if(preview)h+='<section id="preview"><h2>'+L('核对导入预览','取り込み内容を確認')+'</h2><p>'+L('30分钟内有效。默认仅管理员/编辑者可读；关系和 Wiki 另需审核。','30分間有効。既定は管理者・編集者のみ閲覧可能。関係と Wiki は別途確認が必要です。')+'</p>'+preview.bundle.documents.map(d=>'<details open><summary>'+esc(d.name)+'</summary><pre class="source-text">'+esc(d.text)+'</pre></details>').join('')+'<p>'+preview.bundle.structure.ontology.concepts.length+L(' 个概念，',' 概念、')+preview.bundle.structure.graph.relations.length+L(' 条关系，',' 関係、')+preview.bundle.wiki.length+' Wiki</p><details><summary>'+L('查看全部导入内容','全取り込み内容を確認')+'</summary><pre>'+esc(JSON.stringify(preview.bundle,null,2))+'</pre></details><form id="commit"><label>'+L('原文的本地访问范围','原文のローカル閲覧範囲')+'<select name="access">'+option('admin',L('仅管理员/编辑者','管理者・編集者のみ'))+option('all',L('全体成员（包内限制仍保留）','全メンバー（パッケージ内の制限は維持）'))+'</select></label><label class="check"><input name="reviewed" type="checkbox" required>'+L('已核对原文、派生草稿和访问范围','原文・派生下書き・閲覧範囲を確認しました')+'</label>'+submit(L('确认导入','取り込みを確定'))+'</form></section>';
  return h;
}
async function loadAssistant(){preview=null;suggestion=null;draft=null;state=null;documents=[];connection=null;render();root.querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=true);if(aid){[draft,state,documents]=await Promise.all([api(base()),api(base()+'/structure'),api(base()+'/docs')]);if(owner())connection=await api(base()+'/exchange/connection');}render();}
async function loadWorkspace(){assistants=await api('/workspaces/'+t+'/assistants');if(!assistants.some(a=>a.id===aid))aid=assistants[0]?.id;await loadAssistant();}
async function save(structure){await api(base()+'/structure','PUT',{revision:state.revision,structure});state=await api(base()+'/structure');render();}
async function perform(fn){
  if(busy)return;busy=true;root.querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=true);note(L('处理中…','処理中…'));
  try{await fn();note(L('已完成。需要时请到“助手”页验收发布。','完了しました。必要に応じて「アシスタント」で検証・公開してください。'));}
  catch(e){note(translateMessage(e.message,lang));}
  finally{busy=false;root.querySelectorAll('button,input,select,textarea').forEach(e=>e.disabled=false);}
}
root.addEventListener('change',e=>{
  if(e.target.id==='locale'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));note('');render();}
  if(e.target.id==='workspace'){t=e.target.value;localStorage.setItem('zz_workspace',t);aid=null;perform(loadWorkspace);}
  if(e.target.id==='assistant'){aid=e.target.value;perform(loadAssistant);}
});
root.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.remove)perform(async()=>{const s=structuredClone(state.structure);if(b.dataset.remove==='concept')s.ontology.concepts=s.ontology.concepts.filter(x=>x.id!==b.dataset.id);else s.graph.relations=s.graph.relations.filter(x=>x.id!==b.dataset.id);await save(s);});
  if(b.dataset.action==='refresh')perform(loadAssistant);
  if(b.dataset.action==='disconnect')perform(async()=>{await api(base()+'/exchange/connection','DELETE',{});connection={revision:0};render();});
  if(b.dataset.action==='export')perform(async()=>{const bundle=await api(base()+'/exchange/export');const url=URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='knowledge-package.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
});
root.addEventListener('submit',e=>{
  e.preventDefault();const f=e.target,data=new FormData(f),v=Object.fromEntries(data),kind=f.id;
  perform(async()=>{
    const s=structuredClone(state.structure),proof=()=>[{document:v.document,quote:v.quote}];
    if(kind==='type'){s.ontology.types.push({id:uid(),label:v.label});await save(s);}
    if(kind==='concept'){s.ontology.concepts.push({id:uid(),label:v.label,aliases:v.aliases.split(/[,，、]/).map(x=>x.trim()).filter(Boolean),definition:v.definition,evidence:proof()});await save(s);}
    if(kind==='entity'){s.graph.entities.push({id:uid(),label:v.label,type:v.type,aliases:[]});await save(s);}
    if(kind==='edge'){
      const from=s.graph.entities.find(x=>x.id===v.from),to=s.graph.entities.find(x=>x.id===v.to);
      if(!from||!to)throw Error(L('请先添加两个实体','先に2つのエンティティを追加してください'));
      let type=s.ontology.relations.find(x=>x.label===v.relation&&x.fromType===from.type&&x.toType===to.type);
      if(!type){type={id:uid(),label:v.relation,fromType:from.type,toType:to.type};s.ontology.relations.push(type);}
      s.graph.relations.push({id:uid(),from:v.from,to:v.to,type:type.id,statement:v.statement,evidence:proof()});await save(s);
    }
    if(kind==='structure')await save(JSON.parse(v.json));
    if(kind==='suggest'){suggestion=await api(base()+'/structure/suggest','POST',{documents:data.getAll('documents'),allowCloud:v.allowCloud==='on'});render();}
    if(kind==='adopt'){const picked=data.getAll('pick').map(Number).map(i=>suggestion.candidates[i]).filter(Boolean);if(!picked.length)throw Error(L('请至少选一条','1件以上選んでください','Pick at least one'));await api(base()+'/structure/adopt','POST',{revision:state.revision,candidates:picked});suggestion=null;state=await api(base()+'/structure');render();}
    if(kind==='review'){await api(base()+'/structure/review','POST',{revision:state.revision,reviewed:v.reviewed==='on'});state=await api(base()+'/structure');render();}
    if(kind==='mode'){await api(base(),'PUT',{revision:draft.revision,knowledgeMode:v.knowledgeMode});draft=await api(base());render();}
    if(kind==='import'){
      const file=data.get('file');if(file.size>4*1024*1024)throw Error(L('知识包最多4MB','パッケージは最大4MBです'));
      preview=await api(base()+'/exchange/preview','POST',{bundle:JSON.parse(await file.text())});render();document.querySelector('#preview').scrollIntoView({block:'start'});
    }
    if(kind==='commit'){await api(base()+'/exchange/commit','POST',{previewId:preview.id,access:v.access,reviewed:v.reviewed==='on'});await loadAssistant();}
    if(kind==='connection'){await api(base()+'/exchange/connection','PUT',{...v,revision:connection?.revision||0,clearKey:v.clearKey==='on'});connection=await api(base()+'/exchange/connection');render();}
    if(kind==='retrieve'){preview=await api(base()+'/exchange/retrieve','POST',{query:v.query});render();document.querySelector('#preview').scrollIntoView({block:'start'});}
  });
});
try{me=await api('/me');const q=new URLSearchParams(location.search);t=q.get('t')||(me.workspaces.find(w=>(w.role==='owner'||w.role==='editor')&&w.id===localStorage.getItem('zz_workspace'))||me.workspaces.find(w=>(w.role==='owner'||w.role==='editor')))?.id;aid=q.get('a');if(t&&me.workspaces.some(w=>w.id===t&&(w.role==='owner'||w.role==='editor')))await loadWorkspace();else render();}
catch(e){render();note(e.message);}
