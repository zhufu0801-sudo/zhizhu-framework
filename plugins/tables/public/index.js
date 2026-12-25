// Page of the data-tables plugin. Same origin as the core: it calls the plugin's
// interface as the signed-in person. Everything that comes from data is escaped.
import {esc} from '/ui/primitives.js';
import {attachSheet,widths} from '/plugins/tables/sheet.js';
import {moveBar,movable} from '/plugins/tables/gantt-move.js';
import {confirmBox,promptBox} from '/ui/dialog.js';
const LANGS=['zh-CN','ja','en'],PAGE=50,MAX_FILTERS=3;
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],meta=null,current='',page=null,failure='';
let view={offset:0,sort:'',desc:false,q:'',filters:[],group:''},draft=[],draftQ='',demo=[],sync=null;
// Live: the last change seen, who else is here (and where), cells just changed by someone else, folded groups.
let liveFetch=false,liveSeq=-1,livePrint='',liveTable='',liveRun=0,others=[],flashes=new Map(),folded=new Set(),me='',fileUrls=new Map();
// The saved view being shown ('' = the plain table), the month of the calendar, the record open in the drawer.
let activeView='',calMonth='',record=null,linkRows={},dragged='';
const opened=new Set();
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#tables'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;

// The plugin answers in Chinese. Japanese and English wording for every message it can send; a test checks the list is complete.
const MESSAGES={
  '只有管理员和编辑者可以管理数据表':['データ表を管理できるのは管理者と編集者だけです','Only administrators and editors can manage data tables'],
  '没有这张数据表':['このデータ表はありません','This data table does not exist'],
  '你没有修改这张表的权限':['この表を変更する権限がありません','You are not allowed to change this table'],
  '数据表已变化，请刷新后重试':['データ表が変更されています。再読み込みしてからやり直してください','The table has changed. Reload and try again'],
  '表名应为 1–40 个字，且不含特殊字符':['表の名前は 1〜40 文字で、特殊文字を含めないでください','A table name needs 1–40 characters without special characters'],
  '已有同名的数据表':['同じ名前のデータ表があります','A table with this name already exists'],
  '数据表数量已达上限（50 张）':['データ表の数が上限（50）に達しました','The limit of 50 tables is reached'],
  '说明不能超过 200 字':['説明は 200 文字以内にしてください','The description may not exceed 200 characters'],
  '可见范围、修改范围或助手权限的取值无效':['閲覧範囲・編集範囲・アシスタント権限の値が無効です','Invalid value for who can view, who can edit or assistant access'],
  '请输入表名以确认删除':['削除するには表の名前を入力してください','Type the table name to confirm deleting it'],
  '字段名应为 1–40 个字，且不含特殊字符':['項目名は 1〜40 文字で、特殊文字を含めないでください','A field name needs 1–40 characters without special characters'],
  '已有同名的字段':['同じ名前の項目があります','A field with this name already exists'],
  '字段数量已达上限（30 个）':['項目の数が上限（30）に達しました','The limit of 30 fields is reached'],
  '字段类型无效':['項目の種類が無効です','Invalid field type'],
  '单选字段需要 1–50 个不重复的选项，每个不超过 40 字':['単一選択の項目には、重複のない選択肢が 1〜50 個（各 40 文字以内）必要です','A single-choice field needs 1–50 distinct options of at most 40 characters each'],
  '只有单选字段可以设置选项':['選択肢を設定できるのは単一選択の項目だけです','Only single-choice fields have options'],
  '没有这个字段':['この項目はありません','This field does not exist'],
  '字段顺序无效':['項目の順序が無効です','Invalid field order'],
  '记录内容应为对象':['レコードの内容が正しい形式ではありません','The record content is not in the expected form'],
  '没有这条记录':['このレコードはありません','This record does not exist'],
  '记录数量已达上限（5000 条）':['レコード数が上限（5000 件）に達しました','The limit of 5000 records is reached'],
  '一次最多修改 500 条、新增 500 条记录':['一度に変更できるのは 500 件、追加できるのは 500 件までです','At most 500 records can be changed and 500 added at once'],
  '请填写：':['入力してください：','Please fill in: '],
  '一条记录的内容过多':['1 件のレコードの内容が多すぎます','One record holds too much content'],
  '应为文字':['文字を入力してください','must be text'],
  '文字不能超过 2000 字':['2000 文字以内にしてください','may not exceed 2000 characters'],
  '含有不支持的字符':['使用できない文字が含まれています','contains unsupported characters'],
  '应为数字':['数値を入力してください','must be a number'],
  '应为日期，例如 2026-01-31':['日付を入力してください（例：2026-01-31）','must be a date, for example 2026-01-31'],
  '不在可选项里':['選択肢にありません','is not one of the options'],
  '应为是或否':['はい／いいえで指定してください','must be yes or no'],
  '筛选条件无效':['絞り込み条件が無効です','Invalid filter'],
  '筛选条件最多 5 个':['絞り込み条件は 5 個までです','At most 5 filter conditions'],
  '这个字段不支持这种筛选方式':['この項目ではこの絞り込み方法は使えません','This field does not support this kind of filter'],
  '筛选值应为数字':['絞り込みの値は数値にしてください','The filter value must be a number'],
  '筛选值应为日期，例如 2026-01-31':['絞り込みの値は日付にしてください（例：2026-01-31）','The filter value must be a date, for example 2026-01-31'],
  '筛选值应为 true 或 false':['絞り込みの値は true か false にしてください','The filter value must be true or false'],
  '搜索内容不能超过 100 字':['検索語は 100 文字以内にしてください','The search text may not exceed 100 characters'],
  '排序字段无效':['並べ替えの項目が無効です','Invalid sort field'],
  '分页参数无效':['ページ指定が無効です','Invalid paging'],
  '请选择 CSV 或 XLSX 文件':['CSV または XLSX ファイルを選んでください','Choose a CSV or XLSX file'],
  '文件不能超过 5MB':['ファイルは 5MB 以内にしてください','The file may not exceed 5 MB'],
  '文件的列数超过上限（30 列）':['ファイルの列数が上限（30 列）を超えています','The file has more than 30 columns'],
  '文件里没有和字段同名的列':['ファイルに項目と同じ名前の列がありません','No column in the file has the name of a field'],
  '导入后记录数量会超过上限（5000 条）':['取り込むとレコード数が上限（5000 件）を超えます','Importing would exceed the limit of 5000 records'],
  '数据太多，无法一次导出':['データが多すぎて一度に出力できません','Too much data to export at once'],
  '不支持这种操作':['この操作はサポートされていません','This operation is not supported'],
  '没有这个示例数据包':['このサンプルデータはありません','This sample data pack does not exist'],
  '载入后数据表数量会超过上限（50 张）':['読み込むとデータ表の数が上限（50）を超えます','Loading it would exceed the limit of 50 tables'],
  '这张表从 Excel 同步，请在 Excel 里修改后保存':['この表は Excel から同期しています。Excel で変更して保存してください','This table is synced from Excel. Change it in Excel and save'],
  '只有企业负责人可以设置 Excel 同步':['Excel 同期を設定できるのは企業の責任者だけです','Only the company owner can set up Excel sync'],
  '文件夹名应为 1–60 个字，不能含斜杠和 : * ? " < > | 等字符':['フォルダー名は 1〜60 文字で、スラッシュや : * ? " < > | などは使えません','A folder name needs 1–60 characters without slashes or : * ? " < > |'],
  '这个文件夹已被另一家企业使用，请换一个名字':['このフォルダーはほかの企業が使っています。別の名前にしてください','Another company uses this folder. Choose another name'],
  '同步间隔无效':['同期の間隔が無効です','Invalid sync interval'],
  '还没有开启 Excel 同步':['Excel 同期はまだオンになっていません','Excel sync is not switched on yet'],
  '正在同步，请稍后再试':['同期中です。しばらくしてからやり直してください','A sync is running. Try again shortly'],
  '文件里的工作表名称重复，或者和已有的数据表重名':['ファイル内のシート名が重複しているか、既存のデータ表と同じ名前です','Sheet names in the file repeat, or match an existing table'],
  '表格文件不能超过 10 MB':['表のファイルは 10 MB 以内にしてください','A spreadsheet file may not exceed 10 MB'],
  '一个文件最多 20 个工作表':['1 つのファイルのシートは 20 枚までです','At most 20 sheets per file'],
  '文件里没有数据':['ファイルにデータがありません','The file holds no data'],
  '只支持 CSV 和 XLSX':['CSV と XLSX のみ対応しています','Only CSV and XLSX are supported'],
  '文件读取失败，可能正在保存或已损坏':['ファイルを読めませんでした。保存中か、壊れている可能性があります','The file could not be read; it may be being saved or damaged'],
  '关联字段要选一张已有的数据表':['リンク項目には既存のデータ表を選んでください','A link field needs an existing table'],
  '关联的记录不存在':['リンク先のレコードがありません','The linked record does not exist'],
  '最多关联 50 条记录':['リンクできるのは 50 件までです','At most 50 linked records'],
  '附件不存在':['添付ファイルがありません','The attachment does not exist'],
  '一格最多 10 个附件':['1 つのセルの添付は 10 個までです','At most 10 attachments in a cell'],
  '公式字段由公式算出，不能直接填写':['数式の項目は計算で決まるため、直接入力できません','A formula field is worked out and cannot be filled in'],
  '汇总字段由别的表算出，不能直接填写':['集計の項目は他の表から計算されるため、直接入力できません','A rollup field is worked out from another table and cannot be filled in'],
  '汇总字段要选：哪张表、那张表里关联到这张表的字段、怎么算（计数、合计、平均、最小、最大），除了计数还要选算哪个数字字段':['集計の項目では、集計元の表、その表でこの表へリンクしている項目、計算方法（件数・合計・平均・最小・最大）を選び、件数以外は集計する数値の項目も選んでください','For a rollup, choose the table, its field linking to this table, how to count (count, sum, average, minimum, maximum) and, except for a count, the number field'],
  '汇总字段要在表建好以后再加':['集計の項目は表を作ってから追加してください','Add a rollup field once the table exists'],
  '公式无效：':['数式が無効です：','Invalid formula: '],
  '有公式字段用到这个字段，请先改公式：':['この項目を使う数式があります。先に数式を変えてください：','A formula uses this field; change it first: '],
  '附件应为 1 个不超过 5MB 的文件':['添付は 5MB 以内のファイル 1 つにしてください','An attachment is one file of at most 5 MB'],
  '这张表的附件数量已达上限（1000 个）':['この表の添付ファイル数が上限（1000）に達しました','This table has reached 1000 attachments'],
  '没有这个附件':['この添付ファイルはありません','No such attachment'],
  '视图设置无效':['ビューの設定が無効です','Invalid view settings'],
  '视图最多 20 个':['ビューは 20 個までです','At most 20 views'],
  '提醒设置无效：要选日期字段，提前 0–365 天':['お知らせの設定が無効です。日付の項目を選び、0〜365 日前を指定してください','Invalid reminder: choose a date field and 0–365 days before'],
  '提醒最多 10 个':['お知らせは 10 個までです','At most 10 reminders'],
  '字段权限只能是：所有人可改、成员只读、成员不可见':['項目の権限は「全員編集可」「メンバーは閲覧のみ」「メンバーには非表示」のいずれかです','A field permission is one of: everyone edits, members read only, hidden from members'],
  '用来显示记录名称的字段（第一个文字类字段）不能对成员隐藏':['レコード名を表示する項目（最初の文字系の項目）はメンバーに非表示にできません','The field that names a record (the first text-like field) cannot be hidden from members'],
  '这个字段只有管理员和编辑者可以修改：':['この項目は管理者と編集者だけが変更できます：','Only administrators and editors may change this field: '],
  '状态流转只能在单选字段的选项之间设：每个选项能改成哪些选项':['状態遷移ルールは単一選択の選択肢の間でだけ設定できます（各選択肢からどれに変えられるか）','A status rule links the options of a single-choice field: which option each may change to'],
  '更正要写明原因，而且只有企业管理员能更正':['訂正には理由が必要で、企業管理者だけが訂正できます','A correction needs a reason and only an administrator may make one'],
};
// What is wrong with a formula, said after “公式无效：”.
const FORMULA={
  '字段名缺少右括号 }':['項目名の閉じかっこ } がありません','a field name has no closing }'],'文字缺少结束的引号':['文字列の終わりの引用符がありません','a text has no closing quote'],'无法识别的字符：':['使えない文字があります：','unknown character: '],'缺少 ':['足りません：','missing '],'公式不完整':['数式が途中で終わっています','the formula is not complete'],'没有这个函数：':['この関数はありません：','no such function: '],'公式写法有误':['数式の書き方が正しくありません','the formula is not written correctly'],'公式是空的':['数式が空です','the formula is empty'],'公式应为 1–300 个字':['数式は 1〜300 文字にしてください','a formula has 1–300 characters'],'公式里的字段不存在：':['数式の項目がありません：','no such field: '],'公式不能引用另一个公式字段：':['別の数式項目は参照できません：','a formula cannot use another formula field: ']};
