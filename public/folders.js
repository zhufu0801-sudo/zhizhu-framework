// 资料文件夹: folders on the server whose files become an assistant's documents and stay in step (docs/DOC-FOLDERS.md).
// Administrators set folders up; editors see what was read and decide about single files.
import {translateMessage} from './i18n.js';
import {esc} from './ui/primitives.js';
import {confirmBox} from './ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],assistants=[],aid='',data=null,failed='',busy=false,poll=0;
// What the person has typed or opened survives the page drawing itself again while a folder is being read.
const add={location:'',sub:'',listing:null},open=new Set();
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#folders'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const tm=v=>translateMessage(String(v||''),lang);
const A=()=>'/workspaces/'+tenant+'/assistants/'+aid+'/folders';
const when=v=>v?new Date(v).toLocaleString(lang,{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
// English counts: 1 document, 2 documents.
const en=(n,word)=>n+' '+word+(n===1?'':'s');
const every=m=>m<60?L('每 '+m+' 分钟',m+' 分ごと','every '+m+' min'):m<1440?L('每 '+m/60+' 小时',m/60+' 時間ごと','every '+m/60+' h'):L('每天','1 日ごと','daily');
const ACCESS={admin:L('仅管理员和编辑者能看','管理者と編集者のみ閲覧','Administrators and editors only'),all:L('全体成员能看','全員が閲覧可','Everyone may read')};
const CLOUD={restricted:L('不发给云端模型','クラウドのモデルに送らない','Not sent to cloud models'),internal:L('可以发给云端模型','クラウドのモデルに送ってよい','May be sent to cloud models')};
const GONE={keep:L('文件移走后：资料保留并提醒','ファイルがなくなったら：資料を残して通知','When a file is taken away: keep the document and tell me'),withdraw:L('文件移走后：自动停用资料','ファイルがなくなったら：資料を自動で停止','When a file is taken away: withdraw the document')};
const HALT={
  actor:L('设置这个文件夹的人已不是企业管理员。请管理员打开下面的“设置”重新保存。','このフォルダを設定した人が管理者ではなくなりました。管理者が下の「設定」を保存し直してください。','The person who set this folder up no longer administers the company. An administrator has to save its settings again.'),
  assistant:L('助手已归档。','アシスタントはアーカイブ済みです。','The assistant is archived.'),
  location:L('这个位置已不在服务器允许同步的范围里（运行知筑的人改了设置）。','この場所はサーバーで同期が許可されなくなりました（運用担当者が設定を変更）。','This place is no longer one the server allows (the operator changed the settings).'),
  unreadable:L('文件夹不存在或读不了。共享盘可能没有连上；连上后会自动继续，资料不受影响。','フォルダが存在しないか読めません。共有ドライブが未接続の可能性があります。接続後は自動で再開し、資料は変わりません。','The folder is missing or unreadable; a shared drive may be disconnected. It continues by itself afterwards, and no document is touched meanwhile.'),
  failed:L('同步时出错，下一轮会再试。','同期中にエラーが発生しました。次回もう一度試します。','The round failed; the next one tries again.'),
};
// One file: what happened to it, in words, and what a person may decide.
function fileLine(f,file){
  const d=file.document,doc=d?`《${esc(d.name)}》 v${d.version}`:'';
  let what='',problem=true,buttons=[];
  const act=(choice,label,cls='secondary')=>`<button class="${cls}" data-file="${esc(file.path)}" data-folder="${esc(f.id)}" data-choice="${choice}">${label}</button>`;
  if(file.state==='ok'){problem=false;what=doc+(d&&!d.published&&f.published?` · <span class="pill wait">${L('新内容未发布','新しい内容は未公開','Not published yet')}</span>`:'')+(file.reason==='kept'?' · '+L('保留了知筑里的修改','知筑での編集を保持','Edit made in 知筑 kept'):'')+(file.synced?' · '+when(file.synced):'');}
  else if(file.state==='conflict'){what=L('文件改了，但这份资料在知筑里也改过：','ファイルが変わりましたが、この資料は知筑でも編集されています：','The file changed, and the document was also edited in 知筑: ')+doc;buttons=[act('use-file',L('用文件的内容','ファイルの内容にする','Use the file')),act('keep-edit',L('保留知筑里的','知筑の内容を残す','Keep the edit'))];}
  else if(file.state==='missing'){what=L('文件已不在文件夹里，资料还在：','ファイルはフォルダにありませんが、資料は残っています：','The file is gone from the folder; the document is still here: ')+doc;buttons=[act('delete-document',L('删除这份资料','この資料を削除','Delete the document')),act('keep-document',L('保留资料，不再跟随文件','資料を残す（ファイルとの連動を解除）','Keep it, no longer tied to a file'))];}
  else if(file.state==='failed')what=L('读不出来：','読み取れません：','Could not be read: ')+esc(tm(file.detail));
  else if(file.reason==='removed_here'){what=L('这份资料已在知筑里删除，所以不再导入这个文件。','この資料は知筑で削除されたため、このファイルは取り込みません。','Its document was deleted in 知筑, so this file is no longer imported.');buttons=[act('import-again',L('重新导入','取り込み直す','Import again'))];}
  else what=({
    empty:L('空文件，没有导入','空のファイルのため取り込みません','Empty file, not imported'),
    too_big:L('超过 8 MB，没有导入','8 MB を超えるため取り込みません','Over 8 MB, not imported'),
    image:L('图片没有读。要读的话在“设置”里打开“扫描件和图片也读”。','画像は読み取りません。読み取る場合は「設定」で「スキャンと画像も読み取る」をオンにしてください。','Pictures are not read. Turn on “Read scans and pictures too” in Settings to read them.'),
    scan:L('扫描件没有读。要读的话在“设置”里打开“扫描件和图片也读”。','スキャンは読み取りません。読み取る場合は「設定」で「スキャンと画像も読み取る」をオンにしてください。','Scans are not read. Turn on “Read scans and pictures too” in Settings to read them.'),
    limit:L('这个助手的资料已满 '+(data?.limits.docs||300)+' 份，没有导入','このアシスタントの資料が '+(data?.limits.docs||300)+' 件に達したため取り込みません','The assistant already has '+(data?.limits.docs||300)+' documents; not imported'),
    duplicate:L('和已有资料《'+esc(file.detail)+'》内容相同，没有重复导入','既存の資料《'+esc(file.detail)+'》と同じ内容のため取り込みません','Same text as the document “'+esc(file.detail)+'”; not imported twice'),
    same_name:L('已有同名资料《'+esc(file.detail)+'》，没有导入。请改文件名，或先处理那份资料。','同じ名前の資料《'+esc(file.detail)+'》があるため取り込みません。ファイル名を変えるか、その資料を先に整理してください。','A document named “'+esc(file.detail)+'” exists; not imported. Rename the file or deal with that document first.'),
  })[file.reason]||esc(file.reason);
  return `<li><span class="file">${esc(file.path)}</span><span class="what ${problem?'problem':''}">${what}</span>${buttons.length?`<div class="row">${buttons.join('')}</div>`:''}</li>`;
}
function folderCard(f){
  const r=f.report||{},working=f.state!=='idle',problems=f.files.filter(x=>x.state!=='ok'),fine=f.files.filter(x=>x.state==='ok'),can=data.canConfigure;
  const state=working?`<span class="pill wait">${L('正在同步…','同期中…','Syncing…')}</span>`:f.lastError?`<span class="pill bad">${L('读不了','読めません','Cannot be read')}</span>`:!f.enabled?`<span class="pill">${L('已暂停','一時停止中','Paused')}</span>`:`<span class="pill ok">${L('已开启','同期オン','On')}</span>`;
  const minutes=data.limits.minutes.map(m=>`<option value="${m}" ${m===f.minutes?'selected':''}>${every(m)}</option>`).join('');
  return `<article class="card" data-card="${esc(f.id)}"><h2><span class="name">${esc(f.label)}</span>${state}</h2>
   <div class="path"><code>${esc(f.dir)}</code><button class="secondary" data-copy="${esc(f.dir)}">${L('复制路径','パスをコピー','Copy path')}</button></div>
   <p class="facts">${L(f.counts.documents+' 份资料',f.counts.documents+' 件の資料',en(f.counts.documents,'document'))} · ${every(f.minutes)} · ${f.recursive?L('含子文件夹','サブフォルダを含む','with subfolders'):L('不含子文件夹','サブフォルダを含まない','without subfolders')} · ${ACCESS[f.access]} · ${CLOUD[f.classification]} · ${GONE[f.onRemove]}${f.ocr?' · '+L('扫描件和图片也读','スキャンと画像も読み取る','scans and pictures are read'):''} · ${L('上次检查 ','前回の確認 ','last checked ')}${when(f.lastRun)}${f.setBy?' · '+L('设置人 ','設定者 ','set by ')+esc(f.setBy):''}</p>
   ${f.lastError?`<p class="warn">${HALT[f.lastError]||esc(f.lastError)}</p>`:''}
   ${r.massRemoval?`<p class="warn">${L(`有 ${r.massRemoval} 个文件一下子不见了（超过这个文件夹的一半），所以没有自动停用它们的资料。如果确实是你移走的，点确认；如果是共享盘没连上或文件夹被误删，把文件放回去就行。`,`${r.massRemoval} 件のファイルが一度になくなりました（このフォルダの半分超）。そのため資料は自動停止していません。意図した削除なら確認を押してください。共有ドライブの未接続や誤削除なら、ファイルを戻せば元どおりです。`,`${en(r.massRemoval,'file')} disappeared at once (more than half of this folder), so their documents were not withdrawn. Confirm if you took them away; if a drive was disconnected or the folder was emptied by mistake, put the files back.`)} ${can?`<button class="secondary" data-confirm-removal="${esc(f.id)}">${L('确认停用这些资料','これらの資料を停止する','Withdraw these documents')}</button>`:''}</p>`:''}
   ${f.counts.unpublished?`<p class="note">${f.published?L(`有 ${f.counts.unpublished} 份资料的新内容还没发布。改过的资料已经暂时不给员工用，`,`${f.counts.unpublished} 件の資料の新しい内容が未公開です。変更された資料は従業員には一時的に使われません。`,`${en(f.counts.unpublished,'document')} with unpublished changes. A changed document is not used for employees meanwhile. `):L(`这 ${f.counts.unpublished} 份资料还在草稿里，`,`この ${f.counts.unpublished} 件の資料はまだ下書きです。`,`${en(f.counts.unpublished,'document')} still in the draft. `)}<a href="/?page=assistants">${L('到“助手”页验收并发布后，员工才会用到。','「アシスタント」で検証・公開すると従業員に反映されます。','Accept and publish under Assistants for employees to use them.')}</a></p>`:''}
   ${r.truncated?`<p class="warn">${L(`文件太多：一个文件夹最多读 ${data.limits.files} 个文件，超出的没有处理，文件移走也暂时不判断。请分成几个文件夹。`,`ファイルが多すぎます：1 フォルダで読めるのは ${data.limits.files} 件までで、超えた分は処理されず、削除の判定も行いません。フォルダを分けてください。`,`Too many files: a folder is read up to ${data.limits.files} files; the rest are left out and removals are not judged meanwhile. Split it into several folders.`)}</p>`:''}
   ${r.pending?`<p class="muted small">${L(`还有 ${r.pending} 个文件排着队，正在接着读。`,`残り ${r.pending} 件を続けて読み取っています。`,`${en(r.pending,'more file')} queued and being read.`)}</p>`:''}
   ${r.other?`<p class="muted small">${L(`另有 ${r.other} 个其他类型的文件没有处理（如 ${esc((r.otherNames||[]).slice(0,3).join('、'))}）。能读的类型：txt、md、csv、json、pdf、docx、xlsx，以及打开选项后的 png、jpg。`,`ほかに対象外の形式のファイルが ${r.other} 件あります（例：${esc((r.otherNames||[]).slice(0,3).join('、'))}）。対応形式：txt・md・csv・json・pdf・docx・xlsx、オプションをオンにすると png・jpg。`,`${en(r.other,'file')} of other kinds left out (e.g. ${esc((r.otherNames||[]).slice(0,3).join(', '))}). Read: txt, md, csv, json, pdf, docx, xlsx, and png/jpg with the option on.`)}</p>`:''}
   ${problems.length?`<h3>${L('要看一下的文件','確認が必要なファイル','Files to look at')} (${problems.length})</h3><ul class="files">${problems.map(x=>fileLine(f,x)).join('')}</ul>`:''}
   ${fine.length?`<details class="more" data-key="files:${esc(f.id)}" ${open.has('files:'+f.id)?'open':''}><summary>${L('已同步的文件','同期済みのファイル','Synced files')} (${fine.length})</summary><ul class="files">${fine.map(x=>fileLine(f,x)).join('')}</ul></details>`:(!problems.length&&!working?`<p class="muted">${L('文件夹里还没有能读的文件。把文件放进上面的路径，下一次检查就会导入。','フォルダに読み取れるファイルがまだありません。上のパスにファイルを置くと、次の確認で取り込まれます。','No readable file in the folder yet. Put files at the path above; the next check imports them.')}</p>`:'')}
   ${can?`<div class="actions"><button class="primary" data-run="${esc(f.id)}" ${working?'disabled':''}>${L('现在同步','今すぐ同期','Sync now')}</button>
     ${problems.some(x=>['failed','skipped'].includes(x.state)&&x.reason!=='removed_here')?`<button class="secondary" data-recheck="${esc(f.id)}" ${working?'disabled':''}>${L('重新检查没导入的文件','取り込めなかったファイルを再確認','Check the left-out files again')}</button>`:''}
     <button class="secondary" data-toggle="${esc(f.id)}" ${working?'disabled':''}>${f.enabled?L('暂停','一時停止','Pause'):L('开启','再開','Turn on')}</button>
     <button class="danger-link" data-remove="${esc(f.id)}" ${working?'disabled':''}>${L('取消同步…','同期をやめる…','Stop syncing…')}</button></div>
    ${open.has('rm:'+f.id)?`<div class="warn"><p>${L(`不再同步“${esc(f.label)}”。文件夹里的文件不会被动到。它带来的 ${f.counts.documents} 份资料怎么办？`,`「${esc(f.label)}」の同期をやめます。フォルダ内のファイルには触れません。取り込んだ ${f.counts.documents} 件の資料はどうしますか？`,`Stop syncing “${esc(f.label)}”. The files in the folder are not touched. What about its ${en(f.counts.documents,'document')}?`)}</p><div class="actions"><button class="secondary" data-remove-keep="${esc(f.id)}">${L('资料留下，变成普通资料','資料は通常の資料として残す','Keep them as ordinary documents')}</button>${f.counts.documents?`<button class="secondary" data-remove-delete="${esc(f.id)}">${L('资料一起删除','資料も一緒に削除','Delete them too')}</button>`:''}<button class="secondary" data-remove="${esc(f.id)}">${L('不取消了','やめない','Never mind')}</button></div></div>`:''}
    <details class="more" data-key="set:${esc(f.id)}" ${open.has('set:'+f.id)?'open':''}><summary>${L('设置','設定','Settings')}</summary><form data-form="update" data-id="${esc(f.id)}" class="follow">
     <label>${L('名称','名前','Name')}<input name="label" maxlength="40" required value="${esc(f.label)}"></label>
     <label>${L('检查间隔','確認の間隔','Check')}<select name="minutes">${minutes}</select></label>
     <label>${L('新资料谁能看','新しい資料の閲覧範囲','Who may read new documents')}<select name="access"><option value="admin" ${f.access==='admin'?'selected':''}>${ACCESS.admin}</option><option value="all" ${f.access==='all'?'selected':''}>${ACCESS.all}</option></select></label>
     <label>${L('新资料能不能发给云端模型','新しい資料をクラウドのモデルに送るか','May new documents go to cloud models')}<select name="classification"><option value="restricted" ${f.classification==='restricted'?'selected':''}>${CLOUD.restricted}</option><option value="internal" ${f.classification==='internal'?'selected':''}>${CLOUD.internal}</option></select></label>
     <label>${L('文件从文件夹移走后','ファイルがフォルダからなくなったら','When a file is taken away')}<select name="onRemove"><option value="keep" ${f.onRemove==='keep'?'selected':''}>${L('资料保留，提醒我处理','資料を残して通知する','Keep the document and tell me')}</option><option value="withdraw" ${f.onRemove==='withdraw'?'selected':''}>${L('自动停用这份资料','その資料を自動で停止する','Withdraw the document')}</option></select></label>
     <label>${L('UTF-8 读不出的文本文件改用','UTF-8 で読めないテキストの文字コード','Text files that are not UTF-8 are read as')}<select name="encoding">${data.encodings.map(x=>`<option value="${x}" ${x===f.encoding?'selected':''}>${x==='utf-8'?L('不改用（只读 UTF-8）','使わない（UTF-8 のみ）','nothing else (UTF-8 only)'):x==='shift_jis'?'Shift_JIS':'GBK'}</option>`).join('')}</select></label>
     <label class="check whole"><input type="checkbox" name="ocr" ${f.ocr?'checked':''}>${L('扫描件和图片也读（本机文字识别，可能有错字，没有人逐份核对）','スキャンと画像も読み取る（サーバー内の文字認識。誤字があり得ますが、1 件ずつの確認はありません）','Read scans and pictures too (text recognition on this server; errors are possible and nobody checks each file)')}</label>
     <p class="muted small whole">${L('“谁能看”和“能不能发云端”只管以后新导入的资料；已经导入的在资料页逐份改。位置和是否含子文件夹定下后不能改，要改就取消同步再重新添加。','閲覧範囲とクラウド送信は、今後取り込む資料にだけ適用されます。取り込み済みの資料は資料画面で個別に変更します。場所とサブフォルダの有無は変更できません。変える場合は同期をやめて追加し直してください。','Who may read and cloud use apply to documents imported from now on; change earlier ones on the documents page. The place and subfolders cannot be changed: stop syncing and add the folder again.')}</p>
     <button class="primary">${L('保存设置','設定を保存','Save')}</button></form></details>`:''}
  </article>`;
}
function addForm(){
  const places=data.locations,place=places.find(x=>x.key===add.location)||places[0];
  if(!place)return'';
  const own=place.own,listing=add.listing;
  return `<section class="card"><h2>${L('添加文件夹','フォルダを追加','Add a folder')}</h2>
   <form data-form="create" class="follow">
    <label class="whole">${L('位置（在运行知筑的这台服务器上）','場所（知筑を動かしているサーバー上）','Place (on the server that runs 知筑)')}<select name="location" id="add-location">${places.map(x=>`<option value="${esc(x.key)}" ${x.key===place.key?'selected':''}>${x.own?L('知筑的同步文件夹：','知筑の同期フォルダ：','知筑’s own sync folder: '):L('服务器上指定的文件夹：','サーバーで指定されたフォルダ：','A folder named on the server: ')}${esc(x.dir)}</option>`).join('')}</select></label>
    <label class="whole">${own?L('文件夹名（没有就新建；可以写“制度/人事”这样的两层）','フォルダ名（なければ作成。「規程/人事」のような 2 階層も可）','Folder name (created when missing; “rules/hr” works too)'):L('里面的子文件夹（留空就是整个文件夹）','その中のサブフォルダ（空欄ならフォルダ全体）','A folder inside it (empty = the whole folder)')}<input name="sub" id="add-sub" maxlength="200" ${own?'required':''} value="${esc(add.sub)}" placeholder="${own?L('例如：公司制度','例：社内規程','e.g. company-rules'):''}" autocomplete="off"></label>
    ${listing&&(listing.folders.length||listing.sub)?`<div class="whole"><span class="muted small">${L('已有的文件夹（点一下选中）：','既存のフォルダ（クリックで選択）：','Existing folders (click to choose): ')}</span><div class="pick">${listing.sub?`<button type="button" class="secondary" data-pick="${esc(listing.sub.split('/').slice(0,-1).join('/'))}">← ${L('上一级','上へ','Up')}</button>`:''}${listing.folders.map(n=>`<button type="button" class="secondary" data-pick="${esc((listing.sub?listing.sub+'/':'')+n)}">${esc(n)}</button>`).join('')}</div></div>`:''}
    <label>${L('名称（可空，默认用文件夹名）','名前（空欄ならフォルダ名）','Name (optional)')}<input name="label" maxlength="40"></label>
    <label>${L('检查间隔','確認の間隔','Check')}<select name="minutes">${data.limits.minutes.map(m=>`<option value="${m}" ${m===15?'selected':''}>${every(m)}</option>`).join('')}</select></label>
    <label>${L('导入的资料谁能看','取り込んだ資料の閲覧範囲','Who may read the documents')}<select name="access"><option value="admin">${ACCESS.admin}</option><option value="all">${ACCESS.all}</option></select></label>
    <label>${L('这些资料能不能发给云端模型','これらの資料をクラウドのモデルに送るか','May these documents go to cloud models')}<select name="classification"><option value="restricted">${CLOUD.restricted}</option><option value="internal">${CLOUD.internal}</option></select></label>
    <label>${L('文件从文件夹移走后','ファイルがフォルダからなくなったら','When a file is taken away')}<select name="onRemove"><option value="keep">${L('资料保留，提醒我处理','資料を残して通知する','Keep the document and tell me')}</option><option value="withdraw">${L('自动停用这份资料','その資料を自動で停止する','Withdraw the document')}</option></select></label>
    <label>${L('UTF-8 读不出的文本文件改用','UTF-8 で読めないテキストの文字コード','Text files that are not UTF-8 are read as')}<select name="encoding">${data.encodings.map(x=>`<option value="${x}" ${(lang==='ja'?'shift_jis':lang==='zh-CN'?'gbk':'utf-8')===x?'selected':''}>${x==='utf-8'?L('不改用（只读 UTF-8）','使わない（UTF-8 のみ）','nothing else (UTF-8 only)'):x==='shift_jis'?'Shift_JIS':'GBK'}</option>`).join('')}</select></label>
    <label class="check whole"><input type="checkbox" name="recursive" checked>${L('子文件夹里的文件也读（最多 4 层）','サブフォルダ内のファイルも読み取る（4 階層まで）','Read files in subfolders too (4 levels)')}</label>
    <label class="check whole"><input type="checkbox" name="ocr">${L('扫描件和图片也读（本机文字识别，可能有错字，没有人逐份核对）','スキャンと画像も読み取る（サーバー内の文字認識。誤字があり得ますが、1 件ずつの確認はありません）','Read scans and pictures too (text recognition on this server; errors are possible and nobody checks each file)')}</label>
    <p class="muted small whole">${L(`“模型在云端”而资料选了“不发给云端模型”时，助手回答不会用到这些资料。能读：txt、md、csv、json、pdf、docx、xlsx；每个文件最大 ${data.limits.megabytes} MB，一个文件夹最多 ${data.limits.files} 个文件，一个助手最多 ${data.limits.docs} 份资料、${data.limits.perAssistant} 个文件夹。`,`モデルがクラウドにあり、資料を「クラウドのモデルに送らない」にした場合、その資料は回答に使われません。対応形式：txt・md・csv・json・pdf・docx・xlsx。1 ファイル最大 ${data.limits.megabytes} MB、1 フォルダ最大 ${data.limits.files} 件、1 アシスタントにつき資料 ${data.limits.docs} 件・フォルダ ${data.limits.perAssistant} 個まで。`,`With a model in the cloud, documents marked “not sent to cloud models” are not used in answers. Read: txt, md, csv, json, pdf, docx, xlsx; ${data.limits.megabytes} MB a file, ${data.limits.files} files a folder, ${data.limits.docs} documents and ${data.limits.perAssistant} folders an assistant.`)}</p>
    <button class="primary">${L('添加并开始同步','追加して同期を開始','Add and start syncing')}</button></form></section>`;
}
function render(){
  document.documentElement.lang=lang;document.title=L('资料文件夹','資料フォルダ','Document folders')+' · 知筑';
  if(failed){root.innerHTML=`<main class="captures me folders"><p class="warn">${esc(failed)}</p></main>`;return;}
  if(data===null){root.innerHTML=`<main class="captures me folders"><p class="muted">${L('正在读取…','読み込み中…','Loading…')}</p></main>`;return;}
  root.innerHTML=`<main class="captures me folders"><h1>${L('资料文件夹','資料フォルダ','Document folders')}</h1>
  <p class="lead">${L('把文件放进文件夹，知筑定时去读：新文件成为资料，文件改了资料跟着更新。一个助手可以有多个文件夹。','フォルダにファイルを置くと、知筑が定期的に読み取ります。新しいファイルは資料になり、ファイルを変更すると資料も更新されます。1 つのアシスタントに複数のフォルダを設定できます。','Put files into a folder and 知筑 reads it on a schedule: a new file becomes a document, a changed file updates it. An assistant can have several folders.')}</p>
  <ol class="steps"><li>${L('同步只进草稿：新内容要在“助手”页验收并发布，员工才会用到。','同期は下書きまでです。新しい内容は、「アシスタント」で検証・公開してから従業員に反映されます。','Syncing reaches the draft only: accept and publish under Assistants for employees to use new content.')}</li><li>${L('文件改了以后，旧内容立刻不再给员工用，直到重新发布。','ファイルが変わると、古い内容は再公開まで従業員に使われなくなります。','Once a file changes, its old text is no longer used for employees until you publish again.')}</li></ol>
  <div class="row">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
   <label>${L('同步进哪个助手的资料','どのアシスタントの資料に同期するか','Into the documents of')}<select id="assistant">${assistants.map(a=>`<option value="${esc(a.id)}" ${a.id===aid?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label></div>
  ${!assistants.length?`<p class="muted">${L('还没有助手。先到“助手”页建一个。','アシスタントがまだありません。先に「アシスタント」で作成してください。','No assistant yet. Create one under Assistants first.')}</p>`
   :!data.available?`<p class="warn">${L('这台服务器没有开启资料文件夹同步（运行知筑的人把 ZHIZHU_DOC_SYNC_DIR 设成了 off）。','このサーバーでは資料フォルダの同期がオフです（運用担当者が ZHIZHU_DOC_SYNC_DIR を off に設定）。','Folder sync is switched off on this server (the operator set ZHIZHU_DOC_SYNC_DIR to off).')}</p>`
   :`${data.folders.length?data.folders.map(folderCard).join(''):`<p class="muted">${data.canConfigure?L('还没有同步的文件夹。在下面添加第一个。','同期しているフォルダはまだありません。下で最初の 1 つを追加してください。','No folder yet. Add the first one below.'):L('还没有同步的文件夹。添加文件夹要由企业管理员来做。','同期しているフォルダはまだありません。フォルダの追加は管理者が行います。','No folder yet. An administrator adds folders.')}</p>`}
    ${data.canConfigure?(data.folders.length>=data.limits.perAssistant?`<p class="muted">${L('一个助手最多同步 '+data.limits.perAssistant+' 个文件夹。','1 つのアシスタントで同期できるフォルダは '+data.limits.perAssistant+' 個までです。','An assistant syncs up to '+data.limits.perAssistant+' folders.')}</p>`:addForm()):''}`}
  </main>`;
}
const typing=()=>{const el=document.activeElement;return !!el&&root.contains(el)&&['INPUT','TEXTAREA','SELECT'].includes(el.tagName);};
// While a folder is being read the page looks again every two seconds (and leaves the screen alone while someone types).
function watch(){
  clearTimeout(poll);
  if(!data?.folders.some(f=>f.state!=='idle'))return;
  poll=setTimeout(async()=>{try{const next=await api(A());if(!typing()){data=next;render();}else data.folders.forEach((f,i)=>{if(next.folders[i]?.id===f.id)f.state=next.folders[i].state;});}catch{/* shown at the next action */}watch();},2000);
}
async function browse(sub=''){
  const place=data?.locations.find(x=>x.key===add.location)||data?.locations[0];
  if(!place||!data.canConfigure){add.listing=null;return;}
  add.location=place.key;
  try{add.listing=await api(A()+'/browse?location='+encodeURIComponent(place.key)+'&sub='+encodeURIComponent(sub));}catch{add.listing=null;}
}
async function loadFolders(){data=aid?await api(A()):{available:true,canConfigure:false,locations:[],folders:[],limits:{minutes:[],perAssistant:0},encodings:[]};}
async function load(){
  assistants=(await api('/workspaces/'+tenant+'/assistants')).filter?.(a=>!a.deleted)||[];
  if(!assistants.some(a=>a.id===aid))aid=assistants[0]?.id||'';
  await loadFolders();add.listing=null;add.sub='';await browse();render();watch();
}
async function refresh(message){await loadFolders();render();watch();if(message)notice.textContent=message;}
root.addEventListener('toggle',e=>{const k=e.target.dataset?.key;if(k)e.target.open?open.add(k):open.delete(k);},true);
root.addEventListener('input',e=>{if(e.target.id==='add-sub')add.sub=e.target.value;});
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);data=null;render();await load();}
    if(e.target.id==='assistant'){aid=e.target.value;data=null;render();await load();}
    if(e.target.id==='add-location'){add.location=e.target.value;add.sub='';add.listing=null;await browse();render();}
  }catch(err){notice.textContent=err.message;}
});
root.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
  if(d.copy!==undefined){try{await navigator.clipboard.writeText(d.copy);notice.textContent=L('路径已复制','パスをコピーしました','Path copied');}catch{notice.textContent=d.copy;}return;}
  if(d.pick!==undefined){add.sub=d.pick;await browse(d.pick);render();return;}
  const act=async(run,message)=>{busy=true;try{await run();await refresh(message);}catch(err){notice.textContent=err.message;}finally{busy=false;}};
  if(d.run)return act(()=>api(A()+'/'+d.run+'/run','POST',{}),L('开始同步','同期を開始しました','Sync started'));
  if(d.recheck)return act(()=>api(A()+'/'+d.recheck+'/run','POST',{recheck:true}),L('正在重新检查','再確認しています','Checking again'));
  if(d.confirmRemoval){if(!await confirmBox(L('确认停用这些已移走文件的资料？停用后员工的助手不再用它们。','なくなったファイルの資料を停止しますか？停止すると従業員のアシスタントでは使われません。','Withdraw the documents of the files that are gone? Assistants stop using them.')))return;return act(()=>api(A()+'/'+d.confirmRemoval+'/confirm-removal','POST',{}),L('已确认，正在处理','確認しました。処理中です','Confirmed'));}
  if(d.toggle){const f=data.folders.find(x=>x.id===d.toggle);return act(()=>api(A()+'/'+f.id,'PUT',{revision:f.revision,enabled:!f.enabled}),f.enabled?L('已暂停','一時停止しました','Paused'):L('已开启','再開しました','Turned on'));}
  if(d.remove){open.has('rm:'+d.remove)?open.delete('rm:'+d.remove):open.add('rm:'+d.remove);render();return;}
  if(d.removeKeep||d.removeDelete){
    const fid=d.removeKeep||d.removeDelete,f=data.folders.find(x=>x.id===fid);
    if(d.removeDelete&&!await confirmBox(L(`从知筑删除这 ${f.counts.documents} 份资料？所有已发布版本也会立刻停止使用它们。`,`この ${f.counts.documents} 件の資料を知筑から削除しますか？公開済みのすべてのバージョンでも直ちに使われなくなります。`,`Delete ${en(f.counts.documents,'document')} from 知筑? Every published version stops using them at once.`)))return;
    open.delete('rm:'+fid);
    return act(()=>api(A()+'/'+fid+'/remove','POST',{removeDocs:!!d.removeDelete}),L('已取消同步','同期をやめました','No longer synced'));
  }
  if(d.choice){
    if(d.choice==='delete-document'&&!await confirmBox(L('从知筑删除这份资料？所有已发布版本也会立刻停止使用它。','この資料を知筑から削除しますか？公開済みのすべてのバージョンでも直ちに使われなくなります。','Delete this document from 知筑? Every published version stops using it at once.')))return;
    if(d.choice==='use-file'&&!await confirmBox(L('用文件的内容覆盖知筑里的修改？','知筑での編集をファイルの内容で上書きしますか？','Replace the edit made in 知筑 with the file’s text?')))return;
    return act(()=>api(A()+'/'+d.folder+'/files','POST',{path:d.file,choice:d.choice}),L('已处理','処理しました','Done'));
  }
});
root.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;const f=e.target,form=new FormData(f),kind=f.dataset.form;busy=true;
  try{
    const common={access:form.get('access'),classification:form.get('classification'),minutes:Number(form.get('minutes')),onRemove:form.get('onRemove'),encoding:form.get('encoding'),ocr:form.get('ocr')==='on'};
    if(kind==='create'){
      await api(A(),'POST',{...common,location:form.get('location'),sub:String(form.get('sub')||''),label:String(form.get('label')||''),recursive:form.get('recursive')==='on'});
      add.sub='';add.listing=null;await browse();await refresh(L('已添加，正在读第一遍','追加しました。最初の読み取り中です','Added; reading it for the first time'));
    }
    if(kind==='update'){
      const current=data.folders.find(x=>x.id===f.dataset.id);
      await api(A()+'/'+current.id,'PUT',{...common,revision:current.revision,label:form.get('label')});
      open.delete('set:'+current.id);await refresh(L('已保存','保存しました','Saved'));
    }
  }catch(err){notice.textContent=err.message;}finally{busy=false;}
});
(async()=>{
  try{
    render();
    const me=await api('/me');spaces=me.workspaces.filter(w=>['owner','editor'].includes(w.role));
    if(!spaces.length)throw Error(L('只有管理员和编辑者可以看资料文件夹。','資料フォルダは管理者と編集者だけが利用できます。','Only administrators and editors can see document folders.'));
    const saved=localStorage.getItem('zz_workspace'),asked=new URLSearchParams(location.search);
    tenant=spaces.some(s=>s.id===asked.get('workspace'))?asked.get('workspace'):spaces.some(s=>s.id===saved)?saved:spaces[0].id;
    aid=asked.get('assistant')||'';
    await load();
  }catch(e){failed=e.message;render();}
})();
