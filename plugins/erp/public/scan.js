// Scanning page for a paired device (phone, PDA, tablet with a scanner in keyboard mode). No sign-in:
// the device key from the pairing link is kept on the device and sent with every request.
// Every scan is put in a local queue first and removed once the server has it, so a scan made without
// network is sent when the network is back; its id makes a resend count once.
import {confirmBox} from '/ui/dialog.js';
const KEY='zz_erp_device',QUEUE='zz_erp_queue',PREFS='zz_erp_prefs';
const lang=(()=>{const s=localStorage.getItem('zz_portal_locale')||localStorage.getItem('zz_locale')||navigator.language||'zh-CN';return s.startsWith('ja')?'ja':s.startsWith('en')?'en':'zh-CN';})();
document.documentElement.lang=lang;
const L=(z,j,e)=>lang==='ja'?j:lang==='en'?e:z;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const root=document.querySelector('#scan');
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d;}catch{return d;}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));}catch{}};

// Pairing: the link carries #t=<company>&k=<device key>. It is stored and removed from the address bar.
const hash=new URLSearchParams(location.hash.slice(1));
if(hash.get('t')&&hash.get('k')){write(KEY,{tenant:hash.get('t'),token:hash.get('k')});history.replaceState(null,'',location.pathname);}
let device=read(KEY,null),me=null,queue=read(QUEUE,[]),recent=[],prefs={direction:'in',worker:'',confirm:false,...read(PREFS,{})},pending=null,flash='',sending=false;
const hook=name=>'/hooks/erp/'+encodeURIComponent(device.tenant)+'/'+name;
async function call(name,body){
  const r=await fetch(hook(name),{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Device-Token':device.token},body:body?JSON.stringify(body):undefined});
  let v={};try{v=await r.json();}catch{}
  if(!r.ok){const e=Error(v.error||('HTTP '+r.status));e.status=r.status;throw e;}
  return v;
}
const uid=()=>(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,12)).replace(/[^A-Za-z0-9_-]/g,'');
const statusText=s=>({synced:L('已写入 ERP','ERP に反映','In the ERP'),pending:L('已收下，ERP 暂时连不上，会自动补发','受付済み。ERP に接続できないため後で自動送信','Received; the ERP is unreachable, it will be sent later'),unmapped:L('已记下，条码还没有对应物料','記録済み。バーコードの品目が未登録','Kept; the barcode has no item yet'),manual:L('已收下，将由管理员导入 ERP','受付済み。管理者が ERP に取り込みます','Received; an administrator imports it into the ERP'),failed:L('ERP 没有接受','ERP が受け付けませんでした','The ERP refused it'),queued:L('没有网络，已存在本机，联网后自动发送','オフライン。端末に保存し、接続後に自動送信','Offline: kept on this device, sent when online')})[s]||s;
function beep(ok){
  try{navigator.vibrate?.(ok?60:[80,60,80]);const a=new AudioContext(),o=a.createOscillator(),g=a.createGain();o.frequency.value=ok?1320:330;g.gain.value=.08;o.connect(g).connect(a.destination);o.start();o.stop(a.currentTime+(ok?.09:.3));o.onended=()=>a.close();}catch{}
}

function render(){
  if(!device){root.innerHTML=`<section class="pair"><h1>${L('这台设备还没有配对','この端末はまだペアリングされていません','This device is not paired yet')}</h1><p>${L('请企业负责人在电脑上打开“ERP 与扫码 → 扫码设备”，登记这台设备，然后在这台设备上打开生成的配对链接。','企業の責任者がパソコンで「ERP とバーコード → 読み取り端末」からこの端末を登録し、作成されたペアリングリンクをこの端末で開いてください。','Ask the company owner to register this device under "ERP and scanning → Scanning devices" on a computer, then open the pairing link on this device.')}</p></section>`;return;}
  const place=me?`<div class="place"><span>${esc(me.factory?.code||'')} ${esc(me.factory?.name||'')}</span><strong>${esc(me.warehouse?.code||'')} ${esc(me.warehouse?.name||'')}</strong><small>${esc(me.name)}</small></div>`:`<div class="place"><small>${L('连接中…','接続中…','Connecting…')}</small></div>`;
  const waiting=queue.length?`<p class="offline" role="status">${L('本机还有 '+queue.length+' 条等待发送','端末に送信待ちが '+queue.length+' 件あります',queue.length+' scans waiting on this device')}</p>`:'';
  const confirmBox=pending?`<section class="confirm"><p class="what"><strong>${esc(pending.code||pending.barcode)}</strong> ${esc(pending.name||'')}</p>${pending.gs1?`<p>${pending.gs1.qty?L('每张标签 ','ラベル 1 枚あたり ','Per label ')+esc(pending.gs1.qty)+' · ':''}${pending.gs1.lot?L('批号 ','ロット ','Lot ')+esc(pending.gs1.lot)+' · ':''}${pending.gs1.expiry?L('有效期 ','期限 ','Expiry ')+esc(pending.gs1.expiry):''}</p>`:''}<p>${pending.known?L('当前库存','現在の在庫','Stock now')+'：'+(pending.stock===null?'—':esc(pending.stock)+' '+esc(pending.unit)):L('条码还没有对应物料，提交后会先记下','品目が未登録のバーコードです。送信すると記録されます','The barcode has no item yet; it will be kept')}</p><div class="actions"><button class="go" data-action="confirm">${pending.direction==='out'?L('确认出库','出庫を確定','Confirm issue'):L('确认入库','入庫を確定','Confirm receipt')} × ${esc(pending.gs1?.qty?pending.gs1.qty*pending.qty:pending.qty)}</button><button data-action="cancel">${L('取消','取消','Cancel')}</button></div></section>`:'';
  root.innerHTML=`${place}
  <div class="dir" role="radiogroup" aria-label="${L('方向','区分','Direction')}"><button role="radio" class="in" aria-checked="${prefs.direction==='in'}" data-dir="in">${L('入库','入庫','Receipt')}</button><button role="radio" class="out" aria-checked="${prefs.direction==='out'}" data-dir="out">${L('出库','出庫','Issue')}</button></div>
  <form id="f" autocomplete="off"><label class="qty">${L('数量','数量','Qty')}<input id="qty" inputmode="decimal" value="1"></label><label class="code">${L('扫码或输入条码，回车提交','バーコードを読み取るか入力して Enter','Scan or type a barcode, then Enter')}<input id="barcode" autofocus enterkeyhint="send"></label><button class="send">${L('提交','送信','Send')}</button></form>
  <button class="cam" data-action="camera">${L('用摄像头扫码','カメラで読み取る','Scan with the camera')}</button>
  ${confirmBox}
  <p class="flash ${flash.split(':')[0]}" role="status" aria-live="assertive">${esc(flash.slice(flash.indexOf(':')+1))}</p>
  ${waiting}
  <ol class="recent">${recent.map(r=>`<li class="s-${esc(r.status)}"><span class="d">${r.direction==='out'?'−':'+'}${esc(r.qty)}</span><span class="c">${esc(r.code||r.barcode)}<small>${esc(r.name||'')}${r.lot?' · '+L('批号','ロット','Lot')+' '+esc(r.lot):''}${r.expiry?' · '+L('有效期','期限','Expiry')+' '+esc(r.expiry):''}</small></span><span class="st">${esc(statusText(r.status))}${r.lastError&&r.status!=='unmapped'?'<small>'+esc(r.lastError)+'</small>':''}</span></li>`).join('')}</ol>
  <details class="opts"><summary>${L('设置','設定','Settings')}</summary><label>${L('作业人（会写进记录）','作業者（記録に残ります）','Worker (saved with each scan)')}<input id="worker" value="${esc(prefs.worker)}" maxlength="40"></label><label class="check"><input type="checkbox" id="confirmMode" ${prefs.confirm?'checked':''}> ${L('提交前先显示物料和库存，再确认','送信前に品目と在庫を表示して確認する','Show the item and stock before confirming')}</label><button data-action="unpair" class="danger">${L('解除这台设备的配对','この端末のペアリングを解除','Unpair this device')}</button></details>`;
  if(!pending)focus();
}
const focus=()=>{if(document.body.classList.contains('camera-on'))return;const el=document.querySelector('#barcode');if(el&&document.activeElement?.id!=='worker'&&document.activeElement?.id!=='qty')el.focus();};
function show(text,ok){flash=(ok?'ok':'bad')+':'+text;beep(ok);}

// Sends everything waiting on this device, oldest first. A refusal (4xx) is final; no network keeps it.
async function flush(){
  if(sending||!queue.length||!device)return;
  sending=true;
  const before=queue.length+flash;
  try{
    while(queue.length){
      const item=queue[0];
      try{
        const result=await call('scan',item);
        recent=[{...result},...recent.filter(r=>r.clientId!==item.clientId)].slice(0,15);
        queue.shift();write(QUEUE,queue);
        const ok=['synced','pending','manual'].includes(result.status);
        if(item.fresh)show((result.code||result.barcode)+' '+(item.direction==='out'?'−':'+')+(result.qty??item.qty)+'：'+statusText(result.status),ok);
      }catch(error){
        if(error.status===401){device=null;write(KEY,null);break;}
        if(error.status>=400&&error.status<500&&error.status!==429){queue.shift();write(QUEUE,queue);show(error.message,false);continue;}
        if(item.fresh){show(statusText('queued'),false);item.fresh=false;write(QUEUE,queue);}
        break;
      }
    }
  }finally{sending=false;if(queue.length+flash!==before||!device)render();}
}
async function submit(barcode,qty){
  const item={clientId:uid(),barcode,qty,direction:prefs.direction,worker:prefs.worker,fresh:true};
  queue.push(item);write(QUEUE,queue);
  recent=[{...item,status:'queued'},...recent].slice(0,15);
  render();
  await flush();
}

const qtyOf=text=>Number(String(text??'').trim().replace(',','.')||'1');
root.addEventListener('submit',async e=>{
  e.preventDefault();
  await take(document.querySelector('#barcode').value.trim(),qtyOf(document.querySelector('#qty').value));
});
// One barcode from the keyboard (or a scanner in keyboard mode) or from the camera.
async function take(barcode,qty){
  if(!barcode)return;
  if(!(qty>0)){show(L('数量须为大于 0 的数字','数量は 0 より大きい数値にしてください','The quantity must be above 0'),false);render();return;}
  if(prefs.confirm){
    try{pending={...(await call('lookup',{barcode})),qty,direction:prefs.direction};}
    catch(error){pending={barcode,qty,direction:prefs.direction,known:false};if(error.status===401){device=null;write(KEY,null);}}
    render();document.querySelector('[data-action="confirm"]')?.focus();return;
  }
  await submit(barcode,qty);
}
root.addEventListener('click',async e=>{
  const el=e.target.closest('button');if(!el)return;
  if(el.dataset.dir){prefs.direction=el.dataset.dir;write(PREFS,prefs);render();return;}
  const action=el.dataset.action;
  if(action==='confirm'){const p=pending;pending=null;await submit(p.barcode,p.qty);}
  if(action==='cancel'){pending=null;render();}
  if(action==='camera')camera.open();
  if(action==='unpair'&&await confirmBox(L('解除后要重新打开配对链接才能扫码。','解除すると、再度ペアリングリンクを開くまで読み取りできません。','After unpairing, the pairing link is needed again.'))){device=null;write(KEY,null);render();}
});
root.addEventListener('change',e=>{
  if(e.target.id==='worker'){prefs.worker=e.target.value.trim().slice(0,40);write(PREFS,prefs);}
  if(e.target.id==='confirmMode'){prefs.confirm=e.target.checked;write(PREFS,prefs);}
});
// A scanner in keyboard mode types into whatever has focus: bring it back to the barcode field.
document.addEventListener('keydown',e=>{if(!pending&&e.target===document.body)focus();});
// Enter in the quantity field moves to the barcode instead of sending an empty scan.
root.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='qty'){e.preventDefault();document.querySelector('#barcode').focus();}});
window.addEventListener('online',flush);
setInterval(flush,10000);