function formulaText(text){
  const i=lang==='ja'?0:1,key=Object.keys(FORMULA).find(k=>text.startsWith(k)),count=/^(.+) 的参数个数不对$/.exec(text);
  return key?FORMULA[key][i]+text.slice(key.length):count?L('',count[1]+' の引数の数が違います',count[1]+' has the wrong number of arguments'):text;
}
// Prefix messages: the plugin adds a detail after them.
for(const k of ['公式无效：','有公式字段用到这个字段，请先改公式：','请填写：','这个字段只有管理员和编辑者可以修改：'])MESSAGES[k].prefix=true;
// Messages about one cell arrive as: [第 N 条记录]“字段”：原因.
function tr(message){
  const text=String(message??'');
  if(lang==='zh-CN')return text;
  const pick=key=>MESSAGES[key]?.[lang==='ja'?0:1];
  if(pick(text))return pick(text);
  for(const key of Object.keys(MESSAGES))if(MESSAGES[key].prefix&&text.startsWith(key))return pick(key)+(key==='公式无效：'?formulaText(text.slice(key.length)):text.slice(key.length));
  // E2: a status change outside the rule.
  const flow=/^(?:第 (\d+) 条记录)?“(.+?)”不能从“(.*?)”改成“(.*?)”：(?:下一步只能是 (.+?)|“.*?”已经是最后一步)。/.exec(text);
  if(flow){const [,n,f,a,b,next]=flow;const row=n?L('',n+' 件目：','Record '+n+': '):'';
    return row+L('',`「${f}」は「${a}」から「${b}」に変更できません。${next?'次に進めるのは '+next.replace(/“|”/g,'')+' だけです':'「'+a+'」が最後の段階です'}。誤りは企業管理者が理由を書いて「訂正」してください。`,`"${f}" cannot change from "${a}" to "${b}": ${next?'it can only go to '+next.replace(/“|”/g,'"'):'"'+a+'" is the last step'}. To fix a mistake, an administrator saves it as a correction with a reason.`);}
  const m=/^(?:第 (\d+) 条记录)?(?:“([\s\S]+)”：)?([\s\S]+)$/.exec(text);
  if(m&&(m[1]||m[2])&&pick(m[3]))return (m[1]?L('',m[1]+' 件目のレコード：','Record '+m[1]+': '):'')+(m[2]?'“'+m[2]+'” ':'')+pick(m[3]);
  return text;
}
let noticeTimer;
function say(text){
  notice.textContent=text;clearTimeout(noticeTimer);
  if(text)noticeTimer=setTimeout(()=>{notice.textContent='';},6000);
}
async function api(p,method='GET',body,background=false){
  // background: asked by the page itself (live updates), not by the person: does not count as activity.
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang,...(background||liveFetch?{'X-Zhizhu-Background':'1'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(tr(v.error||String(r.status))),{raw:v.error,status:r.status});
  return v;
}
const base=()=>'/workspaces/'+tenant+'/tables';
let off=false;
const table=()=>meta?.tables.find(t=>t.id===current);
const fieldOf=id=>table()?.fields.find(f=>f.id===id);
const typeLabel=t=>({text:L('文字','テキスト','Text'),number:L('数字','数値','Number'),date:L('日期','日付','Date'),select:L('单选','単一選択','Single choice'),checkbox:L('勾选','チェック','Checkbox'),multi:L('多选','複数選択','Multiple choice'),link:L('关联其他表','他の表へのリンク','Link to another table'),file:L('附件','添付ファイル','Attachments'),formula:L('公式','数式','Formula'),rollup:L('汇总其他表','他の表から集計','Rollup from another table')})[t]||t;
const RICH=new Set(['multi','link','file','formula','rollup']);
// Worked out, never typed: formulas and rollups.
const COMPUTED=new Set(['formula','rollup']);
// 9: a field only administrators and editors may change (members see it read only).
const locked=(t,f)=>f.lock==='read'&&!t.canManage,fixed=(t,f)=>COMPUTED.has(f.type)||locked(t,f);
const fnLabel=k=>({count:L('计数','件数','Count'),sum:L('合计','合計','Sum'),avg:L('平均','平均','Average'),min:L('最小','最小','Minimum'),max:L('最大','最大','Maximum')})[k]||k;
// Where a rollup on table t can read from: each other table's link field that points to t.
const rollupSources=t=>meta.tables.filter(x=>x.id!==t.id).flatMap(x=>x.fields.filter(f=>f.type==='link'&&f.table===t.id).map(f=>({table:x,link:f})));
const rollupNumbers=(tableId)=>(meta.tables.find(x=>x.id===tableId)?.fields||[]).filter(f=>f.type==='number'||f.type==='formula');
const rollupText=(t,f)=>{const src=meta.tables.find(x=>x.id===f.table),link=src?.fields.find(x=>x.id===f.link),of=src?.fields.find(x=>x.id===f.of);return src?esc(src.name)+' · '+esc(link?.name||'?')+' · '+fnLabel(f.fn)+(of?' '+esc(of.name):''):L('来源表已删除','集計元の表は削除されています','the source table was deleted');};
const opLabel=o=>({contains:L('包含','を含む','contains'),eq:L('等于','と等しい','is'),ne:L('不等于','と等しくない','is not'),gt:L('大于','より大きい','greater than'),gte:L('大于等于','以上','at least'),lt:L('小于','より小さい','less than'),lte:L('小于等于','以下','at most'),empty:L('为空','が空','is empty'),notempty:L('不为空','が空でない','is not empty')})[o]||o;
// 'own': members see (and change) only the records they added, like answers to a form; administrators see all.
const rowLabel=v=>v==='own'?L('成员只看自己添加的记录','メンバーは自分が追加したレコードだけ','members see only their own records'):L('全部记录','すべてのレコード','all records');
const whoLabel=v=>v==='all'?L('全体成员','全メンバー','all members'):L('仅管理员和编辑者','管理者と編集者のみ','administrators and editors only');
const assistantLabel=v=>({none:L('助手不能读','アシスタントは読めません','the assistant cannot read it'),read:L('助手只能读','アシスタントは読み取りのみ','the assistant can read it'),write:L('助手可读，并可提出写入（需审批）','アシスタントは読み取りと変更の申請ができます（承認が必要）','the assistant can read it and propose changes (approval needed)')})[v];
const options=(list,selected,label=x=>x)=>list.map(x=>`<option value="${esc(x)}" ${x===selected?'selected':''}>${esc(label(x))}</option>`).join('');
const det=(key,summary,body)=>`<details data-panel="${key}" ${opened.has(key)?'open':''}><summary>${summary}</summary>${body}</details>`;
const splitOptions=text=>String(text||'').split(/[,，、\n]/).map(x=>x.trim()).filter(Boolean);

// One editable control for a field. `attrs` carries what identifies it (a cell of a record, or a form field).
function control(f,v,attrs){
  if(f.type==='checkbox')return `<input type="checkbox" ${attrs} ${v===true?'checked':''}>`;
  if(f.type==='select'){
    // A value whose option was removed later stays visible until someone changes it.
    const list=v===undefined||f.options.includes(v)?f.options:[v,...f.options];
    return `<select ${attrs}><option value=""></option>${options(list,v)}</select>`;
  }
  if(f.type==='date')return `<input type="date" ${attrs} value="${esc(v??'')}">`;
  if(f.type==='number')return `<input inputmode="decimal" ${attrs} value="${esc(v??'')}">`;
  return `<input ${attrs} value="${esc(v??'')}" maxlength="2000">`;
}
const shown=v=>v===undefined||v===null?'':v===true?'✓':Array.isArray(v)?v.join('、'):String(v);
// What a cell shows: links and attachments by their names.
const cellShown=(r,f)=>r.labels?.[f.id]?r.labels[f.id].map(x=>x.label??x.name).join('、'):shown(r.values[f.id]);
const encodingField=()=>`<label>${L('文字编码（只对 CSV 有用）','文字コード（CSV のみ）','Text encoding (CSV only)')}<select name="encoding"><option value="utf-8">UTF-8</option><option value="gbk">GBK ${L('（简体中文旧系统）','（簡体字中国語の旧システム）','(older Simplified Chinese systems)')}</option><option value="shift_jis">Shift_JIS ${L('（日文旧系统）','（日本語の旧システム）','(older Japanese systems)')}</option></select></label>`;
// Appending adds to this table only: of a workbook, the one sheet whose columns match the most fields is read.
const appendHint=()=>`<p class="muted">${L('CSV 或 Excel（.xlsx）文件，最多 5MB。记录加进这张表，不会新建表；Excel 有多个工作表时，只读列名和这张表的字段对得上最多的那一个。第一行是字段名，最多 5000 条记录、30 列。日期会变成 2026-01-31 这样的格式，公式取计算后的结果。','CSV または Excel（.xlsx）、5MB まで。レコードはこの表に追加され、新しい表は作りません。Excel に複数のシートがある場合は、列名がこの表の項目と最も多く一致するシートだけを読みます。1 行目が項目名で、5000 件・30 列まで。日付は 2026-01-31 の形式に、数式は計算結果になります。','A CSV or Excel (.xlsx) file of up to 5 MB. Records are added to this table; no table is created. Of a workbook with several sheets, only the one whose column names match the most fields of this table is read. The first row holds the field names; at most 5000 records and 30 columns. Dates become 2026-01-31, formulas give their calculated result.')}</p>`;
const fileHint=()=>`<p class="muted">${L('CSV 或 Excel（.xlsx）文件，最多 5MB。Excel 里每个有数据的工作表都会建成一张表，名字是“表名 - 工作表名”。每个工作表的第一行是字段名，最多 5000 条记录、30 列。日期会变成 2026-01-31 这样的格式，公式取计算后的结果。','CSV または Excel（.xlsx）、5MB まで。Excel はデータのあるシートごとに表になり、名前は「表の名前 - シート名」です。各シートの 1 行目が項目名で、5000 件・30 列まで。日付は 2026-01-31 の形式に、数式は計算結果になります。','A CSV or Excel (.xlsx) file of up to 5 MB. Each Excel sheet with data becomes a table named “table name - sheet name”. The first row of each sheet holds the field names; at most 5000 records and 30 columns. Dates become 2026-01-31, formulas give their calculated result.')}</p>`;

// Sample data that ships with the plugin. Its tables are created under names in the language the page is showing.
function demoForms(){
  const pick=o=>o?.[lang]||o?.['zh-CN']||'';
  return demo.map(p=>{
    const have=p.tables.filter(t=>t.exists?.[lang]).length,records=p.tables.reduce((n,t)=>n+t.rows,0),link=/^https:\/\//.test(p.source||'')?` · <a href="${esc(p.source)}" target="_blank" rel="noopener noreferrer">${L('来源','出典','Source')}</a>`:'';
    return `<form data-form="demo" data-pack="${esc(p.id)}"><h3>${L('或者载入示例数据','またはサンプルデータを読み込む','Or load sample data')}</h3><p><strong>${esc(pick(p.title))}</strong>：${esc(pick(p.description))}</p>
    <p class="muted">${L(`共 ${p.tables.length} 张表、${records} 条记录。`,`表 ${p.tables.length} 個、レコード ${records} 件。`,`${p.tables.length} tables, ${records} records. `)}${have?L(`其中 ${have} 张已经有了，会跳过。`,`うち ${have} 個は既にあるため飛ばします。`,`${have} of them exist already and are skipped. `):''}${L('许可：','ライセンス：','License: ')}${esc(p.license)}${L('，','、',', ')}${esc(p.copyright)}${link}</p><button ${have===p.tables.length?'disabled':''}>${L('载入示例数据','サンプルデータを読み込む','Load sample data')}</button></form>`;
  }).join('');
}

// ---- Excel folder sync ----
const when=v=>v?new Date(v).toLocaleString(lang):'';
function syncedNote(x){
  const from=esc(x.file)+(x.sheet?' / '+esc(x.sheet):'');
  return `<p class="synced-note">${L(`这张表从 Excel 同步（${from}），只能在 Excel 里修改。`,`この表は Excel（${from}）から同期しています。変更は Excel で行ってください。`,`This table is synced from Excel (${from}); change it in Excel.`)}${x.synced?' '+L('最后同步：','最終同期：','Last synced: ')+esc(when(x.synced)):''}${x.missing?`<br><strong>${L('源文件或工作表已不在同步文件夹里，表里是最后一次同步的数据。','元のファイルまたはシートが同期フォルダーにありません。表の内容は最後に同期したものです。','The source file or sheet is no longer in the sync folder; the table keeps the last synced data.')}</strong>`:''}${x.error?`<br><span class="form-error">${esc(tr(x.error))}</span>`:''}</p>`;
}
function syncPanel(){
  if(!sync)return '';
  const owner=spaces.find(s=>s.id===tenant)?.role==='owner',suggested=sync.folder||(spaces.find(s=>s.id===tenant)?.name||'').replace(/[\\/:*?"<>|]/g,'').trim().slice(0,60);
  const files=sync.files.map(f=>`<tr><td>${esc(f.file)}${f.sheet?' / '+esc(f.sheet):''}</td><td>${esc(f.table)||'—'}</td><td>${f.table?f.rows:''}</td><td>${esc(when(f.synced))}</td><td>${f.error?`<span class="form-error">${esc(tr(f.error))}</span>`:f.missing?L('文件已移走','ファイルがありません','File removed'):L('正常','正常','OK')}</td></tr>`).join('');
  const status=sync.enabled?`<p class="muted">${L('同步文件夹：','同期フォルダー：','Sync folder: ')}<code>${esc(sync.path)}</code>${sync.lastRun?' · '+L('上次检查：','前回の確認：','Last check: ')+esc(when(sync.lastRun)):''}${sync.running?' · '+L('正在同步…','同期中…','Syncing…'):''}</p>${sync.lastError?`<p class="form-error">${esc(tr(sync.lastError))}</p>`:''}`:`<p class="muted">${L('还没有开启。','まだオンになっていません。','Not switched on yet.')}</p>`;
  const form=owner?`<form data-form="sync"><div class="grid"><label>${L('文件夹名','フォルダー名','Folder name')}<input name="folder" value="${esc(suggested)}" required maxlength="60"></label><label>${L('检查间隔','確認の間隔','Check every')}<select name="minutes">${[1,5,15,60].map(m=>`<option value="${m}" ${m===sync.minutes?'selected':''}>${L(m+' 分钟',m+' 分',m+' min')}</option>`).join('')}</select></label><label class="check"><input type="checkbox" name="enabled" ${sync.enabled||!sync.revision?'checked':''}>${L('开启同步','同期をオンにする','Sync on')}</label></div><button class="primary">${L('保存','保存','Save')}</button>${sync.enabled?`<button type="button" data-action="sync-now">${L('立即同步','今すぐ同期','Sync now')}</button>`:''}</form>`:`<p class="muted">${L('只有企业负责人可以修改同步设置。','同期の設定を変更できるのは企業の責任者だけです。','Only the company owner can change the sync settings.')}</p>`;
  return det('sync',L('Excel 文件夹同步','Excel フォルダー同期','Excel folder sync'),`<p class="muted">${L(`把 Excel（.xlsx）或 CSV 文件放进服务器上的同步文件夹，每个工作表会自动变成一张只读的数据表。文件改动并保存后，到了检查时间就用新内容整个替换那张表；文件移走后，表会留下最后一次的数据。同步文件夹在 <code>${esc(sync.root)}</code> 里，每家企业用其中一个子文件夹。`,`Excel（.xlsx）や CSV をサーバーの同期フォルダーに置くと、シートごとに読み取り専用のデータ表になります。ファイルを変更して保存すると、次の確認時に表の内容が新しいものに置き換わります。ファイルを移動しても、表には最後のデータが残ります。同期フォルダーは <code>${esc(sync.root)}</code> の中にあり、企業ごとにサブフォルダーを 1 つ使います。`,`Put Excel (.xlsx) or CSV files into the sync folder on the server and each sheet becomes a read-only data table. When a file is changed and saved, the next check replaces the table's contents; a removed file leaves its table with the last data. The sync folders live in <code>${esc(sync.root)}</code>, one sub-folder per company.`)}</p>${status}${files?`<div class="scroll"><table class="data"><thead><tr><th>${L('文件 / 工作表','ファイル / シート','File / sheet')}</th><th>${L('数据表','データ表','Table')}</th><th>${L('记录','件数','Records')}</th><th>${L('同步时间','同期日時','Synced')}</th><th>${L('状态','状態','Status')}</th></tr></thead><tbody>${files}</tbody></table></div>`:''}${form}`);
}
// No table yet: the ways to start, side by side, instead of an empty page.
function emptyState(){
  if(!meta.canManage)return `<p>${L('还没有数据表。需要管理员或编辑者先建表。','データ表はまだありません。管理者または編集者が先に表を作成する必要があります。','There are no data tables yet. An administrator or editor has to create one first.')}</p>`;
  const owner=spaces.find(s=>s.id===tenant)?.role==='owner';
  const card=(href,title,text,attrs='')=>`<a class="start-card" href="${href}" ${attrs}><b>${title}</b><span class="muted">${text}</span></a>`;
  return `<p>${L('还没有数据表。从下面任选一种开始：','データ表はまだありません。次のどれかから始めます：','No data tables yet. Start with any of these:')}</p><div class="start-cards">
    ${owner?card('/start#sample',L('先看示例','サンプルを見る','See a sample'),L('放入几张虚构的表和流程，看完一键清除。','架空の表とフローを入れ、見終わったらまとめて削除できます。','Adds a few invented tables and flows; clear them in one click.')):''}
    ${card('#new',L('导入 Excel 或 CSV','Excel・CSV を取り込む','Import Excel or CSV'),L('一个文件就是一张表，第一行当字段名。','1 ファイルが 1 つの表になり、1 行目が項目名になります。','One file becomes one table; the first row gives the field names.'),'data-action="show-new"')}
    ${card('#new',L('建一张空表','空の表を作る','Create an empty table'),L('起个名字，再一个个加字段。','名前を付けて、項目を順に追加します。','Name it, then add fields one by one.'),'data-action="show-new"')}
    ${card('/start#try',L('用一句话描述','一文で伝える','Describe it in a sentence'),L('例如“客户表，带等级和跟进日期，到期提醒我”，AI 起草，你确认后才建。','例：「ランクとフォロー日付付きの顧客表、期日に通知」。AI が下書きし、確認後に作成します。','e.g. “customers with a grade and a follow-up date, remind me when due”; the AI drafts, you confirm.'))}
  </div>`;
}
function newPanel(){
  return det('new',L('新建数据表','データ表を作成','New data table'),`
  <form data-form="create"><div class="grid"><label>${L('表名','表の名前','Table name')}<input name="name" required maxlength="40"></label><label>${L('说明（可不填）','説明（任意）','Description (optional)')}<input name="description" maxlength="200"></label><label>${L('谁能添加和修改记录','レコードを追加・変更できる人','Who can add and change records')}<select name="editAccess">${options(['admin','all'],'admin',whoLabel)}</select></label><label>${L('成员看到的记录','メンバーに見えるレコード','Records members see')}<select name="rowAccess">${options(['all','own'],'all',rowLabel)}</select></label></div><p class="muted small">${L('员工要录入（订单、报修、请假等）就选“全体成员”；请假这类各人的事再选“只看自己添加的”。以后可以在表的设置里改。','従業員が入力する表（受注、修理依頼、休暇など）は「全メンバー」を、休暇のように各自のものは「自分が追加したレコードだけ」を選びます。あとで表の設定で変えられます。','For tables employees fill in (orders, repair requests, leave), choose "all members"; for personal things like leave, also choose "only their own". You can change this later in the table settings.')}</p><button class="primary">${L('创建空表','空の表を作成','Create an empty table')}</button></form>
  <form data-form="import-new"><h3>${L('或者从文件新建','またはファイルから作成','Or create one from a file')}</h3><div class="grid"><label>${L('表名','表の名前','Table name')}<input name="name" required maxlength="40"></label><label>${L('文件','ファイル','File')}<input type="file" name="file" accept=".csv,.xlsx" required></label></div>${encodingField()}${fileHint()}<button>${L('导入并建表','取り込んで作成','Import and create')}</button></form>${demoForms()}`);
}
function filterForm(t){
  const rows=draft.map((c,i)=>{
    const f=fieldOf(c.field)||t.fields[0],ops=meta.operators[f.type],needsValue=!['empty','notempty'].includes(c.op);
    const value=!needsValue?'':f.type==='checkbox'?`<select data-draft="value" data-i="${i}" aria-label="${L('比较值','比較値','Value')}">${options(['true','false'],c.value||'true',x=>x==='true'?L('已勾选','チェックあり','ticked'):L('未勾选','チェックなし','not ticked'))}</select>`
      :f.type==='select'?`<select data-draft="value" data-i="${i}" aria-label="${L('比较值','比較値','Value')}"><option value=""></option>${options(f.options,c.value)}</select>`
      :`<input data-draft="value" data-i="${i}" ${f.type==='date'?'type="date"':''} value="${esc(c.value)}" aria-label="${L('比较值','比較値','Value')}">`;
    return `<div class="row"><select data-draft="field" data-i="${i}" aria-label="${L('字段','項目','Field')}">${t.fields.map(x=>`<option value="${esc(x.id)}" ${x.id===f.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select><select data-draft="op" data-i="${i}" aria-label="${L('比较方式','比較方法','Comparison')}">${options(ops,c.op,opLabel)}</select>${value}<button type="button" class="small" data-action="remove-filter" data-i="${i}" aria-label="${L('去掉这个条件','この条件を外す','Remove this condition')}">×</button></div>`;
  }).join('');
  const groupable=t.fields.filter(f=>GROUPABLE.includes(f.type)),k=currentView()?.kind;
  const groupPick=(!k||k==='grid')&&groupable.length?`<label>${L('分组','グループ','Group by')}<select data-action-change="group"><option value="">${L('不分组','グループなし','No grouping')}</option>${groupable.map(f=>`<option value="${esc(f.id)}" ${view.group===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>`:'';
  return `<form data-form="filter" class="filter"><div class="row"><label>${L('搜索','検索','Search')}<input name="q" value="${esc(draftQ)}" maxlength="100" placeholder="${L('在所有字段里找','すべての項目から探す','Look in every field')}"></label>${groupPick}</div>${rows}
  <div class="row"><button type="button" data-action="add-filter" ${draft.length>=MAX_FILTERS||!t.fields.length?'disabled':''}>${L('添加筛选条件','絞り込み条件を追加','Add a filter')}</button><button class="primary">${L('应用','適用','Apply')}</button><button type="button" data-action="clear-filter">${L('清除','クリア','Clear')}</button><button type="button" data-action="refresh">${L('刷新','再読み込み','Reload')}</button><button type="button" data-action="export">${L('导出 CSV','CSV 出力','Export CSV')}</button></div></form>`;
}
// Field types a table can be grouped by (the same list as the plugin's).
const GROUPABLE=['select','checkbox','text','number','date','link','multi'];
const wide=()=>['board','calendar','gallery','gantt'].includes(currentView()?.kind)||!!view.group;
// Cells the person can type into in the table; the others show their value.
const editable=(t,f)=>t.canEdit&&!RICH.has(f.type)&&!locked(t,f);
const stored=(f,v)=>f.type==='checkbox'?String(v===true):String(v??'');
function cellHtml(t,r,f){
  const key=r.id+':'+f.id,who=others.filter(o=>o.row===r.id&&o.field===f.id).map(o=>o.name),cls=[who.length?'here':'',flashes.has(key)?'flash':''].filter(Boolean).join(' ');
  const mark=who.length?` data-who="${esc(who.join('、'))}" title="${esc(L(who.join('、')+' 正在这里',who.join('、')+' が編集中',who.join(', ')+' is here'))}"`:'';
  return editable(t,f)?`<td class="${cls}"${mark}>${control(f,r.values[f.id],`data-cell data-row="${esc(r.id)}" data-field="${esc(f.id)}" data-stored="${esc(stored(f,r.values[f.id]))}" aria-label="${esc(f.name)} · ${r.no}"`)}</td>`:`<td class="plain ${cls}"${mark}>${esc(cellShown(r,f))}</td>`;
}
function rowHtml(t,r,fields){
  const someone=others.some(o=>o.row===r.id);
  return `<tr data-rowid="${esc(r.id)}"${someone?' class="here-row"':''}><td class="no"><button class="link-like" data-action="record" data-id="${esc(r.id)}" title="${L('打开这条记录（全部字段和修改历史）','このレコードを開く（全項目と変更履歴）','Open this record (all fields and history)')}">${r.no}</button></td>${fields.map((f,i)=>cellHtml(t,r,f).replace('<td class="','<td class="'+(i===0?'first ':''))).join('')}${t.canEdit?`<td><button class="small" data-action="delete-row" data-id="${esc(r.id)}">${L('删除','削除','Delete')}</button></td>`:''}</tr>`;
}
// Grouped by one field: a heading row with the value and the count; a click folds the group.
function groups(t,rows){
  const f=fieldOf(view.group);if(!f)return [['',rows]];
  const out=new Map();
  for(const r of rows){const k=cellShown(r,f);if(!out.has(k))out.set(k,[]);out.get(k).push(r);}
  const order=f.type==='select'?['',...f.options]:null;
  return [...out.entries()].sort(([a],[b])=>order?order.indexOf(a)-order.indexOf(b):a===''?1:b===''?-1:a.localeCompare(b,lang,{numeric:true}));
}
function grid(t){
  const rows=page?.rows||[],fields=visible(t),cols=fields.length+1+(t.canEdit?1:0),w=widths(t.id);
  const width=f=>w[f.id]?` style="width:${w[f.id]}px;min-width:${w[f.id]}px;max-width:${w[f.id]}px"`:'';
  const head=`<th class="no">${L('编号','番号','No.')}</th>`+fields.map((f,i)=>`<th${width(f)}${i===0?' class="first"':''}><button class="sort" data-action="sort" data-field="${esc(f.id)}" title="${L('点一下排序','クリックで並べ替え','Click to sort')}">${esc(f.name)}${view.sort===f.id?(view.desc?' ▼':' ▲'):''}</button><span class="grip" data-grip="${esc(f.id)}" title="${L('拖动调整列宽','ドラッグで列幅を変更','Drag to set the width')}"></span></th>`).join('')+(t.canEdit?'<th></th>':'');
  const g=view.group?groups(t,rows):null;
  const body=g?g.map(([k,list])=>`<tr class="group"><td colspan="${cols}"><button class="link-like" data-action="fold" data-key="${esc(k)}">${folded.has(k)?'▸':'▾'} <b>${esc(k||L('（空）','（空）','(empty)'))}</b> <span class="muted">${list.length}</span></button></td></tr>${folded.has(k)?'':list.map(r=>rowHtml(t,r,fields)).join('')}`).join(''):rows.map(r=>rowHtml(t,r,fields)).join('');
  const empty=`<tr><td class="plain" colspan="${cols}">${page?.total?L('没有符合条件的记录。','条件に合うレコードはありません。','No record matches.'):L('还没有记录。','レコードはまだありません。','No records yet.')}</td></tr>`;
  const from=page?.matched?page.offset+1:0,to=page?page.offset+rows.length:0;
  const add=t.canEdit?`<button class="small" data-action="new-row">${L('＋ 新的一行','＋ 新しい行','＋ New row')}</button>`:'';
  const hint=t.canEdit?`<span class="muted small">${L('方向键和回车在格子间移动；按住 Shift 选一片格子，可以复制；从 Excel 复制一片粘贴进来，会一次填好（多出的行会新建）。','矢印キーと Enter でセル間を移動。Shift を押したまま範囲を選んでコピーできます。Excel からコピーした範囲を貼り付けると一度に入力されます（足りない行は追加）。','Arrow keys and Enter move between cells; hold Shift to select a block and copy it; paste a block copied from Excel to fill it in at once (extra rows are added).')}</span>`:t.source?'':`<span class="muted small">${L('这张表只有管理员和编辑者能添加和修改记录；需要你来录入的话，请管理员在表的设置里把“谁能改记录”改成全体成员。','この表にレコードを追加・変更できるのは管理者と編集者だけです。入力が必要なら、管理者に表の設定で「レコードを変更できる人」を全メンバーにしてもらってください。','Only administrators and editors can add and change records here; if you need to enter records, ask an administrator to set "who can change records" to all members in the table settings.')}</span>`;
  return `<div class="scroll sheet"><table class="data"><thead><tr>${head}</tr></thead><tbody>${body||empty}</tbody></table></div>
  <div class="row pager"><span>${add} ${hint}</span>${view.group?`<span class="muted">${L(`共 ${page?.matched??0} 条`,`${page?.matched??0} 件`,`${page?.matched??0} records`)}</span>`:`<span class="muted">${L(`第 ${from}–${to} 条，符合条件 ${page?.matched??0} 条，共 ${page?.total??0} 条`,`${from}–${to} 件目／該当 ${page?.matched??0} 件／全 ${page?.total??0} 件`,`${from}–${to} of ${page?.matched??0} matching, ${page?.total??0} in all`)}</span><span><button class="small" data-action="prev" ${page&&page.offset>0?'':'disabled'}>${L('上一页','前へ','Previous')}</button> <button class="small" data-action="next" ${page&&page.offset+rows.length<page.matched?'':'disabled'}>${L('下一页','次へ','Next')}</button></span>`}</div>`
}
const PICTURE=/^image\/(png|jpeg|gif|webp|bmp|avif)$/;
// Cards with a picture: the first image of the chosen attachment field.
function gallery(t,v){
  const rows=page?.rows||[],cover=fieldOf(v.cover),fields=visible(t).filter(f=>f.id!==v.cover&&f.type!=='file');
  if(!rows.length)return `<p class="muted">${L('没有符合条件的记录。','条件に合うレコードはありません。','No record matches.')}</p>`;
  return `<div class="gallery">${rows.map(r=>{const img=cover&&(r.labels?.[cover.id]||[]).find(x=>PICTURE.test(x.type||''));
    return `<button class="gcard" data-action="record" data-id="${esc(r.id)}">${cover?`<span class="cover">${img?`<img alt="" data-file="${esc(img.id)}" ${fileUrls.has(img.id)?`src="${fileUrls.get(img.id)}"`:''}>`:`<span class="muted small">${L('没有图片','画像なし','No picture')}</span>`}</span>`:''}<b>${esc(titleOf(t,r))}</b>${fields.slice(1,5).filter(f=>r.values[f.id]!==undefined).map(f=>`<span class="small"><span class="muted">${esc(f.name)}</span> ${esc(cellShown(r,f))}</span>`).join('')}</button>`;}).join('')}</div>`;
}
async function loadPictures(){
  for(const img of root.querySelectorAll('img[data-file]:not([src])')){
    const id=img.dataset.file;
    try{
      if(!fileUrls.has(id)){const f=await api(`${base()}/${current}/files/${id}`);if(!PICTURE.test(f.type))continue;fileUrls.set(id,`data:${f.type};base64,${f.base64}`);} // the page allows data: pictures, not blob:
      for(const x of root.querySelectorAll(`img[data-file="${CSS.escape(id)}"]`))x.src=fileUrls.get(id);
    }catch{}
  }
}
// A form for adding records: the fields of the view, the required ones marked, a link people can open.
function formView(t,v){
  const fields=visible(t).filter(f=>!fixed(t,f)),req=new Set(v.required||[]);
  if(!t.canEdit)return `<p class="muted">${L('你没有往这张表添加记录的权限。','この表にレコードを追加する権限がありません。','You may not add records to this table.')}</p>`;
  // A1: a form opened from one sentence comes with what the sentence said already filled in (nothing is saved yet).
  const empty={values:formFill||{}};
  return `${formFill?`<p class="filled-note">${L('已按你说的话填好一部分，请核对后提交。','言われた内容で一部を記入しました。確認して送信してください。','Filled in from what you said: check it, then submit.')}</p>`:''}<form data-form="form-view" class="form-view">${v.note?`<p>${esc(v.note)}</p>`:''}${fields.map(f=>`<label ${f.type==='checkbox'?'class="check"':''}>${f.type==='checkbox'?recordControl(t,f,empty)+esc(f.name):`<span>${esc(f.name)}${req.has(f.id)?' <b class="req">*</b>':''}</span>${recordControl(t,f,empty)}`}</label>`).join('')}
  <div class="row"><button class="primary">${L('提交','送信','Submit')}</button><button type="button" data-action="form-link">${L('复制这个表单的链接','このフォームのリンクをコピー','Copy the link to this form')}</button></div>
  <p class="muted small">${L('打开链接的人要登录知筑，并且能往这张表添加记录。','リンクを開く人は知筑にログインし、この表にレコードを追加できる必要があります。','Whoever opens the link signs in to 知筑 and must be allowed to add records to this table.')}</p></form>${publicBox(t,v)}`;
}
// 9: a public link for this form (administrators and editors turn it on). Anyone with the link may add a record
// without signing in; turning it off makes the link stop working.
const publicLink=v=>location.origin+'/plugins/tables/form.html#'+tenant+'.'+v.public;
function publicBox(t,v){
  if(!t.canManage)return '';
  return `<div class="public-box">${v.public?`<p><strong>${L('已公开：不登录也能填写','公開中：ログインなしで入力できます','Public: anyone with the link can fill it in')}</strong></p><div class="row"><input readonly value="${esc(publicLink(v))}" aria-label="${L('公开链接','公開リンク','Public link')}"><button type="button" data-action="public-copy">${L('复制','コピー','Copy')}</button><button type="button" class="danger" data-action="public-off">${L('停止公开','公開を停止','Stop sharing')}</button></div><p class="muted small">${L('提交的记录以“公开表单”的名义写入，有修改历史，可以用流程通知负责人。只显示成员能填的字段；每个链接 10 分钟最多 20 条、每天最多 300 条。','送信されたレコードは「公開フォーム」名義で記録され、変更履歴が残ります。フローで担当者に通知できます。メンバーが入力できる項目だけを表示し、1 リンクあたり 10 分 20 件・1 日 300 件までです。','Records are added as "Public form", with history; a flow can tell someone. Only fields members may fill are shown; at most 20 per 10 minutes and 300 a day per link.')}</p>`:`<button type="button" data-action="public-on">${L('公开这个表单（不登录也能填）','このフォームを公開（ログイン不要）','Make this form public (no sign-in)')}</button>`}</div>`;
}
function formValues(t,form,fields){
  const values={};
  for(const f of fields){
    if(fixed(t,f)||f.type==='file')continue;
    if(f.type==='checkbox'){values[f.id]=form.elements[f.id].checked;continue;}
    if(f.type==='multi'){values[f.id]=[...form.querySelectorAll(`[name="${CSS.escape(f.id)}"]:checked`)].map(x=>x.value);continue;}
    if(f.type==='link'){values[f.id]=[...form.elements[f.id].selectedOptions].map(x=>x.value);continue;}
    values[f.id]=form.elements[f.id].value;
  }
  return values;
}
// Who else has this table open, by name.
function hereBar(){
  if(!others.length)return '';
  const names=[...new Set(others.map(o=>o.name).filter(Boolean))];
  return `<p class="here-bar small">${names.map(n=>`<span class="who">${esc(n)}</span>`).join('')}<span class="muted">${L(' 也在看这张表',' も表示中',' also here')}</span></p>`;
}
// What follows the filters: the table, the board, the calendar, the cards or the form. Live changes redraw only this.
function viewContent(t){
  const k=currentView()?.kind;
  return hereBar()+(k==='board'?board(t,currentView()):k==='calendar'?calendar(t,currentView()):k==='gallery'?gallery(t,currentView()):k==='gantt'?gantt(t,currentView()):k==='form'?formView(t,currentView()):grid(t));
}
function fieldsPanel(t){
  const list=t.fields.map((f,i)=>`<div class="field-row"><form data-form="field" data-id="${esc(f.id)}" class="row"><input name="name" value="${esc(f.name)}" required maxlength="40" aria-label="${L('字段名','項目名','Field name')}"><span class="muted kind">${typeLabel(f.type)}</span><select name="lock" aria-label="${L('成员的权限','メンバーの権限','What members may do')}">${[['',L('成员可改','メンバーも編集可','Members may edit')],['read',L('成员只读 🔒','メンバーは閲覧のみ 🔒','Members read only 🔒')],['hide',L('成员看不到 👁','メンバーには非表示 👁','Hidden from members 👁')]].map(([k,n])=>`<option value="${k}" ${(f.lock||'')===k?'selected':''}>${n}</option>`).join('')}</select>${f.type==='select'||f.type==='multi'?`<input name="options" value="${esc(f.options.join('、'))}" aria-label="${L('选项','選択肢','Options')}">`:''}${f.type==='formula'?`<input name="expr" value="${esc(f.expr)}" aria-label="${L('公式','数式','Formula')}">`:''}${f.type==='rollup'?`<span class="muted small">${rollupText(t,f)}</span>${(t.closedRollups||[]).includes(f.id)?`<span class="form-error small">${L('现在不显示数字：来源表比这张表更封闭（这张表全员可看时，来源表也要全员可看、且不是“成员只看自己的”；这张表给助手读时，来源表也要给助手读）。','いまは数値を表示しません：集計元の表がこの表より閉じています（この表を全員が見られるなら、集計元も全員が見られ「自分のレコードだけ」でないこと。この表をアシスタントが読めるなら、集計元も読めること）。','No figures for now: the source table is more closed than this one (if everyone sees this table, everyone must see the source and not only their own records; if the assistant reads this table, it must read the source too).')}</span>`:''}`:''}${f.type==='link'?`<span class="muted">→ ${esc(t.targets?.[f.id]||'')}</span>`:''}<button class="small">${L('保存','保存','Save')}</button><button type="button" class="small" data-action="move-field" data-id="${esc(f.id)}" data-move="-1" ${i?'':'disabled'} aria-label="${L('前移','前へ','Move earlier')}">←</button><button type="button" class="small" data-action="move-field" data-id="${esc(f.id)}" data-move="1" ${i<t.fields.length-1?'':'disabled'} aria-label="${L('后移','後ろへ','Move later')}">→</button><button type="button" class="small" data-action="delete-field" data-id="${esc(f.id)}">${L('删除','削除','Delete')}</button></form>${f.type==='select'&&f.options.length>1?flowEditor(f):''}</div>`).join('');
  return det('fields',L('字段','項目','Fields')+` (${t.fields.length})`,`${list||`<p class="muted">${L('这张表还没有字段。','この表にはまだ項目がありません。','This table has no fields yet.')}</p>`}
  <form data-form="add-field"><h3>${L('添加字段','項目を追加','Add a field')}</h3><div class="row"><label>${L('字段名','項目名','Field name')}<input name="name" required maxlength="40"></label><label>${L('类型（建好后不能改）','種類（作成後は変更不可）','Type (cannot be changed later)')}<select name="type">${options(meta.types,'text',typeLabel)}</select></label><label data-options hidden>${L('选项，用顿号或逗号分开','選択肢（読点またはカンマで区切る）','Options, separated by commas')}<input name="options"></label><label data-link hidden>${L('关联到哪张表','リンク先の表','Table to link to')}<select name="table">${meta.tables.filter(x=>x.id!==t.id).map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label data-expr hidden>${L('公式，例如 {单价} * {数量}、DAYS({交期}, TODAY())','数式（例：{単価} * {数量}、DAYS({納期}, TODAY())）','Formula, e.g. {Price} * {Qty}, DAYS({Due}, TODAY())')}<input name="expr" maxlength="300"></label>${(()=>{const src=rollupSources(t);return `<label data-rollup hidden>${L('从哪张表汇总（那张表里关联到这张表的字段）','集計元（この表へリンクしている項目）','Roll up from (a link to this table)')}<select name="rollupSource">${src.map(x=>`<option value="${esc(x.table.id+'|'+x.link.id)}">${esc(x.table.name)} · ${esc(x.link.name)}</option>`).join('')||`<option value="">${L('还没有别的表关联到这张表','この表へリンクしている表がまだありません','No other table links to this one yet')}</option>`}</select></label><label data-rollup hidden>${L('怎么算','計算方法','How')}<select name="fn">${['count','sum','avg','min','max'].map(k=>`<option value="${k}">${fnLabel(k)}</option>`).join('')}</select></label><label data-rollup hidden>${L('算哪个数字字段（计数不用选）','集計する数値の項目（件数では不要）','Number field (not for count)')}<select name="of"><option value=""></option>${src[0]?rollupNumbers(src[0].table.id).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join(''):''}</select></label>`;})()}</div><button class="primary">${L('添加','追加','Add')}</button></form>
  <p class="muted">${L('删除字段会同时删除这一列的全部内容，不能恢复。','項目を削除すると、その列の内容もすべて削除され、元に戻せません。','Deleting a field also deletes everything in that column. This cannot be undone.')}</p>`);
}
// E2: which choice may follow which, for a status field. Rows: from; columns: to.
function flowEditor(f){
  const flow=f.flow||{},count=Object.values(flow).reduce((n,x)=>n+x.length,0);
  return `<details class="flow-editor"><summary>${L('状态流转规则','状態遷移ルール','Status rule')}${count?` · ${L('已设定','設定済み','on')}`:` · ${L('未设定（可以随便改）','未設定（自由に変更可）','off (any change allowed)')}`}</summary>
  <p class="muted small">${L('勾上的才允许：从左边的状态改成上面的状态。不管是页面、粘贴、流程、助手还是数据同步，都按这里检查；新记录第一次填写不限。录错了由企业管理员“更正”并写明原因。','チェックした変更だけを許可します（左の状態から上の状態へ）。画面・貼り付け・フロー・アシスタント・データ同期のどこからでも同じルールで確認します。新しいレコードの最初の入力は自由です。誤りは企業管理者が理由を書いて「訂正」します。','Only ticked changes are allowed (from the state on the left to the one on top), whether from the page, a paste, a flow, the assistant or data sync. The first value of a new record is free. Mistakes are fixed by an administrator\'s correction with a reason.')}</p>
  <form data-form="flow" data-id="${esc(f.id)}"><div class="flow-grid" style="grid-template-columns:auto repeat(${f.options.length},minmax(40px,1fr))"><span></span>${f.options.map(o=>`<span class="to">${esc(o)}</span>`).join('')}
  ${f.options.map(from=>`<span class="from">${esc(from)} →</span>${f.options.map(to=>from===to?'<span class="self">—</span>':`<label class="cell"><input type="checkbox" name="${esc('to:'+from)}" value="${esc(to)}" ${(flow[from]||[]).includes(to)?'checked':''} aria-label="${esc(from+' → '+to)}"></label>`).join('')}`).join('')}</div>
  <div class="row"><button type="button" class="small" data-action="flow-sequence" data-id="${esc(f.id)}">${L('按选项顺序：每次只能到下一步','選択肢の順：次の段階だけ','In option order: next step only')}</button><button class="small primary">${L('保存规则','ルールを保存','Save rule')}</button>${count?`<button type="button" class="small" data-action="flow-clear" data-id="${esc(f.id)}">${L('取消规则','ルールを解除','Remove rule')}</button>`:''}</div></form></details>`;
}
// C2: AI 列 — a text field the model fills from other fields. Values are written as the person who pressed the button.
let aiCols=[];
function aiPanel(t){
  const texts=t.fields.filter(f=>f.type==='text');
  if(!texts.length)return '';
  const rows=aiCols.map(c=>{const f=fieldOf(c.field);return f?`<div class="ai-col"><strong>${esc(f.name)}</strong><span class="muted">${esc(c.prompt)}</span><div class="row"><button type="button" data-action="ai-fill" data-id="${esc(f.id)}">${L('填空白格（每次最多 20 行）','空欄を埋める（1 回 20 行まで）','Fill empty cells (20 rows a time)')}</button><button type="button" class="danger quiet" data-action="ai-drop" data-id="${esc(f.id)}">${L('取消 AI 列','AI 列を解除','Stop being an AI column')}</button></div></div>`:''}).join('');
  return det('ai',L('AI 列','AI 列','AI columns')+(aiCols.length?` (${aiCols.length})`:''),`<p class="muted">${L('让 AI 根据同一行的其他字段填写一列文字，例如根据{备注}判断紧急程度。填好的内容是普通文字，任何人都可以改；只填空白格，不覆盖已有内容。','同じ行のほかの項目から AI が文字の列を埋めます（例：{備考}から緊急度を判定）。入った内容は普通の文字で、誰でも直せます。空欄だけを埋め、既存の内容は上書きしません。','AI fills a text column from the other fields of the same row (e.g. judge urgency from {Notes}). The values are ordinary text anyone may correct; only empty cells are filled.')}</p>${rows||`<p class="muted">${L('还没有 AI 列。','AI 列はまだありません。','No AI columns yet.')}</p>`}
  <form data-form="ai-column"><div class="row"><label>${L('要填的文字字段','埋める文字項目','Text field to fill')}<select name="field">${texts.map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></label></div><label>${L('提示（用 {字段名} 引用同一行的值）','指示（{項目名} で同じ行の値を参照）','Prompt ({Field name} uses the value in the same row)')}<textarea name="prompt" required maxlength="1000" rows="2" placeholder="${esc(L('根据{备注}，用一个词写出紧急程度：高/中/低','{備考}から緊急度を一語で：高/中/低','From {Notes}, give the urgency in one word: high/medium/low'))}"></textarea></label><button>${L('保存 AI 列','AI 列を保存','Save AI column')}</button></form>`);
}
function settingsPanel(t){
  return det('settings',L('表设置','表の設定','Table settings'),`<form data-form="settings"><div class="grid"><label>${L('表名','表の名前','Table name')}<input name="name" value="${esc(t.name)}" required maxlength="40"></label><label>${L('说明','説明','Description')}<input name="description" value="${esc(t.description)}" maxlength="200"></label>
  <label>${L('谁能看','閲覧できる人','Who can view')}<select name="viewAccess">${options(['all','admin'],t.viewAccess,whoLabel)}</select></label><label>${L('谁能改记录','レコードを変更できる人','Who can change records')}<select name="editAccess">${options(['all','admin'],t.editAccess,whoLabel)}</select></label><label>${L('成员看到的记录','メンバーに見えるレコード','Records members see')}<select name="rowAccess">${options(['all','own'],t.rowAccess||'all',rowLabel)}</select></label>
  <label>${L('助手','アシスタント','Assistant')}<select name="assistant">${options(['none','read','write'],t.assistant,assistantLabel)}</select></label></div>
  <p class="muted">${L('助手读到的内容是否可以发往云端模型，由企业管理员在“插件”页面决定。','アシスタントが読んだ内容をクラウドのモデルに送ってよいかは、企業管理者が「プラグイン」ページで決めます。','Whether what the assistant reads may go to a cloud model is decided by the company administrator on the Plugins page.')}</p><button class="primary">${L('保存设置','設定を保存','Save settings')}</button></form>
  <form data-form="delete-table"><h3>${L('删除这张表','この表を削除','Delete this table')}</h3><p class="muted">${L('表和里面的全部记录都会删除，不能恢复。请输入表名确认。','表とすべてのレコードが削除され、元に戻せません。確認のため表の名前を入力してください。','The table and all its records are deleted and cannot be restored. Type the table name to confirm.')}</p><div class="row"><input name="confirm" required aria-label="${L('表名','表の名前','Table name')}"><button>${L('删除','削除','Delete')}</button></div></form>`);
}
function tablePanel(t){
  const add=t.canEdit&&t.fields.length&&currentView()?.kind!=='form'?`<form data-form="add-row" class="add"><h3>${L('添加记录','レコードを追加','Add a record')}</h3><p class="muted small">${t.fields.some(f=>RICH.has(f.type))?L('多选、关联和附件在添加后点编号打开记录填写；公式自动算出。','複数選択・リンク・添付は、追加後に番号をクリックしてレコードを開いて入力します。数式は自動で計算されます。','Fill in choices, links and attachments by opening the record (click its number) after adding; formulas are worked out.'):''}</p><div class="grid">${t.fields.filter(f=>!RICH.has(f.type)&&!locked(t,f)).map(f=>`<label ${f.type==='checkbox'?'class="check"':''}>${f.type==='checkbox'?control(f,undefined,`name="${esc(f.id)}"`)+esc(f.name):esc(f.name)+control(f,undefined,`name="${esc(f.id)}"`)}</label>`).join('')}</div><button class="primary">${L('添加','追加','Add')}</button></form>`:'';
  const append=t.canEdit&&t.fields.length?det('append',L('从文件追加记录','ファイルからレコードを追加','Add records from a file'),`<form data-form="append"><label>${L('文件','ファイル','File')}<input type="file" name="file" accept=".csv,.xlsx" required></label>${encodingField()}${appendHint()}<p class="muted">${L('文件里和字段同名的列会导入，其他列跳过；有一格内容不对，整份都不导入。','項目と同じ名前の列だけを取り込み、ほかの列は飛ばします。1 か所でも内容が合わなければ、全体を取り込みません。','Columns named like a field are imported and the others skipped. If a single cell is wrong, nothing is imported.')}</p><button>${L('导入','取り込む','Import')}</button></form>`):'';
  return `<section class="panel"><h2>${esc(t.name)}</h2>${t.description?`<p>${esc(t.description)}</p>`:''}
  ${t.synced?syncedNote(t.synced):''}
  <p class="facts muted"><span>${L('谁能看：','閲覧：','View: ')}${whoLabel(t.viewAccess)}</span><span>·</span><span>${L('谁能改：','変更：','Change: ')}${whoLabel(t.editAccess)}</span>${t.rowAccess==='own'?`<span>·</span><span>${rowLabel('own')}</span>`:''}<span>·</span><span>${assistantLabel(t.assistant)}</span></p>
  ${recordPanel(t)}${t.fields.length?viewBar(t)+(currentView()?.kind==='form'?'':filterForm(t))+`<div id="live-area">${viewContent(t)}</div>`:`<p>${L('这张表还没有字段。','この表にはまだ項目がありません。','This table has no fields yet.')}${t.canManage?L('请先在下面的“字段”里添加。','下の「項目」で追加してください。',' Add some under “Fields” below.'):''}</p>`}
  ${add}${append}${t.canManage?(t.synced?'':fieldsPanel(t)+aiPanel(t))+remindersPanel(t)+settingsPanel(t):''}</section>`;
}

// ---- saved views: the plain table, or a view with its own filters, columns, and a board or a calendar ----
const currentView=()=>table()?.views?.find(v=>v.id===activeView)||null;
const visible=t=>{const v=currentView();return v?t.fields.filter(f=>!v.hidden.includes(f.id)):t.fields;};
const kindLabel=k=>({grid:L('表格','表','Table'),board:L('看板','カンバン','Board'),calendar:L('日历','カレンダー','Calendar'),gallery:L('画廊','ギャラリー','Gallery'),form:L('表单','フォーム','Form'),gantt:L('甘特图','ガントチャート','Gantt')})[k];
function viewBar(t){
  const tabs=`<div class="tabs views" role="group" aria-label="${L('视图','ビュー','Views')}"><button data-action="view" data-id="" aria-pressed="${!activeView}">${L('全部记录','すべてのレコード','All records')}</button>${(t.views||[]).map(v=>`<button data-action="view" data-id="${esc(v.id)}" aria-pressed="${v.id===activeView}">${esc(v.name)} <span class="muted">${kindLabel(v.kind)}</span></button>`).join('')}</div>`;
  if(!t.canManage)return tabs;
  const selects=t.fields.filter(f=>f.type==='select'),dates=t.fields.filter(f=>f.type==='date'||f.type==='formula'),v=currentView();
  return tabs+det('save-view',v?L('修改或删除这个视图','このビューを変更・削除','Change or delete this view'):L('把当前的筛选保存为视图','今の絞り込みをビューとして保存','Save the current filters as a view'),`<form data-form="save-view"><div class="row"><label>${L('视图名称','ビューの名前','View name')}<input name="name" required maxlength="40" value="${esc(v?.name||'')}"></label><label>${L('显示方式','表示方法','Show as')}<select name="kind">${['grid','board','calendar','gallery','form','gantt'].map(k=>`<option value="${k}" ${(v?.kind||'grid')===k?'selected':''}>${kindLabel(k)}</option>`).join('')}</select></label>
  <label>${L('看板分列、甘特图配色用哪个单选字段','カンバンの列・ガントの色分けに使う単一選択の項目','Board columns / Gantt colours by (single choice)')}<select name="group"><option value=""></option>${selects.map(f=>`<option value="${esc(f.id)}" ${v?.group===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>${L('日历按哪个日期字段','カレンダーに使う日付の項目','Calendar by (date)')}<select name="date"><option value=""></option>${dates.map(f=>`<option value="${esc(f.id)}" ${v?.date===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>${L('甘特图的开始日期','ガントの開始日','Gantt start date')}<select name="start"><option value=""></option>${dates.map(f=>`<option value="${esc(f.id)}" ${v?.start===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>${L('甘特图的结束日期（不选就按一天）','ガントの終了日（なければ 1 日）','Gantt end date (one day if none)')}<select name="end"><option value=""></option>${dates.map(f=>`<option value="${esc(f.id)}" ${v?.end===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>${L('画廊的图片来自哪个附件字段','ギャラリーの画像にする添付の項目','Gallery pictures from (attachments)')}<select name="cover"><option value=""></option>${t.fields.filter(f=>f.type==='file').map(f=>`<option value="${esc(f.id)}" ${v?.cover===f.id?'selected':''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>${L('表单上方的说明（表单视图）','フォームの説明（フォームビュー）','Line above the form (form view)')}<input name="note" maxlength="500" value="${esc(v?.note||'')}"></label></div>
  <p class="muted">${L('表单视图里必须填的字段：','フォームで必須の項目：','Required in the form view: ')}${t.fields.filter(f=>!COMPUTED.has(f.type)).map(f=>`<label class="check inline"><input type="checkbox" name="required" value="${esc(f.id)}" ${v?.required?.includes(f.id)?'checked':''}>${esc(f.name)}</label>`).join(' ')}</p>
  <p class="muted">${L('表格视图会保存上面选的“分组”。','表ビューには上で選んだ「グループ」も保存されます。','A table view also keeps the grouping chosen above.')}</p>
  <p class="muted">${L('保存的是上面现在的筛选、搜索和排序。不显示的列：','保存されるのは今の絞り込み・検索・並べ替えです。表示しない列：','What is saved: the filters, search and sort now applied. Columns to hide: ')}${t.fields.map(f=>`<label class="check inline"><input type="checkbox" name="hidden" value="${esc(f.id)}" ${v?.hidden.includes(f.id)?'checked':''}>${esc(f.name)}</label>`).join(' ')}</p>
  <button class="primary">${v?L('保存修改','変更を保存','Save changes'):L('保存为新视图','新しいビューとして保存','Save as a new view')}</button>${v?` <button type="button" data-action="view-copy">${L('另存为新视图','別のビューとして保存','Save as another view')}</button> <button type="button" data-action="view-delete">${L('删除这个视图','このビューを削除','Delete this view')}</button>`:''}</form>`);
}
function applyView(v){
  view={offset:0,sort:v?.sort||'',desc:!!v?.desc,q:v?.q||'',filters:(v?.filters||[]).map(c=>({...c})),group:v?.kind==='grid'?v.group||'':''};folded.clear();
  draft=view.filters.map(c=>({...c,value:c.value??''}));draftQ=view.q;
}
const titleOf=(t,r)=>{const f=t.fields.find(x=>['text','select','number'].includes(x.type));return (f&&shown(r.values[f.id]))||'#'+r.no;};
function card(t,r,skip){
  const more=visible(t).filter(f=>f.id!==skip&&!['file'].includes(f.type)&&r.values[f.id]!==undefined).slice(1,4);
  return `<div class="card" ${t.canEdit?`draggable="true" data-drag="${esc(r.id)}"`:''}><button class="link-like" data-action="record" data-id="${esc(r.id)}"><b>${esc(titleOf(t,r))}</b></button>${more.map(f=>`<div class="small"><span class="muted">${esc(f.name)}</span> ${esc(cellShown(r,f))}</div>`).join('')}</div>`;
}
function board(t,v){
  const f=t.fields.find(x=>x.id===v.group);
  if(!f)return `<p class="muted">${L('看板用的字段已删除。','カンバンの項目が削除されています。','The board field was deleted.')}</p>`;
  const rows=page?.rows||[],columns=['',...f.options];
  return `<div class="board">${columns.map(o=>{const list=rows.filter(r=>(r.values[f.id]||'')===o);return `<section class="column" data-drop="${esc(o)}" data-field="${esc(f.id)}"><h3>${esc(o||L('（未填）','（未入力）','(empty)'))} <span class="muted">${list.length}</span></h3>${list.map(r=>card(t,r,f.id)).join('')}</section>`;}).join('')}</div>${page&&page.matched>rows.length?`<p class="muted">${L(`只显示前 ${rows.length} 条`,`先頭 ${rows.length} 件のみ表示`,`First ${rows.length} shown`)}</p>`:''}`;
}
// A Gantt chart: one line per record with a start date, a bar to its end date; the scale follows the span shown.
const DAY=86400000,dayOf=d=>Date.UTC(+d.slice(0,4),+d.slice(5,7)-1,+d.slice(8,10)),isDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''));
const GANTT_COLORS=['#0071e3','#2e9d5b','#c26a00','#8e44ad','#c0392b','#16857f','#6b7280','#b8860b'];
function gantt(t,v){
  const sf=fieldOf(v.start),ef=v.end?fieldOf(v.end):null,gf=v.group?fieldOf(v.group):null;
  if(!sf)return `<p class="muted">${L('甘特图用的开始日期字段已删除。','ガントの開始日の項目が削除されています。','The Gantt start field was deleted.')}</p>`;
  const items=[];
  for(const r of page?.rows||[]){
    const a=String(r.values[sf.id]||'');if(!isDay(a))continue;
    let b=ef?String(r.values[ef.id]||''):'';if(!isDay(b)||dayOf(b)<dayOf(a))b=a;
    items.push({r,a:dayOf(a),b:dayOf(b)});
  }
  const skipped=(page?.rows||[]).length-items.length;
  if(!items.length)return `<p class="muted">${L('没有带开始日期的记录。','開始日のあるレコードがありません。','No records have a start date.')}</p>`;
  items.sort((x,y)=>x.a-y.a||x.b-y.b);
  const now=Date.UTC(new Date().getFullYear(),new Date().getMonth(),new Date().getDate());
  const from=Math.min(...items.map(x=>x.a))-2*DAY,to=Math.max(...items.map(x=>x.b))+3*DAY,days=Math.round((to-from)/DAY)+1;
  const w=days<=45?28:days<=120?12:days<=400?4:2,width=days*w;
  const x=d=>Math.round((d-from)/DAY)*w;
  const ticks=[];
  for(let d=from;d<=to;d+=DAY){const dt=new Date(d),day=dt.getUTCDate();
    if(day===1||d===from)ticks.push(`<span class="g-month" style="left:${x(d)}px">${dt.getUTCFullYear()}/${dt.getUTCMonth()+1}</span>`);
    // Every day when there is room for two digits; otherwise each Monday.
    if(w>=20)ticks.push(`<span class="g-day ${[0,6].includes(dt.getUTCDay())?'weekend':''}" style="left:${x(d)}px;width:${w}px">${day}</span>`);
    else if(w>=4&&dt.getUTCDay()===1)ticks.push(`<span class="g-day monday" style="left:${x(d)}px">${day}</span>`);}
  const color=r=>{if(!gf)return GANTT_COLORS[0];const i=gf.options.indexOf(r.values[gf.id]);return i<0?'#9aa3ad':GANTT_COLORS[i%GANTT_COLORS.length];};
  const fmt=ms=>new Date(ms).toISOString().slice(0,10);
  // 9: bars can be dragged (and moved with Alt+arrows) when the dates are plain date fields the person may change.
  const drag=movable(t.canEdit,sf,ef);
  const lines=items.map(({r,a,b})=>`<div class="g-row"><button class="g-label link-like" data-action="record" data-id="${esc(r.id)}" title="${esc(titleOf(t,r))}">${esc(titleOf(t,r))}</button><div class="g-track" style="width:${width}px"><button class="g-bar${drag?' movable':''}" data-action="record" data-id="${esc(r.id)}"${drag?` data-start="${fmt(a)}" data-end="${fmt(b)}" data-w="${w}" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowRight"`:''} style="left:${x(a)}px;width:${Math.max(w,x(b)-x(a)+w)}px;background:${color(r)}" title="${esc(titleOf(t,r))}：${fmt(a)}${b>a?' – '+fmt(b):''}">${b>a&&w>=12?esc(Math.round((b-a)/DAY)+1+L(' 天',' 日',' d')):''}${drag&&ef?'<span class="g-handle" data-handle aria-hidden="true"></span>':''}</button></div></div>`).join('');
  const legend=gf?`<p class="g-legend small">${gf.options.map((o,i)=>`<span><i style="background:${GANTT_COLORS[i%GANTT_COLORS.length]}"></i>${esc(o)}</span>`).join('')}</p>`:'';
  return `${legend}<div class="gantt" role="group" aria-label="${L('甘特图','ガントチャート','Gantt chart')}"><div class="g-head"><div class="g-label"></div><div class="g-scale" style="width:${width}px">${ticks.join('')}${now>=from&&now<=to?`<span class="g-today" style="left:${x(now)+Math.floor(w/2)}px"></span>`:''}</div></div>${lines}</div>
  ${drag?`<p class="muted small">${L('拖动色条改日期，拖右端改结束日期；也可以选中色条后按 Alt+←/→（加 Shift 改结束日期）。','バーをドラッグすると日付を変更、右端で終了日を変更できます。バーを選んで Alt+←/→（Shift で終了日）でも動かせます。','Drag a bar to change its dates, its right end to change the end date; or select it and press Alt+←/→ (with Shift for the end).')}</p>`:''}
  ${skipped?`<p class="muted small">${L(skipped+' 条记录没有开始日期，没有画出来。',skipped+' 件は開始日がないため表示していません。',skipped+' records have no start date and are not shown.')}</p>`:''}`;
}
function calendar(t,v){
  const f=t.fields.find(x=>x.id===v.date);
  if(!f)return `<p class="muted">${L('日历用的字段已删除。','カレンダーの項目が削除されています。','The calendar field was deleted.')}</p>`;
  const month=calMonth||new Date().toLocaleDateString('sv-SE').slice(0,7),[y,m]=month.split('-').map(Number);
  const first=new Date(Date.UTC(y,m-1,1)),start=new Date(first.getTime()-((first.getUTCDay()+6)%7)*86400000);
  const byDay=new Map();for(const r of page?.rows||[]){const d=String(r.values[f.id]||'');if(/^\d{4}-\d{2}-\d{2}$/.test(d)){if(!byDay.has(d))byDay.set(d,[]);byDay.get(d).push(r);}}
  const today=new Date().toLocaleDateString('sv-SE'),cells=[];
  for(let i=0;i<42;i++){const d=new Date(start.getTime()+i*86400000).toISOString().slice(0,10),list=byDay.get(d)||[];cells.push(`<div class="day ${d.slice(0,7)===month?'':'other'} ${d===today?'today':''}"><span class="date">${Number(d.slice(8))}</span>${list.slice(0,4).map(r=>`<button class="chip" data-action="record" data-id="${esc(r.id)}">${esc(titleOf(t,r))}</button>`).join('')}${list.length>4?`<span class="muted small">+${list.length-4}</span>`:''}</div>`);}
  const names=[L('一','月','Mon'),L('二','火','Tue'),L('三','水','Wed'),L('四','木','Thu'),L('五','金','Fri'),L('六','土','Sat'),L('日','日','Sun')];
  return `<div class="row cal-head"><button class="small" data-action="month" data-step="-1">←</button><strong>${y} / ${m}</strong><button class="small" data-action="month" data-step="1">→</button><button class="small" data-action="month" data-step="0">${L('本月','今月','This month')}</button></div><div class="calendar">${names.map(n=>`<div class="dow">${n}</div>`).join('')}${cells.join('')}</div>`;
}
// ---- one record with every field, its attachments and what was changed ----
// A link to a form: #form=<table>:<view>. Opens that table on that form view; false when the hash is not one.
let formFill=null;
async function openFormLink(){
  const link=/^#form=([^:]+):([^;]+)(?:;fill=(.+))?$/.exec(location.hash);
  if(link?.[3]){try{const v=JSON.parse(decodeURIComponent(link[3]));formFill=v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch{formFill=null;}}
  if(!link)return false;
  current=decodeURIComponent(link[1]);await refresh();
  const t=table(),view=decodeURIComponent(link[2]);
  if(t?.views?.some(v=>v.id===view)){activeView=view;applyView(currentView());await loadLinks(t);await loadRows();render();}
  return true;
}
async function loadLinks(t){for(const f of t.fields.filter(x=>x.type==='link'))if(!linkRows[f.table]){const v=await api(`${base()}/${f.table}/rows?limit=1000`).catch(()=>null);linkRows[f.table]=v?v.rows:[];}}
async function openRecord(id){
  const t=table();
  const [row,history]=await Promise.all([api(`${base()}/${t.id}/rows/${id}`),api(`${base()}/${t.id}/rows/${id}/history`)]);
  for(const f of t.fields.filter(x=>x.type==='link'))if(!linkRows[f.table]){const v=await api(`${base()}/${f.table}/rows?limit=1000`).catch(()=>null);linkRows[f.table]=v?v.rows:[];}
  record={row:row.row,history:history.history};render();
  document.querySelector('.record')?.scrollIntoView({block:'nearest'});
}
function recordControl(t,f,r){
  const v=r.values[f.id],ro=!t.canEdit;
  if(fixed(t,f))return `<output>${esc(shown(v))||'—'}${locked(t,f)?' 🔒':''}</output>`;
  if(f.type==='multi')return `<span class="choices">${f.options.map(o=>`<label class="check inline"><input type="checkbox" name="${esc(f.id)}" value="${esc(o)}" ${(v||[]).includes(o)?'checked':''} ${ro?'disabled':''}>${esc(o)}</label>`).join(' ')}</span>`;
  if(f.type==='link'){const target=meta.tables.find(x=>x.id===f.table),list=linkRows[f.table]||[],first=target?.fields.find(x=>x.type!=='link'&&x.type!=='file');
    return `<select name="${esc(f.id)}" multiple size="${Math.min(6,Math.max(3,list.length))}" ${ro?'disabled':''}>${list.map(o=>`<option value="${esc(o.id)}" ${(v||[]).includes(o.id)?'selected':''}>#${o.no} ${esc(first?shown(o.values[first.id]):'')}</option>`).join('')}</select>`;}
  if(f.type==='file')return `<span class="files">${(r.labels?.[f.id]||[]).map(x=>`<span class="file"><button type="button" class="link-like" data-action="download" data-id="${esc(x.id)}">${esc(x.name)}</button> <span class="muted small">${Math.ceil((x.size||0)/1024)} KB</span>${ro?'':` <label class="check inline small"><input type="checkbox" name="${esc(f.id)}:keep" value="${esc(x.id)}" checked>${L('保留','残す','keep')}</label>`}</span>`).join('<br>')}${ro?'':`<input type="file" name="${esc(f.id)}:add" multiple>`}</span>`;
  return control(f,v,`name="${esc(f.id)}" ${ro?'disabled':''}`);
}
const actionLabel=a=>({create:L('新增','追加','Added'),update:L('修改','変更','Changed'),delete:L('删除','削除','Deleted'),correct:L('更正','訂正','Corrected')})[a]||a;
function recordPanel(t){
  if(!record)return '';
  const r=record.row;
  const history=record.history.map(h=>`<li><span class="muted small">${esc(when(h.at))} · ${esc((h.by||'').replace('（更正：',L('（更正：','（訂正：',' (correction: ')))}</span> ${actionLabel(h.action)}${h.changes.length?'：'+h.changes.map(c=>`<b>${esc(c.name)}</b> ${esc(shown(c.before))||'—'} → ${esc(shown(c.after))||'—'}`).join('；'):''}</li>`).join('');
  return `<section class="panel record"><div class="row"><h2>${esc(t.name)} #${r.no}</h2><span class="spacer"></span><button class="small" data-action="close-record">×</button></div>
  <form data-form="record"><div class="grid">${t.fields.map(f=>`<label ${f.type==='checkbox'?'class="check"':''}>${f.type==='checkbox'?recordControl(t,f,r)+esc(f.name):`<span>${esc(f.name)} <span class="muted small">${typeLabel(f.type)}</span></span>${recordControl(t,f,r)}`}</label>`).join('')}</div>${t.canEdit?`<button class="primary">${L('保存这条记录','このレコードを保存','Save this record')}</button>`:''}</form>
  <h3>${L('修改历史','変更履歴','History')}</h3>${history?`<ul class="history">${history}</ul>`:`<p class="muted">${L('还没有记录（这个功能之前的修改没有留下）。','まだ記録がありません（この機能より前の変更は残っていません）。','Nothing yet (changes from before this feature were not kept).')}</p>`}</section>`;
}
async function readFileBase64(file){
  if(file.size>5*1024*1024)throw Error(tr('附件应为 1 个不超过 5MB 的文件'));
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
async function recordValues(t,form){
  const values={};
  for(const f of t.fields){
    if(fixed(t,f))continue;
    if(f.type==='checkbox'){values[f.id]=form.elements[f.id].checked;continue;}
    if(f.type==='multi'){values[f.id]=[...form.querySelectorAll(`[name="${CSS.escape(f.id)}"]:checked`)].map(x=>x.value);continue;}
    if(f.type==='link'){values[f.id]=[...form.elements[f.id].selectedOptions].map(x=>x.value);continue;}
    if(f.type==='file'){
      const keep=[...form.querySelectorAll(`[name="${CSS.escape(f.id+':keep')}"]:checked`)].map(x=>x.value);
      for(const file of form.elements[f.id+':add'].files){const up=await api(`${base()}/${t.id}/files`,'POST',{file:{name:file.name,type:file.type,base64:await readFileBase64(file)}});keep.push(up.id);}
      values[f.id]=keep;continue;
    }
    values[f.id]=form.elements[f.id].value;
  }
  return values;
}
// ---- date reminders: N days before a date, to administrators and editors or to everyone who can see the table ----
function remindersPanel(t){
  const dates=t.fields.filter(f=>f.type==='date'||f.type==='formula');
  const rows=(t.reminders||[]).map((r,i)=>`<div class="row" data-reminder="${i}"><select name="field">${dates.map(f=>`<option value="${esc(f.id)}" ${f.id===r.field?'selected':''}>${esc(f.name)}</option>`).join('')}</select><label>${L('提前几天','何日前','Days before')}<input name="days" type="number" min="0" max="365" value="${r.days}"></label><select name="to"><option value="admins" ${r.to==='admins'?'selected':''}>${L('管理员和编辑者','管理者と編集者','Administrators and editors')}</option><option value="members" ${r.to==='members'?'selected':''}>${L('能看这张表的全体成员','この表を見られる全員','Everyone who can see the table')}</option></select><input name="label" maxlength="40" value="${esc(r.label||'')}" placeholder="${L('提醒的名称（可不填）','お知らせの名前（任意）','Name (optional)')}"><label class="check"><input type="checkbox" name="enabled" ${r.enabled!==false?'checked':''}>${L('开启','有効','On')}</label><button type="button" class="small" data-action="remove-reminder" data-i="${i}">×</button></div>`).join('');
  return det('reminders',L('到期提醒','期限のお知らせ','Date reminders')+` (${(t.reminders||[]).length})`,`<p class="muted">${L('某条记录的日期离今天还有设定的天数以内时，发一条通知（铃铛；邮件和推送按每个人在“通知”页的选择）。同一条记录的同一个日期只提醒一次。','レコードの日付まで設定した日数以内になったら通知します（ベル。メールとプッシュは各自の「通知」ページの設定どおり）。同じレコードの同じ日付は 1 回だけです。','When a record’s date is within the set number of days, a notice goes out (bell; email and push as each person chose on the Notifications page). Once per record and date.')}</p>
  ${dates.length?`<form data-form="reminders">${rows}<div class="row"><button type="button" data-action="add-reminder">${L('添加提醒','お知らせを追加','Add a reminder')}</button><button class="primary">${L('保存提醒','お知らせを保存','Save reminders')}</button></div></form>`:`<p class="muted">${L('这张表没有日期字段。','この表には日付の項目がありません。','This table has no date field.')}</p>`}`);
}
function render(){
  document.documentElement.lang=lang;
  const t=table();
  root.innerHTML=`<header><strong>${L('数据表','データ表','Data tables')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><a href="/approvals">${L('审批','承認','Approvals')}</a><select id="language" aria-label="Language">${options(LANGS,lang,x=>({'zh-CN':'简体中文',ja:'日本語',en:'English'})[x])}</select></nav></header>
  <main class="content tables">${spaces.length>1?`<label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:''}
  ${failure?`<p class="form-error" role="alert">${esc(failure)}</p>`:''}${off?offPanel():''}
  ${meta?`<section class="panel"><h1>${L('数据表','データ表','Data tables')}</h1><p class="muted">${L('在这里维护企业自己的表。助手可以查询允许它读的表；它提出的添加和修改要经过审批才会写入。','企業のデータ表をここで管理します。アシスタントは許可された表を照会でき、追加や変更の申請は承認されてから書き込まれます。','Keep the company’s own tables here. The assistant can query the tables it is allowed to read; what it proposes to add or change is written only after approval.')}</p>
  ${meta.tables.length?`<div class="tabs" role="group" aria-label="${L('数据表','データ表','Data tables')}">${meta.tables.map(x=>`<button data-action="open" data-id="${esc(x.id)}" aria-pressed="${x.id===current}">${esc(x.name)} <span class="muted">${x.rows}</span></button>`).join('')}</div>`:emptyState()}
  ${meta.canManage?newPanel()+syncPanel():''}</section>${t?tablePanel(t):''}`:''}</main>`;
  if(t&&currentView()?.kind==='gallery')loadPictures();
}

function resetView(){view={offset:0,sort:'',desc:false,q:'',filters:[],group:''};draft=[];draftQ='';activeView='';record=null;folded.clear();}
async function loadRows(){
  if(!current){page=null;return;}
  const all=wide();
  const query=new URLSearchParams({offset:String(all?0:view.offset),limit:String(all?1000:PAGE)});
  if(view.sort){query.set('sort',view.sort);if(view.desc)query.set('desc','1');}
  if(view.q)query.set('q',view.q);
  if(view.filters.length)query.set('filters',JSON.stringify(view.filters));
  page=await api(base()+'/'+current+'/rows?'+query);
  // The last page can empty out when records are deleted.
  if(!page.rows.length&&page.matched&&view.offset){view.offset=Math.max(0,Math.floor((page.matched-1)/PAGE)*PAGE);return loadRows();}
}
// Reloads the list of tables and the open table. A filter that no longer fits the table is dropped instead of leaving the page stuck.
async function refresh(keep=false){
  failure='';
  const restore=keep?sheet.keep():null;
  try{
    meta=await api(base());
    demo=meta.canManage?(await api(base()+'/demo').catch(()=>({packs:[]}))).packs:[];
    sync=meta.canManage?await api(base()+'/sync').catch(()=>null):null;
    aiCols=meta.canManage&&meta.tables.some(x=>x.id===current)?(await api('/workspaces/'+tenant+'/ai-columns?table='+encodeURIComponent(current)).catch(()=>({columns:[]}))).columns:[];
    if(!meta.tables.some(t=>t.id===current)){current=meta.tables[0]?.id||'';resetView();}
    const t=table();
    if(t){
      const known=id=>t.fields.some(f=>f.id===id);
      if(view.sort&&!known(view.sort))view.sort='';
      if(view.group&&!known(view.group))view.group='';
      view.filters=view.filters.filter(c=>known(c.field));draft=draft.filter(c=>known(c.field));
      if(!t.fields.length)opened.add('fields');
      if(activeView&&!t.views?.some(v=>v.id===activeView))activeView='';
    }
    try{await loadRows();}catch(error){resetView();await loadRows();say(error.message);}
  }catch(error){meta=null;page=null;off=error.raw==='插件未启用';failure=off?'':error.message;}
  redrawing=!!restore;try{render();}finally{redrawing=false;}restore?.();
}
// Switched off for this company: say so and, for the administrator, switch it on here.
function offPanel(){
  const owner=spaces.find(s=>s.id===tenant)?.role==='owner';
  return `<section class="panel"><h1>${L('数据表还没打开','データ表はまだ有効ではありません','Data tables are not switched on yet')}</h1><p class="muted">${L('打开后就能建表、导入 Excel，助手也能查表里的数据。','有効にすると、表の作成や Excel の取り込みができ、アシスタントも表を参照できます。','Once on, you can create tables and import Excel, and the assistant can look things up in them.')}</p>${owner?`<button class="primary" data-action="switch-on">${L('打开数据表','データ表を有効にする','Switch on data tables')}</button>`:`<p>${L('请企业管理员在“插件”页打开。','企業の管理者に「プラグイン」ページで有効にしてもらってください。','Ask the company administrator to switch it on under Plugins.')}</p>`}</section>`;
}
async function fileBody(form){
  const f=form.elements.file.files[0];
  if(!f)throw Error(tr('请选择 CSV 或 XLSX 文件'));
  if(f.size>5*1024*1024)throw Error(tr('文件不能超过 5MB'));
  const bytes=new Uint8Array(await f.arrayBuffer());
  let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return {name:f.name,base64:btoa(binary),encoding:/\.csv$/i.test(f.name)?form.elements.encoding.value:'utf-8'};
}
async function saveCell(el){
  const t=table(),row=page?.rows.find(r=>r.id===el.dataset.row),f=fieldOf(el.dataset.field);
  if(!t||!row||!f)return;
  // Nothing changed (a cell left as it was, or the change already saved when Enter was pressed).
  if((f.type==='checkbox'?String(el.checked):el.value)===el.dataset.stored)return;
  el.disabled=true;
  try{
    const saved=await api(`${base()}/${t.id}/rows/${row.id}`,'PUT',{values:{[f.id]:f.type==='checkbox'?el.checked:el.value}});
    row.values=saved.row.values;
  }catch(error){say(error.message);}
  // Shows what is stored now: the tidied value after a save, the old one after a refusal.
  const v=row.values[f.id];
  if(f.type==='checkbox')el.checked=v===true;else el.value=v??'';
  el.dataset.stored=stored(f,v);
  el.disabled=false;
}
// A destructive button asks once more: the first click arms it, the second within a few seconds acts.
function armed(button){
  if(button.dataset.armed)return true;
  const label=button.textContent;
  button.dataset.armed='1';button.textContent=L('确认删除？','削除しますか？','Really delete?');
  setTimeout(()=>{if(button.isConnected){delete button.dataset.armed;button.textContent=label;}},4000);
  return false;
}

// ---- spreadsheet behaviour, live updates, presence ----
const sheet=attachSheet(root,{
  table:()=>current,
  copy:block=>block.map(line=>line.map(({row,field})=>{const r=page?.rows.find(x=>x.id===row),f=fieldOf(field);return r&&f?cellShown(r,f):'';})),
  paste:(start,lines)=>pasteBlock(start,lines).catch(error=>say(error.message)),
  focus:cell=>here(cell),
});
// Only the table (or board, calendar, cards, form) is redrawn: forms the person is filling in elsewhere stay as they are.
function redrawLive(){
  const area=root.querySelector('#live-area'),t=table();
  // A form someone is filling in is left alone: nothing in it comes from the records.
  if(!area||!t||currentView()?.kind==='form')return;
  const restore=sheet.keep();redrawing=true;try{area.innerHTML=viewContent(t);}finally{redrawing=false;}restore();
  if(currentView()?.kind==='gallery')loadPictures();
}
// A block pasted from a spreadsheet, from the cell it was pasted into: right across the editable columns, down
// the rows as they are shown; rows past the last one are added. Everything is checked first, then written at once.
async function pasteBlock(start,lines){
  const t=table();if(!t?.canEdit)return;
  const fields=visible(t).filter(f=>editable(t,f)),col=fields.findIndex(f=>f.id===start.field);
  const order=[...root.querySelectorAll('table.data tr[data-rowid]')].map(tr=>tr.dataset.rowid),at=order.indexOf(start.row);
  if(col<0||at<0)return;
  const yes=/^(true|1|是|✓|✔|yes|y|x|はい)$/i;
  const values=line=>Object.fromEntries(line.slice(0,fields.length-col).map((text,i)=>{const f=fields[col+i];return [f.id,f.type==='checkbox'?yes.test(String(text).trim()):String(text).trim()];}));
  const updates=[],creates=[];
  lines.forEach((line,i)=>{const id=order[at+i];if(id)updates.push({id,values:values(line)});else creates.push({values:values(line)});});
  if(updates.length+creates.length>500)throw Error(tr('一次最多修改 500 条、新增 500 条记录'));
  const out=await api(`${base()}/${t.id}/rows/batch`,'POST',{updates,creates});
  await loadRows();redrawLive();
  say(L(`已粘贴：修改 ${out.updated} 条，新增 ${out.created} 条`,`貼り付けました：変更 ${out.updated} 件、追加 ${out.created} 件`,`Pasted: ${out.updated} changed, ${out.created} added`));
}
// Where this person's cursor is, for the others (sent at most every half second).
let hereTimer=null,herePending=null;
function here(cell){
  herePending=cell;if(hereTimer)return;
  hereTimer=setTimeout(()=>{hereTimer=null;const t=table();if(t&&herePending)api(`${base()}/${t.id}/live`,'POST',herePending).catch(()=>{});},500);
}
function leave(tableId){
  if(!tableId||!tenant)return;
  try{fetch('/api'+base()+'/'+tableId+'/live',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({leave:true})});}catch{}
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Asks the plugin "anything after the last change I saw?" and waits for the answer (up to 20 seconds each time).
async function liveLoop(){
  const run=++liveRun;
  while(run===liveRun){
    const t=table();
    if(!t||document.hidden){await sleep(1500);continue;}
    if(liveTable!==t.id){leave(liveTable);liveTable=t.id;liveSeq=-1;livePrint='';others=[];flashes.clear();}
    try{
      const q=new URLSearchParams({here:livePrint});if(liveSeq>=0)q.set('since',String(liveSeq));
      const v=await api(`${base()}/${t.id}/live?${q}`,'GET',undefined,true);
      if(run!==liveRun||liveTable!==table()?.id)continue;
      liveFetch=true; // what the page now reloads because of this answer is not the person's activity either
      const first=liveSeq<0,hereChanged=v.herePrint!==livePrint;
      liveSeq=v.seq;livePrint=v.herePrint;others=v.here;
      if(first){if(others.length)redrawLive();continue;}
      if(v.reload||v.events.some(e=>e.kind==='schema')){
        // The table itself changed: fields, views or settings. Reloaded unless this page has just done so.
        const fresh=await api(`${base()}/${t.id}`,'GET',undefined,true).catch(()=>null);
        if(!fresh||fresh.revision!==t.revision||v.reload){await refresh(true);continue;}
      }
      const rows=v.events.filter(e=>e.kind==='row'||e.kind==='reload');
      if(rows.length){
        const before=new Map((page?.rows||[]).map(r=>[r.id,r]));
        await loadRows();
        // Cells someone else just changed light up for a moment.
        const mine=v.events.every(e=>e.by===me);
        if(!mine)for(const r of page?.rows||[]){const old=before.get(r.id);for(const f of t.fields){if(!old||JSON.stringify(old.values[f.id])!==JSON.stringify(r.values[f.id]))flashes.set(r.id+':'+f.id,Date.now());}}
        redrawLive();
        if(flashes.size)setTimeout(()=>{const now=Date.now();for(const [k,at] of flashes)if(now-at>=2400)flashes.delete(k);for(const el of root.querySelectorAll('td.flash'))el.classList.remove('flash');},2500);
      }else if(hereChanged)redrawLive();
    }catch(error){
      // Signed out (30 minutes without activity, or elsewhere): stop asking; the next click shows the sign-in.
      if(error?.status===401){liveRun++;return;}
      await sleep(5000);
    }finally{liveFetch=false;}
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)leave(liveTable);});
window.addEventListener('pagehide',()=>leave(liveTable));

root.addEventListener('dragstart',e=>{const card=e.target.closest?.('[data-drag]');if(card){dragged=card.dataset.drag;e.dataTransfer.effectAllowed='move';}});
root.addEventListener('dragover',e=>{if(dragged&&e.target.closest?.('[data-drop]'))e.preventDefault();});
root.addEventListener('drop',async e=>{
  const column=e.target.closest?.('[data-drop]');if(!column||!dragged)return;
  e.preventDefault();const t=table(),id=dragged;dragged='';
  try{await api(`${base()}/${t.id}/rows/${id}`,'PUT',{values:{[column.dataset.field]:column.dataset.drop}});await loadRows();render();}catch(error){say(error.message);}
});
root.addEventListener('toggle',e=>{
  const key=e.target.dataset?.panel;
  if(key)e.target.open?opened.add(key):opened.delete(key);
},true);
root.addEventListener('input',e=>{
  const el=e.target;
  if(el.name==='q'&&el.form?.dataset.form==='filter')draftQ=el.value;
  if(el.dataset.draft==='value'&&draft[Number(el.dataset.i)])draft[Number(el.dataset.i)].value=el.value;
});
// While the page redraws, the cells being replaced must not save what is in them: a cell someone is typing in
// keeps the text (see attachSheet) and is saved when they leave it, or put back with Escape.
let redrawing=false;
root.addEventListener('focusout',e=>{
  const el=e.target;
  if(redrawing||!el?.dataset||el.dataset.restored===undefined)return;
  delete el.dataset.restored;
  saveCell(el).catch(error=>say(error.message));
});
root.addEventListener('change',async e=>{
  const el=e.target;
  if(redrawing)return;
  if(el?.dataset?.restored!==undefined)delete el.dataset.restored;
  try{
    if(el.id==='language'){lang=el.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));render();return;}
    if(el.id==='tenant'){tenant=el.value;localStorage.setItem('zz_workspace',tenant);current='';resetView();await refresh();return;}
    if(el.name==='type'&&el.form?.dataset.form==='add-field'){el.form.querySelector('[data-options]').hidden=!['select','multi'].includes(el.value);el.form.querySelector('[data-link]').hidden=el.value!=='link';el.form.querySelector('[data-expr]').hidden=el.value!=='formula';el.form.querySelectorAll('[data-rollup]').forEach(x=>{x.hidden=el.value!=='rollup';});return;}
    if(el.name==='rollupSource'&&el.form?.dataset.form==='add-field'){const of=el.form.elements.of;of.innerHTML='<option value=""></option>'+rollupNumbers(el.value.split('|')[0]).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');return;}
    if(el.dataset.draft){
      const c=draft[Number(el.dataset.i)];
      if(!c)return;
      if(el.dataset.draft==='field'){c.field=el.value;c.op=meta.operators[fieldOf(c.field).type][0];c.value=fieldOf(c.field).type==='checkbox'?'true':'';render();}
      else if(el.dataset.draft==='op'){c.op=el.value;render();}
      else c.value=el.value;
      return;
    }
    if(el.dataset.actionChange==='group'){view.group=el.value;view.offset=0;folded.clear();await loadRows();render();return;}
    if(el.dataset.cell!==undefined)await saveCell(el);
  }catch(error){say(error.message);}
});
// 9: dragging a Gantt bar. A move under 4 px is a click (opens the record); otherwise the click after it is dropped.
let ganttDrag=null,dropClick=false;
async function saveBar(bar,days,mode){
  const t=table(),v=currentView(),values=moveBar({start:bar.dataset.start,end:bar.dataset.end,startField:v.start,endField:v.end||''},days,mode);
  if(!values)return;
  try{await api(`${base()}/${t.id}/rows/${bar.dataset.id}`,'PUT',{values});await loadRows();render();
    say(L('已改为 ','変更しました：','Now ')+Object.values(values).join(' – '));
    root.querySelector(`.g-bar[data-id="${CSS.escape(bar.dataset.id)}"]`)?.focus();}
  catch(error){await loadRows();render();say(tr(error.message));}
}
root.addEventListener('pointerdown',e=>{
  const bar=e.target.closest('.g-bar.movable');if(!bar||e.button!==0)return;
  ganttDrag={bar,x:e.clientX,w:Number(bar.dataset.w),mode:e.target.closest('[data-handle]')?'end':'move',days:0,left:bar.offsetLeft,width:bar.offsetWidth};
  bar.setPointerCapture?.(e.pointerId);
});
root.addEventListener('pointermove',e=>{
  const d=ganttDrag;if(!d)return;
  const dx=e.clientX-d.x;if(Math.abs(dx)<4&&!d.days)return;
  d.moved=true;d.days=Math.round(dx/d.w);
  if(d.mode==='end')d.bar.style.width=Math.max(d.w,d.width+d.days*d.w)+'px';else d.bar.style.left=(d.left+d.days*d.w)+'px';
  d.bar.classList.add('dragging');
});
root.addEventListener('pointerup',async()=>{
  const d=ganttDrag;ganttDrag=null;if(!d?.moved)return;
  dropClick=true;setTimeout(()=>{dropClick=false;},0);
  d.bar.classList.remove('dragging');
  if(d.days)await saveBar(d.bar,d.days,d.mode);else{d.bar.style.left=d.left+'px';d.bar.style.width=d.width+'px';}
});
root.addEventListener('pointercancel',()=>{if(ganttDrag){const d=ganttDrag;d.bar.style.left=d.left+'px';d.bar.style.width=d.width+'px';d.bar.classList.remove('dragging');ganttDrag=null;}});
root.addEventListener('keydown',e=>{
  const bar=e.target.closest?.('.g-bar.movable');if(!bar||!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();saveBar(bar,e.key==='ArrowLeft'?-1:1,e.shiftKey?'end':'move');
});
root.addEventListener('click',e=>{if(dropClick&&e.target.closest('.g-bar')){e.stopImmediatePropagation();e.preventDefault();}},true);
root.addEventListener('click',async e=>{
  const button=e.target.closest('[data-action]');
  if(!button||button.disabled)return;
  const action=button.dataset.action,t=table();
  try{
    if(action==='switch-on'){const list=(await api('/workspaces/'+tenant+'/plugins')).plugins,p=list.find(x=>x.name==='tables');await api('/workspaces/'+tenant+'/plugins/tables','PUT',{enabled:true,revision:p.revision});off=false;await refresh();return;}
    if(action==='show-new'){e.preventDefault();opened.add('new');render();root.querySelector('details[data-panel="new"]')?.scrollIntoView({behavior:'smooth',block:'start'});root.querySelector('details[data-panel="new"] input[name="name"]')?.focus();return;}
    if(action==='open'){current=button.dataset.id;resetView();await refresh();}
    else if(action==='view'){activeView=button.dataset.id;applyView(currentView());record=null;if(currentView()?.kind==='form')await loadLinks(t);await loadRows();render();}
    else if(action==='record'){await openRecord(button.dataset.id);}
    else if(action==='close-record'){record=null;render();}
    else if(action==='month'){const step=Number(button.dataset.step),now=new Date().toLocaleDateString('sv-SE').slice(0,7);if(!step)calMonth=now;else{const [y,m]=(calMonth||now).split('-').map(Number),d=new Date(Date.UTC(y,m-1+step,1));calMonth=d.toISOString().slice(0,7);}render();}
    else if(action==='download'){
      const file=await api(`${base()}/${t.id}/files/${button.dataset.id}`),bytes=Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0)),link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([bytes],{type:file.type}));link.download=file.name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    }
    else if(action==='ai-fill'){
      button.disabled=true;say(L('AI 正在填写…','AI が入力中…','AI is filling…'));
      try{const r=await api('/workspaces/'+tenant+'/ai-columns/run','POST',{table:t.id,field:button.dataset.id});await loadRows();render();
        say(L(`已填写 ${r.filled} 格`,`${r.filled} 件を入力しました`,`Filled ${r.filled} cells`)+(r.failed?L(`，${r.failed} 格失败：`,`、${r.failed} 件失敗：`,`, ${r.failed} failed: `)+r.problems.join('；'):'')+(r.remaining?L(`；还剩 ${r.remaining} 行，再点一次继续`,`。残り ${r.remaining} 行、もう一度押すと続けます`,`; ${r.remaining} rows left, press again`):''));}
      finally{button.disabled=false;}
    }
    else if(action==='ai-drop'){
      if(!armed(button))return;
      await api('/workspaces/'+tenant+'/ai-columns','DELETE',{table:t.id,field:button.dataset.id});await refresh(true);say(L('已取消，已填的内容保留','解除しました（入力済みの内容は残ります）','Stopped; filled values stay'));
    }
    else if(action==='view-delete'){
      if(!armed(button))return;
      await api(`${base()}/${t.id}/views`,'PUT',{views:t.views.filter(v=>v.id!==activeView)});activeView='';applyView(null);await refresh();
    }
    else if(action==='view-copy'){const form=button.closest('form');form.dataset.copy='1';form.requestSubmit();}
    else if(action==='add-reminder'){const dates=t.fields.filter(f=>f.type==='date'||f.type==='formula');t.reminders=[...(t.reminders||[]),{field:dates[0].id,days:3,to:'admins',label:'',enabled:true}];opened.add('reminders');render();}
    else if(action==='remove-reminder'){t.reminders=t.reminders.filter((_,i)=>i!==Number(button.dataset.i));render();}
    else if(action==='refresh')await refresh();
    else if(action==='new-row'){
      const added=await api(`${base()}/${t.id}/rows`,'POST',{values:{}});
      // A new row goes at the end: open the last page so it can be filled in at once.
      if(!view.group&&!view.sort&&!view.filters.length&&!view.q)view.offset=Math.max(0,Math.floor((page.matched)/PAGE)*PAGE);
      await loadRows();redrawLive();
      root.querySelector(`[data-cell][data-row="${CSS.escape(added.row.id)}"]`)?.focus();
    }
    else if(action==='fold'){const k=button.dataset.key;folded.has(k)?folded.delete(k):folded.add(k);redrawLive();}
    else if(action==='public-on'||action==='public-off'){
      const v=currentView();if(!v)return;
      if(action==='public-on'&&!await confirmBox(L('公开后，拿到链接的任何人都能不登录往这张表添加记录。确定公开？','公開すると、リンクを知っている人は誰でもログインなしでこの表にレコードを追加できます。公開しますか？','Anyone with the link will be able to add records without signing in. Make it public?')))return;
      if(action==='public-off'&&!armed(button))return;
      const views=t.views.map(x=>x.id===v.id?{...x,public:action==='public-on'}:x);
      await api(`${base()}/${t.id}/views`,'PUT',{views});await refresh(true);
      say(action==='public-on'?L('已公开，链接在表单下方','公開しました（リンクはフォームの下）','Public: the link is below the form'):L('已停止公开，旧链接失效','公開を停止しました（古いリンクは無効）','Stopped; the old link no longer works'));
    }
    else if(action==='public-copy'){
      const link=publicLink(currentView());
      try{await navigator.clipboard.writeText(link);say(L('已复制公开链接','公開リンクをコピーしました','Link copied'));}catch{say(link);}
    }
    else if(action==='form-link'){
      const link=location.origin+'/plugins/tables/index.html#form='+encodeURIComponent(t.id)+':'+encodeURIComponent(activeView);
      try{await navigator.clipboard.writeText(link);say(L('已复制表单链接','フォームのリンクをコピーしました','Link copied'));}catch{say(link);}
    }
    else if(action==='sort'){
      const id=button.dataset.field;
      if(view.sort!==id){view.sort=id;view.desc=false;}else if(!view.desc)view.desc=true;else view.sort='';
      view.offset=0;await loadRows();render();
    }
    else if(action==='prev'||action==='next'){view.offset=Math.max(0,view.offset+(action==='next'?PAGE:-PAGE));await loadRows();render();}
    else if(action==='add-filter'){
      const f=t.fields[0];
      if(draft.length<MAX_FILTERS)draft.push({field:f.id,op:meta.operators[f.type][0],value:f.type==='checkbox'?'true':''});
      render();
    }
    else if(action==='remove-filter'){draft.splice(Number(button.dataset.i),1);render();}
    else if(action==='clear-filter'){const sort=view.sort,desc=view.desc;resetView();view.sort=sort;view.desc=desc;await loadRows();render();}
    else if(action==='export'){
      const out=await api(`${base()}/${t.id}/export`),link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([out.csv],{type:'text/csv;charset=utf-8'}));link.download=out.filename;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    }
    else if(action==='sync-now'){
      button.disabled=true;sync=await api(base()+'/sync/run','POST',{});await refresh();
      say(sync.lastError?tr(sync.lastError):L('同步完成','同期しました','Synced'));
    }
    else if(action==='delete-row'){
      if(!armed(button))return;
      await api(`${base()}/${t.id}/rows/${button.dataset.id}`,'DELETE',{});await refresh();
    }
    else if(action==='move-field'){
      await api(`${base()}/${t.id}/fields/${button.dataset.id}`,'PUT',{revision:t.revision,move:Number(button.dataset.move)});await refresh();
    }
    else if(action==='flow-sequence'){
      // Tick "each option → the next one" in the editor; saving is still the person's click.
      const f=fieldOf(button.dataset.id),form=button.closest('form');
      for(const box of form.querySelectorAll('input[type=checkbox]')){const from=box.name.slice(3),i=f.options.indexOf(from);box.checked=f.options[i+1]===box.value;}
    }
    else if(action==='flow-clear'){
      if(!armed(button))return;
      await api(`${base()}/${t.id}/fields/${button.dataset.id}`,'PUT',{revision:t.revision,flow:null});await refresh();say(L('已取消规则','ルールを解除しました','Rule removed'));
    }
    else if(action==='delete-field'){
      if(!armed(button))return;
      await api(`${base()}/${t.id}/fields/${button.dataset.id}`,'DELETE',{revision:t.revision});await refresh();
    }
  }catch(error){say(error.message);}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.target,kind=form.dataset.form,t=table(),submit=form.querySelector('button:not([type="button"])');
  if(!kind||form.dataset.pending)return;
  form.dataset.pending='1';if(submit)submit.disabled=true;
  const value=name=>form.elements[name]?.value??'';
  try{
    if(kind==='filter'){
      view.q=draftQ.trim();view.offset=0;
      view.filters=draft.map(c=>['empty','notempty'].includes(c.op)?{field:c.field,op:c.op}:{field:c.field,op:c.op,value:c.value});
      await loadRows();render();
    }
    else if(kind==='add-row'){
      const values=Object.fromEntries(t.fields.filter(f=>!RICH.has(f.type)&&!locked(t,f)).map(f=>[f.id,f.type==='checkbox'?form.elements[f.id].checked:value(f.id)]));
      const added=await api(`${base()}/${t.id}/rows`,'POST',{values});
      await refresh();say(L(`已添加，编号 ${added.no}`,`追加しました（番号 ${added.no}）`,`Added as no. ${added.no}`));
    }
    else if(kind==='create'){
      // A table without any field cannot hold a record, so a new one starts with a first text field.
      const made=await api(base(),'POST',{name:value('name'),description:value('description'),editAccess:value('editAccess'),rowAccess:value('rowAccess'),fields:[{name:L('名称','名称','Name'),type:'text'}]});
      current=made.id;resetView();opened.delete('new');opened.add('fields');await refresh();
    }
    else if(kind==='import-new'){
      const made=await api(base()+'/import','POST',{name:value('name'),file:await fileBody(form)});
      current=made.id;resetView();opened.delete('new');await refresh();
      const count=made.tables?.length||1;
      say(count>1?L(`已新建 ${count} 张表，共导入 ${made.imported} 条记录`,`表を ${count} 個作成し、${made.imported} 件のレコードを取り込みました`,`Created ${count} tables with ${made.imported} records`):L(`已导入 ${made.imported} 条记录`,`${made.imported} 件のレコードを取り込みました`,`Imported ${made.imported} records`));
    }
    else if(kind==='demo'){
      const out=await api(base()+'/demo','POST',{pack:form.dataset.pack,lang});
      opened.delete('new');await refresh();
      const first=meta?.tables.find(x=>x.name===out.created[0]?.name);
      if(first){current=first.id;resetView();await refresh();}
      say(L(`已新建 ${out.created.length} 张表`,`表を ${out.created.length} 個作成しました`,`Created ${out.created.length} tables`)+(out.skipped.length?L(`，跳过已有的 ${out.skipped.length} 张`,`（既存の ${out.skipped.length} 個は飛ばしました）`,`, skipped ${out.skipped.length} that exist already`):''));
    }
    else if(kind==='append'){
      const out=await api(`${base()}/${t.id}/rows/import`,'POST',{file:await fileBody(form)});
      opened.delete('append');await refresh();
      say(L(`已导入 ${out.imported} 条记录`,`${out.imported} 件のレコードを取り込みました`,`Imported ${out.imported} records`)+(out.skipped.length?L('；跳过的列：','。飛ばした列：','; skipped columns: ')+out.skipped.join(L('、','、',', ')):''));
    }
    else if(kind==='sync'){
      sync=await api(base()+'/sync','PUT',{revision:sync.revision,folder:value('folder').trim(),minutes:Number(value('minutes')),enabled:form.elements.enabled.checked});
      if(sync.enabled)sync=await api(base()+'/sync/run','POST',{});
      await refresh();say(sync.lastError?tr(sync.lastError):L('已保存','保存しました','Saved'));
    }
    else if(kind==='ai-column'){
      await api('/workspaces/'+tenant+'/ai-columns','PUT',{table:t.id,field:value('field'),prompt:value('prompt')});
      await refresh(true);say(L('已保存。点“填空白格”开始填写。','保存しました。「空欄を埋める」で開始します。','Saved. Press "Fill empty cells" to start.'));
    }
    else if(kind==='add-field'){
      const type=value('type');
      await api(`${base()}/${t.id}/fields`,'POST',{revision:t.revision,name:value('name'),type,...(type==='select'||type==='multi'?{options:splitOptions(value('options'))}:{}),...(type==='link'?{table:value('table')}:{}),...(type==='formula'?{expr:value('expr')}:{}),...(type==='rollup'?{table:value('rollupSource').split('|')[0],link:value('rollupSource').split('|')[1]||'',fn:value('fn'),...(value('of')?{of:value('of')}:{})}:{})});
      await refresh();
    }
    else if(kind==='field'){
      const f=fieldOf(form.dataset.id);
      await api(`${base()}/${t.id}/fields/${f.id}`,'PUT',{revision:t.revision,name:value('name'),lock:value('lock'),...(f.type==='select'||f.type==='multi'?{options:splitOptions(value('options'))}:{}),...(f.type==='formula'?{expr:value('expr')}:{})});
      await refresh();say(L('已保存','保存しました','Saved'));
    }
    else if(kind==='flow'){
      const f=fieldOf(form.dataset.id),flow={};
      for(const from of f.options){const to=[...form.querySelectorAll('input[type=checkbox]')].filter(b=>b.name==='to:'+from&&b.checked).map(b=>b.value);if(to.length)flow[from]=to;}
      await api(`${base()}/${t.id}/fields/${f.id}`,'PUT',{revision:t.revision,flow:Object.keys(flow).length?flow:null});
      await refresh();say(L('规则已保存','ルールを保存しました','Rule saved'));
    }
    else if(kind==='settings'){
      await api(`${base()}/${t.id}`,'PUT',{revision:t.revision,name:value('name'),description:value('description'),viewAccess:value('viewAccess'),editAccess:value('editAccess'),rowAccess:value('rowAccess'),assistant:value('assistant')});
      await refresh();say(L('已保存','保存しました','Saved'));
    }
    else if(kind==='save-view'){
      const editing=currentView()&&!form.dataset.copy,kindValue=value('kind');
      const v={...(editing?{id:activeView}:{}),name:value('name'),kind:kindValue,filters:view.filters,q:view.q,sort:view.sort,desc:view.desc,hidden:[...form.querySelectorAll('[name="hidden"]:checked')].map(x=>x.value),...(kindValue==='board'?{group:value('group')}:{}),...(kindValue==='grid'&&view.group?{group:view.group}:{}),...(kindValue==='calendar'?{date:value('date')}:{}),...(kindValue==='gallery'?{cover:value('cover')}:{}),...(kindValue==='form'&&editing&&currentView()?.public?{public:currentView().public}:{}),...(kindValue==='gantt'?{start:value('start'),end:value('end'),group:value('group')}:{}),...(kindValue==='form'?{required:[...form.querySelectorAll('[name="required"]:checked')].map(x=>x.value),note:value('note')}:{})};
      const views=editing?t.views.map(x=>x.id===activeView?v:x):[...(t.views||[]),v];
      const saved=await api(`${base()}/${t.id}/views`,'PUT',{views});
      activeView=editing?activeView:saved.views.at(-1).id;opened.delete('save-view');await refresh();say(L('视图已保存','ビューを保存しました','View saved'));
    }
    else if(kind==='form-view'){
      const v=currentView(),fields=visible(t).filter(f=>!fixed(t,f)),values=formValues(t,form,fields);
      const missing=fields.filter(f=>(v.required||[]).includes(f.id)&&(values[f.id]===''||values[f.id]===false||(Array.isArray(values[f.id])&&!values[f.id].length)));
      if(missing.length)throw Error(L('请填写：','入力してください：','Please fill in: ')+missing.map(f=>f.name).join(L('、','、',', ')));
      for(const f of fields.filter(x=>x.type==='file')){const ids=[];for(const file of form.elements[f.id+':add'].files){const up=await api(`${base()}/${t.id}/files`,'POST',{file:{name:file.name,type:file.type,base64:await readFileBase64(file)}});ids.push(up.id);}if(ids.length)values[f.id]=ids;}
      const added=await api(`${base()}/${t.id}/rows`,'POST',{values,form:activeView});
      formFill=null;form.reset();say(L(`已提交，编号 ${added.no}`,`送信しました（番号 ${added.no}）`,`Submitted as no. ${added.no}`));
    }
    else if(kind==='record'){
      const values=await recordValues(t,form),at=`${base()}/${t.id}/rows/${record.row.id}`;
      let out;
      try{out=await api(at,'PUT',{values});}
      catch(error){
        // E2: a status change outside the rule. An administrator may correct it, with the reason kept in the history.
        const owner=spaces.find(s=>s.id===tenant)?.role==='owner';
        if(!owner||error.status!==409||!/更正/.test(error.raw||''))throw error;
        const reason=await promptBox(error.message+'\n\n'+L('要作为“更正”保存吗？请写明原因（会记进修改历史）：','「訂正」として保存しますか？理由を入力してください（変更履歴に残ります）：','Save it as a correction? Give the reason (kept in the history):'));
        if(!reason||!reason.trim())throw error;
        out=await api(at,'PUT',{values,correction:reason.trim()});
      }
      await refresh();await openRecord(out.row.id);say(L('已保存','保存しました','Saved'));
    }
    else if(kind==='reminders'){
      const reminders=[...form.querySelectorAll('[data-reminder]')].map(row=>({...(t.reminders[Number(row.dataset.reminder)]||{}),field:row.querySelector('[name="field"]').value,days:Number(row.querySelector('[name="days"]').value),to:row.querySelector('[name="to"]').value,label:row.querySelector('[name="label"]').value,enabled:row.querySelector('[name="enabled"]').checked}));
      await api(`${base()}/${t.id}/reminders`,'PUT',{reminders});await refresh();say(L('已保存','保存しました','Saved'));
    }
    else if(kind==='delete-table'){
      await api(`${base()}/${t.id}`,'DELETE',{confirm:value('confirm').trim()});
      current='';resetView();opened.delete('settings');await refresh();
    }
  }catch(error){say(error.message);}
  if(form.isConnected){delete form.dataset.pending;if(submit)submit.disabled=false;}
});

try{
  const who=await api('/me');
  spaces=who.workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;
  me=who.user?.name||'';
  if(!await openFormLink())await refresh();
  // A form link opened while this page is already open changes only the hash.
  window.addEventListener('hashchange',()=>{openFormLink().catch(error=>say(error.message));});
  liveLoop();
}catch(error){root.innerHTML=`<main class="content"><p class="form-error" role="alert">${esc(error.message)}</p><p><a href="/">${L('返回首页','ホームへ戻る','Back to the start page')}</a></p></main>`;}
