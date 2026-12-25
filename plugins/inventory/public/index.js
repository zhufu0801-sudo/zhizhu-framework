// Page of the stock-and-orders plugin. Same origin as the core; everything from data is escaped.
import {esc} from '/ui/primitives.js';
import {confirmBox} from '/ui/dialog.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,tab='stock',query='',moves=[],orderList=[],orderFilter={kind:'',state:'open'},lines=1,busy=false,boms=[],bomOrders=[],exploded=null,explodedBody=null,bomRows=3,bomDraft=null,issue=null;
if(!LANGS.includes(lang))lang='zh-CN';
const root=document.querySelector('#inventory'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
// In "approve" mode a member's entry waits in the approval inbox; nothing changes in the stock until it is approved.
const SENT=()=>L('已提交，等管理员批准后登记','申請しました。管理者の承認後に登録されます','Sent: recorded once an administrator approves it');
// Server messages are in Chinese; Japanese and English for each one (a test checks the list is complete).
const MESSAGES={
  '只有管理员和编辑者可以管理商品':['商品を管理できるのは管理者と編集者だけです','Only administrators and editors can manage products'],
  '盘点调整只能由管理员或编辑者登记':['棚卸調整は管理者または編集者だけが登録できます','Stock count adjustments can be recorded only by administrators and editors'],
  '企业设置为先审批：订单的完成和取消由管理员或编辑者处理':['承認制のため、注文の完了・取消は管理者または編集者が行います','Approval is required here: administrators and editors complete and cancel orders'],
  '企业没有允许普通成员登记出入库和订单':['一般メンバーによる入出庫・注文の登録は許可されていません','The company does not let ordinary members record movements and orders'],
  '没有这个商品':['この商品はありません','No such product'],
  '记账插件没有启用，或订单没有金额':['記帳プラグインが無効か、注文に金額がありません','The bookkeeping plugin is off, or the order has no amounts'],
  '只有企业管理员（以及被允许的编辑者）可以查看账目':['帳簿を見られるのは企業管理者（と許可された編集者）だけです','Only company administrators (and permitted editors) can see the books'],
  '商品编码应为 1–40 个字母、数字、短横线或下划线':['商品コードは英数字・ハイフン・下線で 1〜40 文字にしてください','A product code needs 1–40 letters, digits, hyphens or underscores'],
  '商品名称应为 1–60 个字':['商品名は 1〜60 文字にしてください','A product name needs 1–60 characters'],
  '已有相同编码的商品':['同じコードの商品があります','A product with this code already exists'],
  '数量、价格和安全库存须为不小于 0 的数字':['数量・価格・安全在庫は 0 以上の数値にしてください','Quantities, prices and safety stock must be numbers of at least 0'],
  '数量须为大于 0 的数字':['数量は 0 より大きい数値にしてください','The quantity must be a number above 0'],
  '库存不足，不能出库':['在庫が足りないため出庫できません','Not enough stock to take out'],
  '出入库类型无效':['入出庫の種類が無効です','Invalid movement type'],
  '出入库原因无效':['入出庫の理由が無効です','Invalid movement reason'],
  '日期须为 YYYY-MM-DD':['日付は YYYY-MM-DD 形式にしてください','Dates must be YYYY-MM-DD'],
  '文字内容过长':['文字が長すぎます','The text is too long'],
  '这个商品已有出入库记录，不能删除，可以停用':['この商品には入出庫記録があるため削除できません。停止はできます','This product has movements and cannot be deleted; deactivate it instead'],
  '数据已变化，请刷新后重试':['データが変更されています。再読み込みしてからやり直してください','The data has changed. Reload and try again'],
  '商品数量已达上限（5000 个）':['商品数が上限（5000）に達しました','The limit of 5000 products is reached'],
  '订单类型无效':['注文の種類が無効です','Invalid order type'],
  '订单须有 1–50 行，每行是商品和大于 0 的数量':['注文には 1〜50 行が必要で、各行に商品と 0 より大きい数量が必要です','An order needs 1–50 lines, each with a product and a quantity above 0'],
  '没有这张订单':['この注文はありません','No such order'],
  '超过了还没到（或还没发）的数量：':['未入荷（未出荷）の数量を超えています：','More than what is still to come (or go): '],
  '这张订单已完成或已取消':['この注文は完了済みまたは取消済みです','This order is already completed or cancelled'],
  '请上传 CSV 或 Excel（.xlsx）文件':['CSV または Excel（.xlsx）ファイルをアップロードしてください','Upload a CSV or Excel (.xlsx) file'],
  '文件不能超过 1 MB':['ファイルは 1 MB 以下にしてください','The file may not exceed 1 MB'],
  '文件里没有“编码”和“名称”两列':['ファイルに「コード」と「名称」の列がありません','The file has no “code” and “name” columns'],
  '这个商品已停用':['この商品は停止されています','This product is deactivated'],
  '插件未启用':['プラグインが有効になっていません','The plugin is not enabled'],
  'BOM 须有 1–100 行，每行是零件和大于 0 的用量；损耗率在 0–50% 之间；零件不能是它自己':['BOM には 1〜100 行が必要です。各行は部品と 0 より大きい員数、ロス率は 0〜50%、自分自身は部品にできません','A BOM needs 1–100 lines, each a part and a quantity above 0; loss 0–50%; a product cannot be its own part'],
  'BOM 不能循环引用':['BOM が循環しています','A BOM cannot refer back to itself'],
  'BOM 层级太深（最多 10 层）':['BOM の階層が深すぎます（最大 10 階層）','The BOM is too deep (at most 10 levels)'],
  '没有这个 BOM 版本':['この BOM 版はありません','No such BOM version'],
  '这个 BOM 版本正被未完成的销售单使用，不能删除；请新建版本':['この BOM 版は未完了の受注で使われているため削除できません。新しい版を作ってください','This BOM version is used by open sales orders and cannot be deleted; make a new version'],
  '没有可以展开的产品或订单':['展開する製品または注文がありません','Nothing to explode: choose a product or an order'],
  '没有需要采购的零件':['購入が必要な部品はありません','No parts need buying'],
  '文件里需要“母件编码”“子件编码”“用量”三列':['ファイルに「親品目コード」「子品目コード」「員数」の列が必要です','The file needs parent code, component code and quantity columns'],
  '这个商品是其他产品 BOM 里的零件，不能删除，可以停用':['この商品は他の製品の BOM の部品なので削除できません。停止はできます','This product is a part in another product’s BOM and cannot be deleted; deactivate it instead'],
  '不支持这个操作':['この操作はできません','This action is not supported'],
};
const tm=message=>{
  const text=String(message||'');
  if(lang==='zh-CN')return text;
  const key=Object.keys(MESSAGES).find(k=>text===k||text.startsWith(k));
  return key?MESSAGES[key][lang==='ja'?0:1]+text.slice(key.length):text;
};
const base=()=>'/workspaces/'+tenant+'/inventory';
const role=()=>spaces.find(s=>s.id===tenant)?.role;
const n=v=>v===null||v===undefined||v===''?'':Number(v).toLocaleString(lang,{maximumFractionDigits:4});
const money=v=>v===null||v===undefined?'':Number(v).toLocaleString(lang,{minimumFractionDigits:2,maximumFractionDigits:2});
const today=()=>new Date().toLocaleDateString('sv-SE');
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(tm(v.error||r.status));
  return v;
}
const REASON={purchase:L('采购','仕入','Purchase'),production:L('生产','生産','Production'),return:L('退货','返品','Return'),sale:L('销售','販売','Sale'),loss:L('损耗','ロス','Loss'),count:L('盘点','棚卸','Stock count'),other:L('其他','その他','Other')};
const KIND={in:L('入库','入庫','In'),out:L('出库','出庫','Out'),adjust:L('盘点调整','棚卸調整','Adjustment')};
const ORDER={purchase:L('采购单','仕入注文','Purchase order'),sale:L('销售单','販売注文','Sales order')};
const STATE={open:L('未完成','未完了','Open'),done:L('已完成','完了','Completed'),cancelled:L('已取消','取消','Cancelled')};
const productOptions=(selected='')=>data.products.filter(p=>p.active).map(p=>`<option value="${esc(p.id)}" ${p.id===selected?'selected':''}>${esc(p.code)} · ${esc(p.name)}（${n(p.stock)}${esc(p.unit)}）</option>`).join('');

