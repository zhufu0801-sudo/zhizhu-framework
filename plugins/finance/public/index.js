// Page of the bookkeeping plugin. Same origin as the core; everything from data is escaped.
import {esc} from '/ui/primitives.js';
import {RATES,TYPES,DEFAULT_RATE,textOf} from '/plugins/finance/tax.js';
import {notesFor} from '/plugins/finance/tax-notes.js';
import {confirmBox} from '/ui/dialog.js';
import {noAccessHtml} from '/ui/no-access.js';
const LANGS=['zh-CN','ja','en'];
let lang=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||'zh-CN',tenant='',spaces=[],data=null,month=new Date().toLocaleDateString('sv-SE').slice(0,7),kind='income',busy=false;
if(!LANGS.includes(lang))lang='zh-CN';
let tax=null,taxPeriod='',taxDraft='',assistants=null;
const root=document.querySelector('#finance'),notice=document.querySelector('#notice');
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const MESSAGES={
  '只有企业管理员（以及被允许的编辑者）可以查看账目':['帳簿を見られるのは企業管理者（と許可された編集者）だけです','Only the company administrator (and editors who are allowed) can see the books'],
  '只有企业管理员可以修改记账设置':['記帳の設定を変更できるのは企業管理者だけです','Only the company administrator can change bookkeeping settings'],
  '税务设置无效':['税務の設定が無効です','Invalid tax settings'],
  '税率不在这个国家可用的税率里':['この国で使える税率ではありません','Not a tax rate of this country'],
  '对方的税号或登录号格式不对':['相手先の税番号・登録番号の形式が正しくありません','The other party\'s tax or registration number is not in the right format'],
  '期间须为 YYYY-MM 或 YYYY-Q1…Q4':['期間は YYYY-MM または YYYY-Q1〜Q4 にしてください','The period must be YYYY-MM or YYYY-Q1…Q4'],
  '币种无效':['通貨が無効です','Invalid currency'],
  '金额须为大于 0 的数字':['金額は 0 より大きい数値にしてください','The amount must be a number above 0'],
  '收支类型无效':['収支の種類が無効です','Invalid entry type'],
  '日期须为 YYYY-MM-DD':['日付は YYYY-MM-DD 形式にしてください','Dates must be YYYY-MM-DD'],
  '月份须为 YYYY-MM':['月は YYYY-MM 形式にしてください','Months must be YYYY-MM'],
  '没有这个账户':['この口座はありません','No such account'],
  '账户名称应为 1–30 个字':['口座名は 1〜30 文字にしてください','An account name needs 1–30 characters'],
  '已有同名账户':['同じ名前の口座があります','An account with this name exists'],
  '账户数量已达上限（30 个）':['口座数が上限（30）に達しました','The limit of 30 accounts is reached'],
  '这个账户已有记录，不能删除':['この口座には記録があるため削除できません','This account has entries and cannot be deleted'],
  '分类应为 1–20 个字':['分類は 1〜20 文字にしてください','A category needs 1–20 characters'],
  '文字内容过长':['文字が長すぎます','The text is too long'],
  '没有这条记录':['この記録はありません','No such entry'],
  '数据已变化，请刷新后重试':['データが変更されています。再読み込みしてからやり直してください','The data has changed. Reload and try again'],
  '这条记录已经收付过了':['この記録は入出金済みです','This entry is already settled'],
  '转账需要两个不同的账户':['振替には別々の 2 つの口座が必要です','A transfer needs two different accounts'],
  '已收付的记录需要选择账户':['入出金済みの記録には口座を選んでください','A settled entry needs an account'],
  '插件未启用':['プラグインが有効になっていません','The plugin is not enabled'],
};
const tm=message=>{
  const text=String(message||'');
  if(lang==='zh-CN')return text;
  const key=Object.keys(MESSAGES).find(k=>text===k||text.startsWith(k));
  return key?MESSAGES[key][lang==='ja'?0:1]+text.slice(key.length):text;
};
const base=()=>'/workspaces/'+tenant+'/finance';
const role=()=>spaces.find(s=>s.id===tenant)?.role;
// With a currency chosen, amounts carry it (JP¥ / CN¥ where the language would make ¥ ambiguous).
const money=v=>{if(v===null||v===undefined)return '';const c=data?.settings?.currency;return c?Number(v).toLocaleString(lang,{style:'currency',currency:c}):Number(v).toLocaleString(lang,{minimumFractionDigits:2,maximumFractionDigits:2});};
const CURRENCY_NAMES={CNY:['人民币','人民元','Chinese yuan'],JPY:['日元','日本円','Japanese yen'],USD:['美元','米ドル','US dollar'],EUR:['欧元','ユーロ','Euro'],GBP:['英镑','英ポンド','Pound sterling'],HKD:['港币','香港ドル','Hong Kong dollar'],TWD:['新台币','台湾ドル','New Taiwan dollar'],KRW:['韩元','韓国ウォン','Korean won'],SGD:['新加坡元','シンガポールドル','Singapore dollar']};
const today=()=>new Date().toLocaleDateString('sv-SE');
async function api(p,method='GET',body){
  const r=await fetch('/api'+p,{method,headers:{'Content-Type':'application/json','Accept-Language':lang},body:body===undefined?undefined:JSON.stringify(body)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(Error(tm(v.error||r.status)),{status:r.status});
  return v;
}
const KIND={income:L('收入','収入','Income'),expense:L('支出','支出','Expense'),transfer:L('转账','振替','Transfer')};
const ACCOUNT_KIND={cash:L('现金','現金','Cash'),bank:L('银行','銀行','Bank'),wechat:L('微信','WeChat','WeChat'),alipay:L('支付宝','Alipay','Alipay'),other:L('其他','その他','Other')};
const accountOptions=(selected='')=>data.accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===selected?'selected':''}>${esc(a.name)}</option>`).join('');

// ---- tax ----
const T=c=>textOf(c,lang);
const country=()=>data?.settings?.tax?.country||'';
const TYPE_NAME={general:L('一般纳税人','一般納税者','General taxpayer'),small:L('小规模纳税人','小規模納税者','Small-scale taxpayer'),taxable:L('课税事业者（本则课税）','課税事業者（本則課税）','Taxable business (general method)'),exempt:L('免税事业者','免税事業者','Exempt business')};
const ID_LABEL={CN:L('对方统一社会信用代码（税号）','相手先の統一社会信用コード','Other party\'s tax ID (USCC)'),JP:L('对方的合格发票登记号（T+13 位）','相手先の登録番号（T+13桁）','Other party\'s registration number (T + 13 digits)')};
function taxFields(){
  const c=country();if(!c||kind==='transfer')return '';
  const t=data.settings.tax,rate=DEFAULT_RATE[c][t.type];
  return `<fieldset class="tax-fields"><legend>${L('税','税','Tax')}</legend><div class="grid3">
   <label>${L('税率','税率','Rate')}<select name="taxRate">${RATES[c].map(r=>`<option value="${r}" ${r===rate?'selected':''}>${r}%</option>`).join('')}</select></label>
   <label>${c==='CN'?L('发票号码','発票番号','Invoice number'):L('请求书编号','請求書番号','Invoice number')}<input name="invoiceNo" maxlength="60"></label>
   <label>${ID_LABEL[c]}<input name="partyTaxId" maxlength="40" ${c==='JP'?'placeholder="T1234567890123"':''}></label></div>
   <label class="check"><input type="checkbox" name="taxIncluded" checked>${L('金额含税','金額は税込','The amount includes tax')}</label>
   ${c==='CN'&&kind==='expense'?`<label class="check"><input type="checkbox" name="deductible" checked>${L('可以抵扣（增值税专用发票或可抵扣的数电票）','控除可（専用発票など）','Deductible (special VAT invoice)')}</label>`:''}</fieldset>`;
}
function taxPanel(){
  const c=country();
  if(!c)return data.isOwner?`<section class="panel" id="tax"><h2>${L('税务','税務','Tax')}</h2><p class="muted">${L('在下面的设置里选择中国或日本后，记账时可以记税率、发票号和对方税号，这里会按月算出税额估算，并在申报期限前提醒。','下の設定で中国か日本を選ぶと、記帳時に税率・請求書番号・相手先の番号を記録でき、ここで月ごとの税額の概算と申告期限の通知が使えます。','Choose China or Japan in the settings below to record tax rates, invoice numbers and the other party\'s tax number; this panel then estimates tax by month and reminds you of filing dates.')}</p></section>`:'';
  if(!tax?.summary)return `<section class="panel" id="tax"><h2>${L('税务','税務','Tax')}</h2><p class="muted">…</p></section>`;
  const s=tax.summary,quarter=/Q/.test(taxPeriod);
  const rows=s.rates.map(r=>`<tr><td>${r.kind==='income'?L('销售（销项）','売上','Sales'):L('采购（进项）','仕入','Purchases')}</td><td class="num">${r.rate}%</td><td class="num">${money(r.net)}</td><td class="num">${money(r.tax)}</td></tr>`).join('');
  const probs=s.problems.map(p=>`<li><span class="muted">${esc(p.day)}</span> ${esc(p.party||'')} ${p.amount!==undefined?money(p.amount):''} — ${esc(T(p.code))}${p.share!==undefined?`（${p.share}%）`:''}</li>`).join('');
  const dl=tax.deadlines.slice(0,8).map(d=>`<li><b>${esc(d.day)}</b> ${esc(T(d.code))} <span class="muted">${esc(d.period)}${d.day!==d.nominal?' · '+L('原定 ','本来 ','legally ')+esc(d.nominal):''}</span></li>`).join('');
  return `<section class="panel" id="tax"><h2>${L('税务','税務','Tax')} · ${c==='CN'?L('中国增值税','中国 増値税','China VAT'):L('日本消费税','日本 消費税','Japan consumption tax')} · ${esc(TYPE_NAME[data.settings.tax.type]||'')}</h2>
   <div class="toolbar"><label>${L('期间','期間','Period')}${quarter?`<select id="tax-quarter">${[1,2,3,4].map(q=>`<option value="${taxPeriod.slice(0,4)}-Q${q}" ${taxPeriod.endsWith('Q'+q)?'selected':''}>${taxPeriod.slice(0,4)} Q${q}</option>`).join('')}</select>`:`<input type="month" id="tax-month" value="${esc(taxPeriod)}">`}</label><button type="button" class="secondary" data-tax-quarter>${quarter?L('按月看','月ごとに見る','By month'):L('按季度看','四半期で見る','By quarter')}</button></div>
   <div class="figures">
    <div class="figure"><b>${money(s.salesTax)}</b><span>${L('销项税额','売上税額','Output tax')}</span></div>
    <div class="figure"><b>${money(s.inputTax)}</b><span>${L('进项税额','仕入税額','Input tax')}</span></div>
    <div class="figure"><b>${money(s.deductible)}</b><span>${L('可抵扣','控除できる額','Deductible')}</span></div>
    <div class="figure ${s.estimate>0?'warn':''}"><b>${money(s.estimate)}</b><span>${L('应纳税额（估算）','納付税額（概算）','Tax due (estimate)')}</span></div></div>
   ${s.notes.map(n=>`<p class="muted">${esc(T(n))}</p>`).join('')}
   ${rows?`<div class="scroll"><table><thead><tr><th></th><th class="num">${L('税率','税率','Rate')}</th><th class="num">${L('不含税金额','税抜金額','Net')}</th><th class="num">${L('税额','税額','Tax')}</th></tr></thead><tbody>${rows}</tbody></table></div>`:''}
   ${s.untaxed?`<p class="muted">${L(`本期有 ${s.untaxed} 笔记录没有记税，没算进去。`,`今期は税を記録していない ${s.untaxed} 件があり、計算に入っていません。`,`${s.untaxed} entries of this period have no tax recorded and are left out.`)}</p>`:''}
   ${probs?`<h3>${L('需要处理','要確認','To check')} (${s.problems.length})</h3><ul class="tax-problems">${probs}</ul>`:''}
   <h3>${L('接下来的申报缴纳期限','今後の申告・納付期限','Coming filing and payment dates')}</h3>${dl?`<ul class="tax-dates">${dl}</ul>`:`<p class="muted">${L('120 天内没有。','120 日以内にはありません。','None within 120 days.')}</p>`}
   ${data.isOwner&&assistants?.length?`<form data-action="tax-notes" class="toolbar"><label>${L('让助手能回答税务问题：把“税务要点”加入','税務の質問に答えられるよう「税務のポイント」を追加：','Let an assistant answer tax questions: add the tax notes to')}<select name="assistant">${assistants.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><button class="secondary">${L('加入资料','資料に追加','Add to documents')}</button></form>`:''}
   <p class="muted small">${c==='CN'?L('遇节假日按当地税务局公布的日期顺延。','祝日は現地税務局の公表どおり延長されます。','Dates move for holidays as the local tax bureau announces.'):L('遇周末、日本法定节假日和年末年始（12/29–1/3）顺延到下一个工作日（春分、秋分按推算）。','土日祝・年末年始（12/29〜1/3）は翌営業日にしています（春分・秋分の日は推算）。','Dates on weekends, Japanese holidays and Dec 29 – Jan 3 move to the next working day (equinox days are estimated).')} ${L('这是按记账数据由程序算出的估算，不是申报表；申报以会计或税理士核对后的数字为准。','記帳データからプログラムで計算した概算で、申告書ではありません。申告は会計担当・税理士の確認後の数字で行ってください。','This is an estimate worked out from the books, not a tax return; file with the figures your accountant or tax adviser has checked.')}</p></section>`;
}
function taxSettings(){
  const t=data.settings.tax||{},c=taxDraft||t.country||'';
  const types=c?TYPES[c]:[];
  return `<fieldset class="tax-settings"><legend>${L('税务','税務','Tax')}</legend>
   <label>${L('按哪国税制','税制','Tax system')}<select name="taxCountry" id="tax-country"><option value="">${L('不算税','計算しない','Off')}</option><option value="CN" ${c==='CN'?'selected':''}>${L('中国（增值税）','中国（増値税）','China (VAT)')}</option><option value="JP" ${c==='JP'?'selected':''}>${L('日本（消费税）','日本（消費税）','Japan (consumption tax)')}</option></select></label>
   ${c?`<div class="grid3"><label>${L('纳税人类型','納税者の区分','Taxpayer type')}<select name="taxType">${types.map(x=>`<option value="${x}" ${t.type===x?'selected':''}>${TYPE_NAME[x]}</option>`).join('')}</select></label>
   <label>${L('主体','事業形態','Entity')}<select name="taxEntity"><option value="company" ${t.entity!=='individual'?'selected':''}>${L('公司（法人）','法人','Company')}</option><option value="individual" ${t.entity==='individual'?'selected':''}>${c==='CN'?L('个体工商户','個人工商業者','Sole proprietor'):L('个人事业主','個人事業主','Sole proprietor')}</option></select></label>
   ${c==='JP'?`<label>${L('决算月','決算月','Fiscal year ends in')}<select name="taxFiscalEnd">${Array.from({length:12},(_,i)=>`<option value="${i+1}" ${Number(t.fiscalEnd||3)===i+1?'selected':''}>${i+1}${L('月','月','')}</option>`).join('')}</select></label>`:''}
   <label>${L('提前几天提醒','何日前に通知','Remind days before')}<input name="taxRemindDays" type="number" min="0" max="30" value="${Number.isInteger(t.remindDays)?t.remindDays:7}"></label></div>
   <label class="check"><input type="checkbox" name="taxPayroll" ${t.payroll?'checked':''}>${L('发工资，需要代扣个人所得税','給与を支払い、源泉徴収をしている','We pay salaries and withhold income tax')}</label>
   ${c==='JP'?`<label class="check"><input type="checkbox" name="taxSpecial" ${t.withholdingSpecial?'checked':''}>${L('源泉所得税用纳期特例（半年一次）','源泉所得税の納期の特例（年2回）を受けている','Withholding tax paid twice a year (special rule)')}</label>`:''}
   ${c==='CN'?`<label class="check"><input type="checkbox" name="taxQuarter" ${t.period==='quarter'?'checked':''}>${L('小规模纳税人按季度申报','小規模納税者で四半期申告','Small-scale taxpayer filing quarterly')}</label>`:''}`:''}
  </fieldset>`;
}
function figures(){
  const s=data.summary;
  return `<div class="figures">
   <div class="figure"><b>${money(s.income)}</b><span>${L('本月收入','今月の収入','Income')}</span></div>
   <div class="figure"><b>${money(s.expense)}</b><span>${L('本月支出','今月の支出','Expenses')}</span></div>
   <div class="figure ${s.net<0?'bad':''}"><b>${money(s.net)}</b><span>${L('结余','収支','Net')}</span></div>
   <div class="figure ${s.overdueReceivable?'warn':''}"><b>${money(s.receivable)}</b><span>${L('应收未收','未回収','Receivable')}${s.overdueReceivable?' · '+L('逾期 ','期限超過 ','overdue ')+money(s.overdueReceivable):''}</span></div>
   <div class="figure ${s.overduePayable?'warn':''}"><b>${money(s.payable)}</b><span>${L('应付未付','未払い','Payable')}${s.overduePayable?' · '+L('逾期 ','期限超過 ','overdue ')+money(s.overduePayable):''}</span></div></div>`;
}
function entryForm(){
  const cats=kind==='transfer'?[]:data.settings.categories[kind];
  return `<section class="panel"><h2>${L('记一笔','記帳する','Record an entry')}</h2>
  ${data.accounts.length?`<form data-action="entry">
   <div class="segmented" role="radiogroup">${Object.entries(KIND).map(([k,v])=>`<label><input type="radio" name="kind" value="${k}" ${k===kind?'checked':''}><span>${v}</span></label>`).join('')}</div>
   <div class="grid3">
    <label>${L('金额','金額','Amount')}<input name="amount" required inputmode="decimal"></label>
    ${kind==='transfer'?`<label>${L('从账户','振替元','From account')}<select name="account">${accountOptions()}</select></label><label>${L('到账户','振替先','To account')}<select name="to">${accountOptions(data.accounts[1]?.id)}</select></label>`
    :`<label>${L('分类','分類','Category')}<select name="category">${cats.map(c=>`<option>${esc(c)}</option>`).join('')}</select></label>
      <label>${L('对方','相手先','Party')}<input name="party" maxlength="80" placeholder="${kind==='income'?L('客户','顧客','Customer'):L('供应商、员工等','仕入先・従業員など','Supplier, staff …')}"></label>`}
    <label>${L('日期','日付','Date')}<input name="day" type="date" value="${today()}"></label>
    ${kind==='transfer'?'':`<label>${L('账户','口座','Account')}<select name="account">${accountOptions()}</select></label>
    <label>${L('到期日（未收付时）','期日（未入出金の場合）','Due date (if not settled)')}<input name="due" type="date"></label>`}
   </div>
   ${kind==='transfer'?'':`<label class="check"><input type="checkbox" name="unpaid">${kind==='income'?L('还没收到钱（记为应收）','まだ入金されていない（売掛金として記録）','Not received yet (record as receivable)'):L('还没付钱（记为应付）','まだ支払っていない（買掛金として記録）','Not paid yet (record as payable)')}</label>`}
   ${taxFields()}
   <label>${L('备注','備考','Note')}<input name="note" maxlength="1000"></label>
   <button class="primary">${L('记账','記帳','Record')}</button></form>`
  :`<p class="muted">${L('先在下面添加一个账户（例如现金、银行卡、微信）。','まず下で口座（現金・銀行・WeChat など）を追加してください。','Add an account first (cash, bank, WeChat …) below.')}</p>`}</section>`;
}
function entriesTable(list,withSettle){
  if(!list.length)return `<p class="muted">${L('没有记录。','記録はありません。','No entries.')}</p>`;
  return `<div class="scroll"><table><thead><tr><th>${L('日期','日付','Date')}</th><th>${L('类型','種類','Type')}</th><th>${L('分类','分類','Category')}</th><th class="num">${L('金额','金額','Amount')}</th><th>${L('账户','口座','Account')}</th><th>${L('对方','相手先','Party')}</th><th>${L('备注','備考','Note')}</th><th></th></tr></thead><tbody>
  ${list.map(e=>`<tr><td>${esc(e.paidDay||e.day)}${e.due?`<br><span class="muted">${L('到期 ','期日 ','due ')}${esc(e.due)}</span>`:''}</td><td><span class="pill ${e.kind}">${KIND[e.kind]}</span>${e.overdue?` <span class="pill warn">${L('逾期','期限超過','Overdue')}</span>`:''}</td><td>${esc(e.category)}</td><td class="num">${money(e.amount)}${e.tax?`<br><span class="muted small">${L('税','税','tax')} ${e.tax.rate}% ${money(e.tax.tax)}</span>`:''}</td><td>${esc(e.account?.name||'')}${e.to?' → '+esc(e.to.name):''}</td><td>${esc(e.party)}</td><td>${esc(e.note)}</td>
  <td>${withSettle&&e.status==='unpaid'?`<form class="row" data-action="settle" data-id="${esc(e.id)}" data-revision="${e.revision}"><select name="account">${accountOptions()}</select><button class="secondary">${e.kind==='income'?L('已收款','入金済み','Received'):L('已付款','支払済み','Paid')}</button></form>`:`<form data-action="delete" data-id="${esc(e.id)}" data-revision="${e.revision}"><button class="secondary" aria-label="${L('删除','削除','Delete')}">${L('删除','削除','Delete')}</button></form>`}</td></tr>`).join('')}</tbody></table></div>`;
}
function render(){
  document.documentElement.lang=lang;
  const header=`<header><strong>${L('记账','記帳','Bookkeeping')}</strong><nav><a href="/">${L('工作台','管理画面','Workbench')}</a><a href="/portal">${L('员工入口','従業員ポータル','Employee portal')}</a><select id="language" aria-label="Language">${LANGS.map(x=>`<option value="${x}" ${x===lang?'selected':''}>${{'zh-CN':'简体中文',ja:'日本語',en:'English'}[x]}</option>`).join('')}</select></nav></header>`;
  if(!data){root.innerHTML=header;return;}
  const open=data.entries.filter(e=>e.status==='unpaid'),done=data.entries.filter(e=>e.status==='paid');
  root.innerHTML=`${header}<main class="content finance"><label>${L('企业','企業','Company')}<select id="tenant">${spaces.map(s=>`<option value="${esc(s.id)}" ${s.id===tenant?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
  <h1>${L('记账','記帳','Bookkeeping')}</h1>
  <p class="intro muted">${L('按收付日期记录的简单流水账，用来看清每月进出和谁还欠钱。不是正式的会计账簿，报税以会计的账为准。','入出金日で記録する簡単な帳簿です。毎月の出入りと未回収・未払いを把握するためのもので、正式な会計帳簿ではありません。','A simple cash book by settlement date, to see each month’s money in and out and who still owes what. Not a formal ledger; for taxes use your accountant’s books.')}</p>
  <div class="toolbar"><label>${L('月份','月','Month')}<input type="month" id="month" value="${esc(month)}"></label><button class="secondary" type="button" data-export>${L('导出本月 CSV','今月を CSV 出力','Export this month as CSV')}</button></div>
  ${figures()}
  ${entryForm()}
  ${taxPanel()}
  <section class="panel"><h2>${L('应收应付','売掛・買掛','Receivables and payables')} (${open.length})</h2>${entriesTable(open,true)}</section>
  <section class="panel"><h2>${L('本月流水','今月の明細','This month')} (${done.length})</h2>${entriesTable(done,false)}</section>
  <section class="panel"><h2>${L('账户','口座','Accounts')}</h2>
   <div class="accounts">${data.accounts.map(a=>`<div class="account"><span class="muted">${esc(a.name)} · ${ACCOUNT_KIND[a.kind]}</span><b>${money(a.balance)}</b></div>`).join('')}</div>
   <form data-action="account" class="toolbar" style="margin-top:14px"><label>${L('账户名称','口座名','Account name')}<input name="name" required maxlength="30"></label><label>${L('类型','種類','Type')}<select name="kind">${Object.entries(ACCOUNT_KIND).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>${L('期初余额','期首残高','Opening balance')}<input name="opening" inputmode="decimal"></label><button class="secondary">${L('添加账户','口座を追加','Add account')}</button></form></section>
  ${data.isOwner?`<section class="panel"><h2>${L('设置','設定','Settings')}</h2><form data-action="settings">
   <label class="check"><input type="checkbox" name="editors" ${data.settings.editors?'checked':''}>${L('允许编辑者查看和记账','編集者による閲覧と記帳を許可','Let editors see the books and record entries')}</label>
   <label>${L('币种（所有金额都按这个币种记）','通貨（すべての金額はこの通貨で記録）','Currency (all amounts are in this currency)')}<select name="currency"><option value="">${L('未设置','未設定','Not set')}</option>${Object.entries(CURRENCY_NAMES).map(([code,n])=>`<option value="${code}" ${data.settings.currency===code?'selected':''}>${code} · ${esc(L(...n))}</option>`).join('')}</select></label>
   <label>${L('收入分类（用逗号分隔）','収入の分類（カンマ区切り）','Income categories (comma-separated)')}<input name="income" value="${esc(data.settings.categories.income.join('，'))}"></label>
   <label>${L('支出分类（用逗号分隔）','支出の分類（カンマ区切り）','Expense categories (comma-separated)')}<input name="expense" value="${esc(data.settings.categories.expense.join('，'))}"></label>
   ${taxSettings()}
   <button class="secondary">${L('保存','保存','Save')}</button></form></section>`:''}
  </main>`;
}
async function load(){
  data=await api(base()+'?month='+month);
  if(!taxPeriod)taxPeriod=month;
  tax=country()?await api(base()+'/tax?period='+encodeURIComponent(taxPeriod)).catch(()=>null):null;
  if(country()&&data.isOwner&&assistants===null)assistants=await api('/workspaces/'+tenant+'/assistants').then(v=>(Array.isArray(v)?v:v.assistants||[]).map(a=>({id:a.id,name:a.name}))).catch(()=>[]);
  render();
  if(location.hash==='#tax')document.getElementById('tax')?.scrollIntoView();
}
const readNumber=v=>v===''||v===null?null:Number(String(v).replace(/[,，\s]/g,''));
root.addEventListener('change',async e=>{
  try{
    if(e.target.id==='language'){lang=e.target.value;(localStorage.setItem('zz_portal_locale',lang),localStorage.setItem('zz_locale',lang));location.reload();}
    if(e.target.id==='tenant'){tenant=e.target.value;localStorage.setItem('zz_workspace',tenant);assistants=null;await load();}
    if(e.target.id==='month'&&e.target.value){month=e.target.value;await load();}
    if(e.target.name==='kind'&&e.target.type==='radio'){kind=e.target.value;render();}
    if(e.target.id==='tax-month'&&e.target.value){taxPeriod=e.target.value;await load();}
    if(e.target.id==='tax-quarter'){taxPeriod=e.target.value;await load();}
    if(e.target.id==='tax-country'){taxDraft=e.target.value||'';const keep=root.querySelector('[data-action="settings"]');const v=keep?Object.fromEntries(new FormData(keep)):{};render();const f=root.querySelector('[data-action="settings"]');for(const [k,x] of Object.entries(v))if(f?.elements[k]&&f.elements[k].type!=='checkbox'&&k!=='taxCountry'&&!k.startsWith('tax'))f.elements[k].value=x;}
  }catch(error){notice.textContent=error.message;}
});
root.addEventListener('click',async e=>{
  if(e.target.closest('[data-tax-quarter]')){const y=taxPeriod.slice(0,4),m=Number(taxPeriod.slice(5,7))||1;taxPeriod=/Q/.test(taxPeriod)?y+'-'+String((Number(taxPeriod.slice(6))-1)*3+1).padStart(2,'0'):y+'-Q'+Math.ceil(m/3);try{await load();}catch(error){notice.textContent=error.message;}return;}
  const t=e.target.closest('[data-export]');if(!t)return;
  try{const r=await api(base()+'/export?month='+month+'&lang='+encodeURIComponent(lang));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['﻿'+r.csv],{type:'text/csv'}));a.download=r.filename;a.click();URL.revokeObjectURL(a.href);}
  catch(error){notice.textContent=error.message;}
});
root.addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target,form=new FormData(f),action=f.dataset.action;
  if(busy)return;busy=true;notice.textContent='';
  try{
    if(action==='entry'){
      const unpaid=form.has('unpaid');
      const taxed=country()&&kind!=='transfer'?{tax:{rate:Number(form.get('taxRate')),included:form.has('taxIncluded'),invoiceNo:form.get('invoiceNo')||'',partyTaxId:form.get('partyTaxId')||'',...(form.has('deductible')||kind!=='expense'||country()!=='CN'?{}:{deductible:false})}}:{};
      await api(base()+'/entries','POST',{kind,amount:readNumber(form.get('amount')),category:form.get('category'),party:form.get('party'),day:form.get('day'),due:unpaid?form.get('due'):'',paid:!unpaid,account:form.get('account'),to:form.get('to'),note:form.get('note'),...taxed});
      notice.textContent=L('已记账','記帳しました','Recorded');
    }
    if(action==='tax-notes'){
      // The notes go in as an ordinary document of that assistant (same checks as the knowledge page), with one question to check it.
      const n=notesFor(country(),lang==='ja'?'ja':'zh-CN'),aid=form.get('assistant');
      await api('/workspaces/'+tenant+'/assistants/'+aid+'/docs','POST',{name:n.name,category:L('税务','税務','Tax'),access:'all',text:n.text});
      await api('/workspaces/'+tenant+'/assistants/'+aid+'/tests','POST',{question:n.question,expected:n.expected}).catch(()=>{});
      notice.textContent=L('已加入助手的资料；发布新版本后员工就能问到。','アシスタントの資料に追加しました。新しい版を公開すると従業員が質問できます。','Added to the assistant\'s documents; publish a new version so employees can ask.');
    }
    if(action==='settle'){await api(base()+'/entries/'+f.dataset.id+'/settle','POST',{account:form.get('account'),revision:Number(f.dataset.revision)});notice.textContent=L('已登记收付','入出金を登録しました','Settled');}
    if(action==='delete'){if(!await confirmBox(L('删除这条记录？','この記録を削除しますか？','Delete this entry?')))return;await api(base()+'/entries/'+f.dataset.id,'DELETE',{revision:Number(f.dataset.revision)});}
    if(action==='account'){await api(base()+'/accounts','POST',{name:form.get('name'),kind:form.get('kind'),opening:readNumber(form.get('opening'))});notice.textContent=L('已添加','追加しました','Added');}
    if(action==='settings'){
      const list=v=>String(v||'').split(/[,，、]/).map(x=>x.trim()).filter(Boolean);
      const c=form.get('taxCountry')||'';
      const taxSet=!c?{country:''}:{country:c,type:form.get('taxType')||TYPES[c][0],entity:form.get('taxEntity')||'company',...(c==='JP'?{fiscalEnd:Number(form.get('taxFiscalEnd')||3)}:{}),remindDays:Number(form.get('taxRemindDays')||7),payroll:form.has('taxPayroll'),withholdingSpecial:form.has('taxSpecial'),period:form.has('taxQuarter')?'quarter':'month'};
      await api(base()+'/settings','PUT',{editors:form.has('editors'),currency:form.get('currency')||'',categories:{income:list(form.get('income')),expense:list(form.get('expense'))},tax:taxSet});
      taxDraft='';
      notice.textContent=L('已保存','保存しました','Saved');
    }
    await load();
  }catch(error){notice.textContent=error.message;}
  finally{busy=false;}
});
try{
  spaces=(await api('/me')).workspaces.filter(x=>x.role==='owner'||x.role==='editor');
  if(!spaces.length)throw Object.assign(Error(''),{status:403});
  tenant=spaces.find(s=>s.id===localStorage.getItem('zz_workspace'))?.id??spaces[0].id;await load();
}catch(error){render();if(error.status===403&&!data)root.insertAdjacentHTML('beforeend',noAccessHtml(lang,'owner'));else notice.textContent=error.message;}