// ---- camera scanning: the browser's own barcode reader where it has one (Chrome on Android), otherwise
// ZXing (Apache-2.0, served with the plugin). Browsers allow the camera only on https or on localhost.
const FORMATS=['code_128','code_39','code_93','codabar','ean_13','ean_8','upc_a','upc_e','itf','qr_code','data_matrix'];
const camera=(()=>{
  const box=document.querySelector('#camera');
  let stream=null,timer=0,reader=null,last={text:'',at:0},seen={text:'',n:0},qty=1,busy=false;
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d',{willReadFrequently:true});
  async function nativeReader(){
    if(!('BarcodeDetector' in window))return null;
    try{const ok=(await BarcodeDetector.getSupportedFormats()).filter(f=>FORMATS.includes(f));if(!ok.length)return null;const d=new BarcodeDetector({formats:ok});return async video=>(await d.detect(video))[0]?.rawValue||'';}catch{return null;}
  }
  async function zxingReader(){
    const z=await import('/plugins/erp/zxing.js');
    const r=new z.MultiFormatReader(),hints=new Map();
    const F=z.BarcodeFormat;
    hints.set(z.DecodeHintType.POSSIBLE_FORMATS,[F.CODE_128,F.CODE_39,F.CODE_93,F.CODABAR,F.EAN_13,F.EAN_8,F.UPC_A,F.UPC_E,F.ITF,F.QR_CODE,F.DATA_MATRIX]);
    hints.set(z.DecodeHintType.TRY_HARDER,true);
    r.setHints(hints);
    return async video=>{
      // The middle of the picture, where the guide box is: smaller and faster to read.
      const w=video.videoWidth,h=video.videoHeight;if(!w||!h)return '';
      const cw=Math.round(w*.8),ch=Math.round(h*.6),scale=Math.min(1,960/cw);
      canvas.width=Math.round(cw*scale);canvas.height=Math.round(ch*scale);
      g.drawImage(video,(w-cw)/2,(h-ch)/2,cw,ch,0,0,canvas.width,canvas.height);
      const rgba=g.getImageData(0,0,canvas.width,canvas.height).data,lum=new Uint8ClampedArray(canvas.width*canvas.height);
      for(let i=0,j=0;j<lum.length;i+=4,j++)lum[j]=(rgba[i]*77+rgba[i+1]*150+rgba[i+2]*29)>>8;
      try{return r.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(lum,canvas.width,canvas.height)))).getText();}
      catch{return '';}finally{r.reset();}
    };
  }
  function view(message=''){
    const dir=prefs.direction==='out';
    box.innerHTML=`<div class="cam-top ${dir?'out':'in'}"><strong>${dir?L('出库','出庫','Issue'):L('入库','入庫','Receipt')}</strong><label>${L('数量','数量','Qty')} <input id="camQty" inputmode="decimal" value="${esc(qty)}"></label><button data-cam="close">${L('关闭','閉じる','Close')}</button></div>
      <div class="cam-view"><video playsinline muted autoplay></video><div class="guide"></div></div>
      <p class="cam-msg" role="status" aria-live="assertive">${esc(message||L('把条码放进框里','バーコードを枠に入れてください','Hold the barcode inside the frame'))}</p>
      <div class="cam-tools"><button data-cam="torch" hidden>${L('补光','ライト','Light')}</button></div>`;
  }
  const say=text=>{const p=box.querySelector('.cam-msg');if(p)p.textContent=text;};
  async function open(){
    if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){show(L('这个地址不能用摄像头：浏览器只允许在 https 地址上用摄像头。请用扫码枪，或请管理员给知筑配 https 地址。','このアドレスではカメラを使えません。ブラウザーは https のアドレスでのみカメラを許可します。スキャナーを使うか、管理者に https のアドレスを設定してもらってください。','The camera is not available on this address: browsers allow it only on https. Use a scanner, or ask the administrator for an https address.'),false);render();return;}
    qty=qtyOf(document.querySelector('#qty')?.value);if(!(qty>0))qty=1;
    box.hidden=false;document.body.classList.add('camera-on');view();
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
    }catch(error){close();show(error?.name==='NotAllowedError'?L('没有得到摄像头权限：请在浏览器设置里允许这个网站使用摄像头','カメラの許可がありません。ブラウザーの設定でこのサイトにカメラを許可してください','No camera permission: allow this site to use the camera in the browser settings'):L('打不开摄像头','カメラを開けません','Cannot open the camera'),false);render();return;}
    const video=box.querySelector('video');video.srcObject=stream;
    const track=stream.getVideoTracks()[0];
    try{const caps=track.getCapabilities?.()||{};if(caps.focusMode?.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]});if(caps.torch)box.querySelector('[data-cam="torch"]').hidden=false;}catch{}
    try{await video.play();}catch{}
    reader=reader||await nativeReader()||await zxingReader().catch(()=>null);
    if(!reader){close();show(L('这个浏览器读不了条码','このブラウザーではバーコードを読めません','This browser cannot read barcodes'),false);render();return;}
    loop(video);
  }
  function loop(video){
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(!stream)return;
      if(!busy&&video.readyState>=2){
        busy=true;
        const text=(await reader(video).catch(()=>''))?.trim();
        busy=false;
        // The same value in two frames in a row, so that a half-seen barcode is not taken.
        if(text){seen=seen.text===text?{text,n:seen.n+1}:{text,n:1};}else seen={text:'',n:0};
        // A barcode that stays in view is taken once; taking it away and showing it again counts again.
        const again=text&&last.text===text&&Date.now()-last.at<1500;
        if(again)last.at=Date.now();
        if(text&&seen.n>=2&&!again){
          last={text,at:Date.now()};seen={text:'',n:0};
          const q=qtyOf(box.querySelector('#camQty')?.value);
          say(text+' '+(prefs.direction==='out'?'−':'+')+q);
          if(prefs.confirm){close();await take(text,q);return;}
          take(text,q).then(()=>say(text+' '+(prefs.direction==='out'?'−':'+')+q+'：'+(recent.find(r=>r.barcode===text)?statusText(recent.find(r=>r.barcode===text).status):'')));
        }
      }
      loop(video);
    },120);
  }
  function close(){
    clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;
    box.hidden=true;box.innerHTML='';document.body.classList.remove('camera-on');
    render();
  }
  box.addEventListener('click',async e=>{
    const b=e.target.closest('[data-cam]');if(!b)return;
    if(b.dataset.cam==='close')close();
    if(b.dataset.cam==='torch'){const t=stream?.getVideoTracks()[0];const on=b.getAttribute('aria-pressed')!=='true';try{await t.applyConstraints({advanced:[{torch:on}]});b.setAttribute('aria-pressed',on);}catch{}}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream)close();});
  return {open,close,get on(){return !!stream;}};
})();

async function start(){
  render();
  if(!device)return;
  try{me=await call('device');}
  catch(error){if(error.status===401){device=null;write(KEY,null);}else show(statusText('queued'),false);}
  render();
  flush();
}
start();