function figures(){
  const s=data.summary;
  return `<div class="figures">
   <div class="figure"><b>${s.products}</b><span>${L('在用商品','使用中の商品','Active products')}</span></div>
   <div class="figure ${s.low?'warn':''}"><b>${s.low}</b><span>${L('低于安全库存','安全在庫割れ','Below safety stock')}</span></div>
   <div class="figure"><b>${s.movementsToday}</b><span>${L('今天的出入库','本日の入出庫','Movements today')}</span></div>
   <div class="figure"><b>${s.openPurchases+s.openSales}</b><span>${L('未完成订单','未完了の注文','Open orders')}</span></div></div>`;
}
function stockTab(){
  const q=query.trim().toLowerCase(),admin=data.canManage;
  const list=data.products.filter(p=>!q||p.code.toLowerCase().includes(q)||p.name.toLowerCase().includes(q)||p.category.toLowerCase().includes(q));
  return `<div class="toolbar"><input type="search" id="search" placeholder="${L('按编码、名称或分类查找','コード・名称・分類で検索','Search by code, name or category')}" value="${esc(query)}">
   <button class="secondary" type="button" data-export>${L('导出 CSV','CSV を出力','Export CSV')}</button></div>
  ${list.length?`<section class="panel"><div class="scroll"><table><thead><tr><th>${L('编码','コード','Code')}</th><th>${L('名称','名称','Name')}</th><th>${L('分类','分類','Category')}</th><th class="num">${L('现有','現在庫','On hand')}</th><th class="num">${L('已占用','引当済','Reserved')}</th><th class="num">${L('可用','有効在庫','Available')}</th><th class="num">${L('在途','入荷予定','Incoming')}</th><th class="num">${L('安全库存','安全在庫','Safety')}</th><th class="num">${L('售价','販売価格','Price')}</th>${admin?`<th class="num">${L('成本','原価','Cost')}</th>`:''}<th></th></tr></thead><tbody>
  ${list.map(p=>`<tr class="${p.low?'low':''} ${p.active?'':'inactive'}"><td>${esc(p.code)}</td><td>${esc(p.name)}${p.active?'':` <span class="pill">${L('已停用','停止','Inactive')}</span>`}${p.low?` <span class="pill warn">${L('需补货','要補充','Reorder')}</span>`:''}</td><td>${esc(p.category)}</td><td class="num">${n(p.stock)} ${esc(p.unit)}</td><td class="num">${p.reserved?n(p.reserved):'—'}</td><td class="num"><strong>${n(p.available??p.stock)}</strong></td><td class="num">${p.incoming?n(p.incoming):'—'}</td><td class="num">${n(p.safety)}</td><td class="num">${money(p.price)}</td>${admin?`<td class="num">${money(p.cost)}</td>`:''}
   <td>${admin?`<button type="button" class="link" data-edit="${esc(p.id)}" aria-haspopup="dialog">${L('修改','編集','Edit')}</button>`:''}</td></tr>
`).join('')}</tbody></table></div><p class="muted definition">${L('可用 = 现有 − 未完成销售单占用；在途 = 未完成采购单，不算进可用。可用不高于安全库存即“需补货”。','有効在庫 = 現在庫 − 未完了の受注の引当。入荷予定は未完了の発注で、有効在庫には含めません。有効在庫が安全在庫以下なら「要補充」。','Available = on hand − reserved by open sale orders. Incoming (open purchase orders) is not counted as available. Reorder when available is at or below safety stock.')}</p></section>
  ${admin?`<dialog class="edit-dialog" id="edit-dialog" aria-labelledby="edit-title"></dialog>`:''}`
  :`<p class="muted">${data.products.length?L('没有找到。','見つかりません。','Nothing found.'):L('还没有商品。','商品はまだありません。','No products yet.')}</p>`}
  ${admin?`<section class="panel"><h2>${L('新增商品','商品を追加','Add a product')}</h2>${productForm()}</section>
  <section class="panel"><h2>${L('从 Excel 或 CSV 导入商品','Excel・CSV から商品を取り込む','Import products from Excel or CSV')}</h2>
   <p class="muted">${L('第一行是列名，需要“编码”“名称”，可选“单位”“分类”“售价”“成本”“安全库存”“期初库存”。编码相同的商品会被更新，期初库存只对新商品生效。','1 行目は列名です。「コード」「名称」が必須で、「単位」「分類」「販売価格」「原価」「安全在庫」「期首在庫」は任意です。同じコードの商品は更新され、期首在庫は新しい商品にだけ適用されます。','The first row holds column names: “code” and “name” are required; “unit”, “category”, “price”, “cost”, “safety stock” and “opening stock” are optional. Products with an existing code are updated; opening stock applies to new products only.')}</p>
   <form data-action="import" class="row"><input type="file" name="file" accept=".csv,.xlsx" required><button class="primary">${L('导入','取り込む','Import')}</button></form></section>`:''}`;
}
function productForm(p){
  return `<form data-action="${p?'edit':'add'}" ${p?`data-id="${esc(p.id)}"`:''}><div class="grid3">
   <label>${L('编码','コード','Code')}<input name="code" required maxlength="40" value="${esc(p?.code||'')}"></label>
   <label>${L('名称','名称','Name')}<input name="name" required maxlength="60" value="${esc(p?.name||'')}"></label>
   <label>${L('单位','単位','Unit')}<input name="unit" maxlength="20" value="${esc(p?.unit||'')}" placeholder="${L('个、箱、kg','個・箱・kg','pcs, box, kg')}"></label>
   <label>${L('分类','分類','Category')}<input name="category" maxlength="40" value="${esc(p?.category||'')}"></label>
   <label>${L('售价','販売価格','Price')}<input name="price" inputmode="decimal" value="${esc(p?.price??'')}"></label>
   <label>${L('成本','原価','Cost')}<input name="cost" inputmode="decimal" value="${esc(p?.cost??'')}"></label>
   <label>${L('安全库存（低于它会提醒）','安全在庫（下回ると通知）','Safety stock (reminder below it)')}<input name="safety" inputmode="decimal" value="${esc(p?.safety??'')}"></label>
   ${p?'':`<label>${L('期初库存','期首在庫','Opening stock')}<input name="opening" inputmode="decimal"></label>`}
  </div>${p?`<label class="check"><input type="checkbox" name="active" ${p.active?'checked':''}>${L('在用','使用中','Active')}</label>`:''}
  <div class="row"><button class="primary">${L('保存','保存','Save')}</button>${p&&p.stock===0?`<button type="button" class="secondary" data-delete="${esc(p.id)}">${L('删除','削除','Delete')}</button>`:''}</div></form>`;
}
function movesTab(){
  return `${data.canRecord?`<section class="panel"><h2>${L('登记出入库','入出庫を登録','Record a movement')}</h2>
  <form data-action="move"><div class="grid3">
   <label>${L('商品','商品','Product')}<select name="product" required>${productOptions()}</select></label>
   <label>${L('类型','種類','Type')}<select name="kind" data-kind>${['in','out',...(data.canManage?['adjust']:[])].map(k=>`<option value="${k}">${KIND[k]}</option>`).join('')}</select></label>
   <label>${L('数量','数量','Quantity')}<input name="qty" required inputmode="decimal" placeholder="${L('盘点调整可填负数','棚卸調整は負の数も可','Adjustments may be negative')}"></label>
   <label>${L('原因','理由','Reason')}<select name="reason">${data.reasons.in.map(r=>`<option value="${r}">${REASON[r]}</option>`).join('')}</select></label>
   <label>${L('日期','日付','Date')}<input name="day" type="date" value="${today()}"></label>
   <label>${L('单号（可选）','伝票番号（任意）','Reference (optional)')}<input name="ref" maxlength="40"></label></div>
   <label>${L('备注','備考','Note')}<input name="note" maxlength="1000"></label>
   <button class="primary">${L('登记','登録','Record')}</button></form></section>`:''}
  <section class="panel"><h2>${L('最近 30 天','直近 30 日','Last 30 days')}</h2>
  ${moves.length?`<div class="scroll"><table><thead><tr><th>${L('日期','日付','Date')}</th><th>${L('商品','商品','Product')}</th><th>${L('类型','種類','Type')}</th><th class="num">${L('数量','数量','Quantity')}</th><th>${L('原因','理由','Reason')}</th><th>${L('单号','伝票','Reference')}</th><th>${L('登记人','登録者','By')}</th></tr></thead><tbody>
  ${moves.map(m=>`<tr><td>${esc(m.day)}</td><td>${esc(m.product.code)} ${esc(m.product.name)}</td><td><span class="pill ${m.qty>0?'in':'out'}">${KIND[m.kind]}</span></td><td class="num">${m.qty>0?'+':''}${n(m.qty)} ${esc(m.product.unit||'')}</td><td>${REASON[m.reason]||esc(m.reason)}${m.note?`<br><span class="muted">${esc(m.note)}</span>`:''}</td><td>${esc(m.ref)}</td><td>${esc(m.by)}</td></tr>`).join('')}</tbody></table></div>`:`<p class="muted">${L('没有记录。','記録はありません。','No movements.')}</p>`}</section>`;
}
function ordersTab(){
  return `<div class="toolbar"><select id="order-kind"><option value="">${L('全部类型','すべての種類','All types')}</option>${Object.entries(ORDER).map(([k,v])=>`<option value="${k}" ${orderFilter.kind===k?'selected':''}>${v}</option>`).join('')}</select>
   <select id="order-state">${Object.entries(STATE).map(([k,v])=>`<option value="${k}" ${orderFilter.state===k?'selected':''}>${v}</option>`).join('')}</select></div>
  ${orderList.length?orderList.map(o=>`<article class="message order"><h3>${esc(o.no)} <span class="pill">${ORDER[o.kind]}</span> <span class="pill ${o.state==='done'?'in':o.state==='cancelled'?'':'warn'}">${STATE[o.state]}</span></h3>
   <p class="muted">${esc(o.day)} · ${esc(o.party||L('未填对方','相手先未入力','No party'))} · ${esc(o.by)}</p>
   <div class="scroll"><table><tbody>${o.lines.map(l=>`<tr><td>${esc(l.code)} ${esc(l.name)}</td><td class="num">${n(l.qty)} ${esc(l.unit||'')}${l.done&&l.done<l.qty?`<br><span class="muted small">${o.kind==='purchase'?L('已到','入荷済','Received'):L('已发','出荷済','Shipped')} ${n(l.done)}</span>`:''}</td>${l.price!==undefined?`<td class="num">${money(l.price)}</td>`:''}</tr>`).join('')}</tbody></table></div>
   ${o.total!==undefined?`<p><strong>${L('合计','合計','Total')} ${money(o.total)}</strong></p>`:''}${o.note?`<p class="muted">${esc(o.note)}</p>`:''}
   ${o.state==='open'&&data.canRecord?`<details class="partial"><summary>${o.kind==='purchase'?L('只到了一部分','一部だけ入荷','Only part arrived'):L('只发了一部分','一部だけ出荷','Only part shipped')}</summary><form data-action="deliver" data-id="${esc(o.id)}" data-revision="${o.revision}">${o.lines.filter(l=>l.qty>(l.done||0)).map(l=>`<label>${esc(l.code)} ${esc(l.name)} <span class="muted small">${L('还差','残り','Left')} ${n(l.qty-(l.done||0))} ${esc(l.unit||'')}</span><input name="q:${esc(l.code)}" inputmode="decimal" placeholder="0"></label>`).join('')}${data.books&&o.total>0?`<label class="check"><input type="checkbox" name="book" checked>${L('全部到齐时记一笔账','すべて揃ったら記帳','Book it when everything is in')}</label>`:''}<button class="primary">${o.kind==='purchase'?L('登记这次到货','今回の入荷を登録','Record this delivery'):L('登记这次发货','今回の出荷を登録','Record this shipment')}</button></form></details>`:''}
   ${o.state==='open'&&data.canRecord?`<form class="row" data-action="order" data-id="${esc(o.id)}" data-revision="${o.revision}">${data.books&&o.total>0?`<label class="check"><input type="checkbox" name="book" checked>${o.kind==='purchase'?L('同时记一笔应付','買掛金も記帳','Also book a payable'):L('同时记一笔应收','売掛金も記帳','Also book a receivable')}</label>`:''}<button class="primary" name="do" value="complete">${o.kind==='purchase'?(o.lines.some(l=>l.done)?L('剩下的也到了，入库','残りも入荷・入庫','The rest arrived: book in'):L('已到货，入库','入荷済み・入庫','Received: book in')):L('已发货，出库','出荷済み・出庫','Shipped: book out')}</button><button class="secondary" name="do" value="cancel">${L('取消订单','注文を取消','Cancel order')}</button></form>`:''}</article>`).join(''):`<p class="muted">${L('没有订单。','注文はありません。','No orders.')}</p>`}
  ${data.canRecord?`<section class="panel"><h2>${L('新建订单','注文を作成','New order')}</h2><form data-action="new-order">
   <div class="grid3"><label>${L('类型','種類','Type')}<select name="kind">${Object.entries(ORDER).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
   <label>${L('供应商或客户','仕入先・顧客','Supplier or customer')}<input name="party" maxlength="80"></label>
   <label>${L('日期','日付','Date')}<input name="day" type="date" value="${today()}"></label></div>
   ${Array.from({length:lines},(_,i)=>`<div class="line"><label>${L('商品','商品','Product')}<select name="product">${productOptions()}</select></label><label>${L('数量','数量','Quantity')}<input name="qty" inputmode="decimal"></label><label>${L('单价（空则用售价）','単価（空欄は販売価格）','Unit price (blank: list price)')}<input name="price" inputmode="decimal"></label><span></span></div>`).join('')}
   <p><button type="button" class="secondary" data-more-lines>${L('再加一行','行を追加','Add a line')}</button></p>
   <label>${L('备注','備考','Note')}<input name="note" maxlength="1000"></label>
   <button class="primary">${L('保存订单','注文を保存','Save order')}</button><p class="field-help">${L('订单保存后不改库存；到货或发货时在上面点“入库”或“出库”。','保存しても在庫は変わりません。入荷・出荷時に上の「入庫」「出庫」を押してください。','Saving does not change stock; press “book in” or “book out” above when goods arrive or ship.')}</p></form></section>`:''}`;
}
// ---- 2B BOM: explode a product or an open sales order into parts, compare with available stock, ask to buy the shortage.
const BOMSTATE={active:L('使用中','使用中','In use'),draft:L('草稿','下書き','Draft'),retired:L('旧版','旧版','Retired')};
function treeHtml(nodes){return `<ul class="bom-tree">${nodes.map(x=>`<li><span>${esc(x.code)} ${esc(x.name)}</span> <span class="muted">× ${n(x.qty)} ${esc(x.unit)}${x.version?` · v${x.version}`:''}</span>${x.children.length?treeHtml(x.children):''}</li>`).join('')}</ul>`;}
function explodedHtml(){
  if(!exploded)return '';
  const r=exploded,buy=r.parts.filter(p=>p.toBuy>0);
  return `<div class="bom-result" aria-live="polite"><p class="muted">${r.source?`${L('订单','注文','Order')} ${esc(r.source.no)}`:r.items.map(i=>`${esc(i.code)} × ${n(i.qty)}`).join('、')} · ${r.items.map(i=>i.version?`${esc(i.code)} BOM v${i.version}`:`${esc(i.code)} ${L('没有 BOM','BOM なし','no BOM')}`).join('、')}</p>
   <div class="scroll"><table><thead><tr><th>${L('零件','部品','Part')}</th><th class="num">${L('需要量','所要量','Needed')}</th><th class="num">${L('缺口','不足','Short')}</th><th class="num">${L('建议采购','購入提案','To buy')}</th><th class="num">${L('可用','有効在庫','Available')}</th><th class="num">${L('在途','入荷予定','Incoming')}</th></tr></thead><tbody>
   ${r.parts.map(p=>`<tr class="${p.shortage>0?'low':''}"><td><span class="code">${esc(p.code)}</span> ${esc(p.name)}</td><td class="num">${n(p.need)} ${esc(p.unit)}</td><td class="num">${p.shortage?`<strong>${n(p.shortage)}</strong>`:'—'}</td><td class="num">${p.toBuy?n(p.toBuy):'—'}</td><td class="num">${n(p.available)}</td><td class="num">${p.incoming?n(p.incoming):'—'}</td></tr>`).join('')}</tbody></table></div>
   <details><summary>${L('展开过程（每一层）','展開の内訳（階層ごと）','How it was worked out (by level)')}</summary>${treeHtml(r.tree)}</details>
   <p class="muted definition">${L('需要量 = 数量 × 各层用量 × (1 + 损耗率)，同一零件合并；缺口 = 需要量 − 可用库存；建议采购 = 缺口 − 在途，向上取整。订单按下单时的 BOM 版本展开。','所要量 = 数量 × 各階層の員数 × (1 + ロス率)、同じ部品は合算。不足 = 所要量 − 有効在庫。購入提案 = 不足 − 入荷予定（切り上げ）。注文は受注時の BOM 版で展開します。','Needed = quantity × each level’s quantity × (1 + loss), same parts merged. Short = needed − available. To buy = short − incoming, rounded up. An order uses the BOM version it was taken with.')}</p>
   ${data.canRecord?(buy.length?`<form data-action="bom-purchase" class="row"><input name="party" maxlength="80" placeholder="${L('供应商（可选）','仕入先（任意）','Supplier (optional)')}" aria-label="${L('供应商','仕入先','Supplier')}"><button class="primary">${L(`为 ${buy.length} 种零件申请采购`,`${buy.length} 品目の購入を申請`,`Request purchase of ${buy.length} parts`)}</button></form><p class="field-help">${L('提交后进入审批，批准后才生成采购单。','申請は承認待ちになり、承認後に発注書が作成されます。','The request waits for approval; the purchase order is made once approved.')}</p>`:`<p class="ok-line">✓ ${L('库存够用，不需要采购','在庫で足ります。購入は不要です','Stock is enough; nothing to buy')}</p>`):''}</div>`;
}
function bomLinesForm(){
  const draft=bomDraft||[];const rows=Math.max(bomRows,draft.length);
  const opts=(sel)=>data.products.filter(p=>p.active).map(p=>`<option value="${esc(p.code)}" ${p.code===sel?'selected':''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('');
  return Array.from({length:rows},(_,i)=>{const d=draft[i]||{};return `<div class="line bom-line"><label>${L('零件','部品','Part')}<select name="part"><option value="">—</option>${opts(d.code)}</select></label><label>${L('用量','員数','Qty per unit')}<input name="qty" inputmode="decimal" value="${d.qty??''}"></label><label>${L('损耗率 %','ロス率 %','Loss %')}<input name="loss" inputmode="decimal" value="${d.loss||''}" placeholder="0"></label></div>`;}).join('');
}
// What is typed in the BOM form so far, kept across a redraw (adding a line).
function bomFormDraft(){
  const f=root.querySelector('[data-action="bom-save"]');if(!f)return [];
  const parts=[...f.querySelectorAll('[name=part]')].map(x=>x.value),qtys=[...f.querySelectorAll('[name=qty]')].map(x=>x.value),loss=[...f.querySelectorAll('[name=loss]')].map(x=>x.value);
  return Object.assign(parts.map((code,i)=>({code,qty:qtys[i],loss:loss[i]})),{product:f.querySelector('[name=product]').value});
}
// E5: parts production should have drawn for what it made, against what was issued.
function issueHtml(){
  if(!issue)return '';
  const gaps=issue.parts.filter(p=>p.gap>0);
  return `<section class="panel"><h2>${L('领料核对（最近 7 天）','払い出しチェック（直近 7 日）','Production issues (last 7 days)')}</h2>
   ${!issue.produced.length?`<p class="empty">${L('最近 7 天没有登记生产入库（原因为“生产”的入库），没有可以核对的。','直近 7 日に生産入庫（理由「生産」）がないため、確認対象がありません。','No production receipts (reason “production”) in the last 7 days, so nothing to check.')}</p>`:
   `<p class="muted small">${L('生产入库：','生産入庫：','Produced: ')}${issue.produced.map(p=>esc(p.code)+' × '+n(p.qty)).join('、')}</p>
   ${gaps.length?`<p class="warn-line">⚠ ${L(`${gaps.length} 种零件实领少于应领：领料可能没有登记，或 BOM 需要更新。`,`${gaps.length} 品目で実払出が所要量より少ないです。払い出しの未登録か、BOM の見直しが必要かもしれません。`,`${gaps.length} parts were issued less than required: issues may be unrecorded, or the BOM needs updating.`)}</p>`:`<p class="ok-line">✓ ${L('领料都登记了','払い出しはすべて登録されています','All issues are recorded')}</p>`}
   <div class="scroll"><table><thead><tr><th>${L('零件','部品','Part')}</th><th class="num">${L('应领','所要','Required')}</th><th class="num">${L('实领','実払出','Issued')}</th><th class="num">${L('缺口','不足','Gap')}</th></tr></thead><tbody>${issue.parts.map(p=>`<tr class="${p.gap>0?'low':''}"><td><span class="code">${esc(p.code)}</span> ${esc(p.name)}</td><td class="num">${n(p.required)} ${esc(p.unit)}</td><td class="num">${n(p.issued)}</td><td class="num">${p.gap?`<strong>${n(p.gap)}</strong>`:'—'}</td></tr>`).join('')}</tbody></table></div>
   ${issue.noBom.length?`<p class="muted small">${L('没有 BOM、没法核对的：','BOM がなく確認できない品目：','No BOM, not checked: ')}${issue.noBom.map(p=>esc(p.code)).join('、')}</p>`:''}`}
   <p class="muted definition">${L('应领 = 最近 7 天生产入库的成品 × 当前 BOM（含损耗）；实领 = 原因为“生产”的出库。有缺口时会通知企业管理员（每天最多一次）。','所要 = 直近 7 日の生産入庫 × 現行 BOM（ロス込み）、実払出 = 理由「生産」の出庫。不足があると管理者に通知します（1 日 1 回まで）。','Required = finished goods received from production in the last 7 days × the current BOM (with loss); issued = stock out with reason “production”. Administrators are told of gaps, at most once a day.')}</p></section>`;
}
function bomTab(){
  const products=data.products.filter(p=>p.active);
  const groups=[...new Map(boms.map(b=>[b.product.id,b.product])).values()];
  const explodeForm=`<section class="panel"><h2>${L('展开零件 · 查缺料','部品展開 · 欠品チェック','Explode parts · check shortages')}</h2>
   <form data-action="explode"><div class="grid3"><label>${L('产品','製品','Product')}<select name="product"><option value="">—</option>${products.map(p=>`<option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</option>`).join('')}</select></label>
   <label>${L('数量','数量','Quantity')}<input name="qty" inputmode="decimal" value="1"></label>
   <label>${L('或按销售单','または受注で','Or by sales order')}<select name="order"><option value="">—</option>${bomOrders.map(o=>`<option value="${esc(o.id)}">${esc(o.no)} ${esc(o.party||'')}</option>`).join('')}</select></label></div>
   <button class="primary">${L('展开','展開する','Explode')}</button></form>${explodedHtml()}</section>`;
  const list=groups.length?groups.map(g=>`<article class="message bom"><h3>${esc(g.code)} ${esc(g.name)}</h3>
   ${boms.filter(b=>b.product.id===g.id).reverse().map(b=>`<details ${b.state==='active'?'open':''}><summary>v${b.version} <span class="pill ${b.state==='active'?'in':''}">${BOMSTATE[b.state]}</span>${b.inUse.length?` <span class="pill warn">${L('订单在用','受注で使用中','Used by orders')}：${b.inUse.slice(0,3).map(esc).join('、')}</span>`:''} <span class="muted">${esc(b.created.slice(0,10))} · ${esc(b.by)}${b.note?' · '+esc(b.note):''}</span></summary>
    <div class="scroll"><table><tbody>${b.lines.map(l=>`<tr><td>${esc(l.code)} ${esc(l.name)}${l.sub?` <span class="pill">${L('半成品','半製品','Sub-assembly')}</span>`:''}</td><td class="num">${n(l.qty)} ${esc(l.unit)}</td><td class="num">${l.loss?L('损耗','ロス','loss')+' '+n(l.loss)+'%':''}</td></tr>`).join('')}</tbody></table></div>
    ${data.canManage?`<div class="row">${b.state!=='active'?`<button type="button" class="secondary" data-bom-activate="${esc(b.id)}">${L('启用这一版','この版を使用','Use this version')}</button>`:''}<button type="button" class="secondary" data-bom-copy="${esc(b.id)}">${L('以此为底新建一版','この版から新しい版を作成','New version from this')}</button><button type="button" class="link danger" data-bom-delete="${esc(b.id)}">${L('删除','削除','Delete')}</button></div>`:''}</details>`).join('')}</article>`).join('')
   :`<p class="empty">${L('还没有 BOM。管理员可以在下面逐行录入，或上传 Excel / CSV。','BOM はまだありません。管理者は下で入力するか、Excel / CSV を取り込めます。','No BOMs yet. Administrators can enter one below or upload Excel / CSV.')}</p>`;
  const editor=data.canManage?`<section class="panel" id="bom-editor"><h2>${L('新建 BOM 版本','BOM の新しい版','New BOM version')}</h2>
   <form data-action="bom-save"><label>${L('产品（母件）','製品（親品目）','Product (parent)')}<select name="product" required><option value="">—</option>${products.map(p=>`<option value="${esc(p.code)}" ${bomDraft?.product===p.code?'selected':''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('')}</select></label>
   ${bomLinesForm()}<p><button type="button" class="secondary" data-bom-more>${L('再加一行','行を追加','Add a line')}</button></p>
   <label>${L('说明（例如改了什么）','説明（変更点など）','Note (e.g. what changed)')}<input name="note" maxlength="1000"></label>
   <label class="check"><input type="checkbox" name="activate" checked>${L('保存后立即使用（旧版自动变为“旧版”，已下的订单仍按原版本）','保存後すぐに使用（旧版は「旧版」に。既存の注文は元の版のまま）','Use it right away (the old one is retired; existing orders keep their version)')}</label>
   <button class="primary">${L('保存新版本','新しい版を保存','Save new version')}</button></form>
   <h3>${L('从 Excel / CSV 导入','Excel / CSV から取り込み','Import from Excel / CSV')}</h3><p class="field-help">${L('每行一个零件：母件编码、子件编码、用量、损耗率（可选，写 5 或 5%）。同一母件的行成为它的新版本。','1 行に 1 部品：親品目コード、子品目コード、員数、ロス率（任意、5 または 5%）。同じ親品目の行がその新しい版になります。','One part per row: parent code, component code, quantity, loss (optional, 5 or 5%). Rows of the same parent become its new version.')}</p>
   <form data-action="bom-import" class="row"><input type="file" name="file" accept=".csv,.xlsx" required><button class="primary">${L('导入','取り込む','Import')}</button></form></section>`:'';
  return explodeForm+issueHtml()+`<section class="panel"><h2>${L('BOM 与版本','BOM と版','BOMs and versions')}</h2>${list}</section>`+editor;
}
function render(){
  document.documentElement.lang=lang;
  if(!data){root.innerHTML='';return;}
  root.innerHTML=`<header><strong>${L('进销存','在庫・仕入・販売','Stock and orders')}</strong><nav><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a>${role()==='member'?'':`<a href="/">${L('工作台','管理画面','Workbench')}</a>`}<select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>
  <main class="content inventory"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${L('进销存','在庫・仕入・販売','Stock and orders')}</h1>
  ${figures()}
  <div class="segmented" role="tablist">${[['stock',L('库存','在庫','Stock')],['moves',L('出入库','入出庫','Movements')],['orders',L('订单','注文','Orders')],['bom',L('BOM','BOM','BOM')]].map(([k,v])=>`<button type="button" data-tab="${k}" aria-pressed="${tab===k}">${v}</button>`).join('')}</div>
  ${tab==='stock'?stockTab():tab==='moves'?movesTab():tab==='bom'?bomTab():ordersTab()}
  ${role()==='owner'?`<section class="panel"><h2>${L('权限','権限','Permissions')}</h2><form data-action="settings"><label>${L('普通成员（例如仓管、文员）登记出入库和订单','一般メンバー（倉庫担当・事務など）による入出庫・注文の登録','Ordinary members (e.g. warehouse staff, clerks) recording movements and orders')}<select name="memberMode">${[['allow',L('可以直接登记','直接登録できる','Record directly')],['approve',L('提交后要管理员审批','提出後に管理者の承認が必要','Need an administrator\'s approval')],['deny',L('不可以','できない','Not allowed')]].map(([v,t])=>`<option value="${v}" ${(data.settings.memberMode||(data.settings.memberRecord?'allow':'deny'))===v?'selected':''}>${t}</option>`).join('')}</select></label><button class="secondary">${L('保存','保存','Save')}</button></form></section>`:''}
  </main>`;
}
async function load(){
  data=await api(base());
  if(tab==='moves')moves=await api(base()+'/movements?days=30');
  if(tab==='orders')orderList=await api(base()+'/orders?'+new URLSearchParams(Object.entries(orderFilter).filter(([,v])=>v)));
  if(tab==='bom'){boms=(await api(base()+'/boms')).boms;bomOrders=await api(base()+'/orders?kind=sale&state=open');issue=await api(base()+'/issue-check?days=7').catch(()=>null);}
  render();
}
const readNumber=v=>v===''||v===null?null:Number(String(v).replace(/[,，\s]/g,''));
root.addEventListener('input',e=>{if(e.target.id==='search'){query=e.target.value;const at=e.target.selectionStart;render();const box=root.querySelector('#search');box.focus();box.setSelectionRange(at,at);}});
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));location.reload();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);await load();}
    if(e.target.id==='order-kind'||e.target.id==='order-state'){orderFilter={kind:root.querySelector('#order-kind').value,state:root.querySelector('#order-state').value};await load();}
    if(e.target.matches('[data-kind]')){const reason=e.target.form.querySelector('[name=reason]');reason.innerHTML=data.reasons[e.target.value].map(r=>`<option value="${r}">${REASON[r]}</option>`).join('');}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t||busy)return;
  try{
    // Editing a product opens over the list, so the form keeps the full width on a phone.
    if(t.dataset.edit){const p=data.products.find(x=>x.id===t.dataset.edit),d=root.querySelector('#edit-dialog');if(!p||!d)return;
      d.innerHTML=`<div class="edit-head"><h2 id="edit-title">${L('修改商品','商品を編集','Edit product')} ${esc(p.code)}</h2><button type="button" class="close" data-close-edit aria-label="${L('关闭','閉じる','Close')}">×</button></div>${productForm(p)}`;
      d.showModal();return;}
    if(t.hasAttribute('data-close-edit')){t.closest('dialog')?.close();return;}
    if(t.dataset.tab){tab=t.dataset.tab;exploded=null;await load();}
    if(t.hasAttribute('data-bom-more')){bomDraft=bomFormDraft();bomRows=Math.min(100,Math.max(bomRows,bomDraft.length)+1);render();root.querySelector('#bom-editor .bom-line:last-of-type select')?.focus();}
    if(t.dataset.bomCopy){const b=boms.find(x=>x.id===t.dataset.bomCopy);bomDraft=Object.assign(b.lines.map(l=>({code:l.code,qty:l.qty,loss:l.loss})),{product:b.product.code});bomRows=b.lines.length;render();root.querySelector('#bom-editor')?.scrollIntoView();}
    if(t.dataset.bomActivate){await api(base()+'/boms/'+t.dataset.bomActivate+'/activate','POST',{});notice.textContent=L('已启用','使用中にしました','Now in use');await load();}
    if(t.dataset.bomDelete&&await confirmBox(L('删除这一版 BOM？删除后不能恢复。','この版の BOM を削除しますか？元に戻せません。','Delete this BOM version? This cannot be undone.'))){await api(base()+'/boms/'+t.dataset.bomDelete,'DELETE');notice.textContent=L('已删除','削除しました','Deleted');await load();}
    if(t.hasAttribute('data-more-lines')){lines=Math.min(50,lines+1);render();root.querySelector('[data-action="new-order"]')?.scrollIntoView({block:'end'});}
    if(t.hasAttribute('data-export')){const r=await api(base()+'/export?lang='+encodeURIComponent(lang));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['﻿'+r.csv],{type:'text/csv'}));a.download=r.filename;a.click();URL.revokeObjectURL(a.href);}
    if(t.dataset.delete&&await confirmBox(L('删除这个商品？','この商品を削除しますか？','Delete this product?'))){await api(base()+'/products/'+t.dataset.delete,'DELETE');await load();}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,form=new FormData(f),action=f.dataset.action;
  if(busy)return;busy=true;notice.textContent='';
  const button=f.querySelector('button.primary,button');if(button)button.disabled=true;
  try{
    if(action==='add'||action==='edit'){
      const body={code:form.get('code'),name:form.get('name'),unit:form.get('unit'),category:form.get('category'),price:form.get('price'),cost:form.get('cost'),safety:form.get('safety')};
      if(action==='add'){body.opening=form.get('opening');await api(base()+'/products','POST',body);notice.textContent=L('已新增','追加しました','Added');}
      else{const p=data.products.find(x=>x.id===f.dataset.id);await api(base()+'/products/'+p.id,'PUT',{...body,revision:p.revision,active:form.has('active')});notice.textContent=L('已保存','保存しました','Saved');}
    }
    if(action==='import'){
      const file=form.get('file');
      const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
      const r=await api(base()+'/products/import','POST',{file:{name:file.name,base64}});
      notice.textContent=L(`新增 ${r.created} 个，更新 ${r.updated} 个`,`追加 ${r.created} 件・更新 ${r.updated} 件`,`${r.created} added, ${r.updated} updated`)+(r.problems.length?'；'+r.problems.join('；'):'');
    }
    if(action==='move'){
      const r=await api(base()+'/movements','POST',{product:form.get('product'),kind:form.get('kind'),qty:readNumber(form.get('qty')),reason:form.get('reason'),day:form.get('day'),ref:form.get('ref'),note:form.get('note')});
      notice.textContent=r.pending?SENT():L('已登记','登録しました','Recorded');
    }
    if(action==='order'){
      const what=e.submitter?.value;
      if(what==='cancel'&&!await confirmBox(L('取消这张订单？','この注文を取り消しますか？','Cancel this order?')))return;
      const r=await api(base()+'/orders/'+f.dataset.id+'/'+what,'POST',{revision:Number(f.dataset.revision),...(what==='complete'?{book:form.get('book')==='on'}:{})});
      notice.textContent=what==='complete'?L('已登记出入库','入出庫を登録しました','Movements recorded')+(r.books?.booked?L('，并记入账目','、帳簿にも記帳しました','; booked in the accounts'):r.books?'；'+L('没有记账：','記帳されませんでした：','Not booked: ')+tm(r.books.reason):''):L('已取消','取り消しました','Cancelled');
    }
    if(action==='deliver'){
      const list=[...form.entries()].filter(([k,v])=>k.startsWith('q:')&&String(v).trim()).map(([k,v])=>({code:k.slice(2),qty:readNumber(v)}));
      if(!list.length)throw Error(L('请至少填一行这次的数量','少なくとも一行、今回の数量を入力してください','Enter the quantity of at least one line'));
      const r=await api(base()+'/orders/'+f.dataset.id+'/deliver','POST',{revision:Number(f.dataset.revision),lines:list,book:form.get('book')==='on'});
      notice.textContent=(r.finished?L('已全部到齐，订单完成','すべて揃い、注文が完了しました','All in: order completed'):L('已登记，订单还在等剩下的','登録しました。残りを待っています','Recorded; the rest is still awaited'))+(r.books?.booked?L('，并记入账目','、帳簿にも記帳しました','; booked in the accounts'):'');
    }
    if(action==='new-order'){
      const products=form.getAll('product'),qtys=form.getAll('qty'),prices=form.getAll('price');
      const list=products.map((product,i)=>({product,qty:readNumber(qtys[i]),price:readNumber(prices[i])})).filter(l=>l.qty);
      const made=await api(base()+'/orders','POST',{kind:form.get('kind'),party:form.get('party'),day:form.get('day'),note:form.get('note'),lines:list});
      lines=1;notice.textContent=made.pending?SENT():L('订单已保存','注文を保存しました','Order saved');
    }
    if(action==='explode'){
      const order=form.get('order'),product=form.get('product');
      explodedBody=order?{order}:{items:[{code:product,qty:readNumber(form.get('qty'))}]};
      if(!order&&!product)throw Error(tm('没有可以展开的产品或订单'));
      exploded=await api(base()+'/bom/explode','POST',explodedBody);render();root.querySelector('.bom-result')?.scrollIntoView({block:'nearest'});return;
    }
    if(action==='bom-purchase'){
      const count=exploded.parts.filter(p=>p.toBuy>0).length;
      if(!await confirmBox(L(`为 ${count} 种零件提交采购申请？批准后生成采购单。`,`${count} 品目の購入を申請しますか？承認後に発注書が作成されます。`,`Request purchase of ${count} parts? A purchase order is made once approved.`)))return;
      await api(base()+'/bom/purchase','POST',{...explodedBody,party:form.get('party'),lang});
      notice.textContent=L('已提交采购申请，等审批','購入を申請しました。承認待ちです','Purchase requested; waiting for approval');exploded=null;
    }
    if(action==='bom-save'){
      const parts=form.getAll('part'),qtys=form.getAll('qty'),loss=form.getAll('loss');
      const list=parts.map((code,i)=>({code,qty:readNumber(qtys[i]),loss:readNumber(loss[i])??0})).filter(l=>l.code&&l.qty);
      const made=await api(base()+'/boms','POST',{product:form.get('product'),lines:list,note:form.get('note'),activate:form.has('activate')});
      bomDraft=null;bomRows=3;notice.textContent=L(`已保存 ${made.product.code} 第 ${made.version} 版`,`${made.product.code} の第 ${made.version} 版を保存しました`,`Saved ${made.product.code} version ${made.version}`);
    }
    if(action==='bom-import'){
      const file=form.get('file');
      const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
      const r=await api(base()+'/boms/import','POST',{file:{name:file.name,base64}});
      notice.textContent=L(`已导入 ${r.saved} 个产品的新版本`,`${r.saved} 製品の新しい版を取り込みました`,`Imported new versions for ${r.saved} products`)+(r.problems.length?'；'+r.problems.map(tm).join('；'):'');
    }
    if(action==='settings'){await api(base()+'/settings','PUT',{memberMode:form.get('memberMode')});notice.textContent=L('已保存','保存しました','Saved');}
    await load();
  }catch(error){
    notice.textContent=error.message;
    // Inside the edit window the page notice is hidden behind it: say it there too.
    const d=f.closest('dialog');if(d){let m=d.querySelector('.dialog-error');if(!m){m=document.createElement('p');m.className='dialog-error';m.setAttribute('role','alert');d.append(m);}m.textContent=error.message;}
  }
  finally{busy=false;if(button)button.disabled=false;}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role!=='implementer');
  if(!spaces.length)throw Error(L('请先登录并加入企业','先にログインして企業に参加してください','Please sign in and join a company first'));
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;
  // A1: opened from the action catalogue: the BOM tab with the product and quantity filled in.
  const ask=new URLSearchParams(location.search);
  if(ask.get('tab')==='bom')tab='bom';
  await load();
  if(tab==='bom'&&ask.get('product')){const f=root.querySelector('form[data-action="explode"]');if(f){f.elements.product.value=ask.get('product');if(ask.get('qty'))f.elements.qty.value=ask.get('qty');}}
}catch(error){root.textContent=error.message;}
