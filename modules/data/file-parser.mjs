import ExcelJS from 'exceljs';
import {fail} from '../core/values.mjs';
import {decodeText} from '../knowledge/parsers/text-decoder.mjs';

function csv(text){
 const rows=[];let row=[],cell='',quoted=false,closed=false;
 const field=()=>{row.push(cell);cell='';closed=false;if(row.length>50)fail(400,'结构化文件最多50列');};
 const line=()=>{field();if(row.some(x=>x.trim()))rows.push(row);row=[];if(rows.length>5001)fail(400,'结构化文件最多5000行');};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
  else if(c===',')field();
  else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;line();}
  else if(c==='"'&&!cell&&!closed)quoted=true;
  else{if(closed||c==='"')fail(400,'CSV引号格式无效');cell+=c;}
  if(cell.length>4000)fail(400,'结构化字段最多4000字符');
 }
 if(quoted)fail(400,'CSV引号未闭合');if(cell||row.length||closed)line();return rows;
}
export async function parseDataFile(name,buffer,encoding='utf-8'){
 if(buffer.length>1024*1024)fail(413,'结构化文件不能超过1MB');
 let rows;
 if(/\.csv$/i.test(name))rows=csv(decodeText(name,buffer,encoding));
 else if(/\.xlsx$/i.test(name)){
  const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);
  if(book.worksheets.length!==1)fail(400,'结构化文件必须只有一个工作表');
  const sheet=book.worksheets[0];if(sheet.rowCount>5001||sheet.columnCount>50)fail(400,'结构化文件最多5000行和50列');
  rows=[];sheet.eachRow(row=>{
   const values=Array.from({length:sheet.columnCount},(_,i)=>{
    const c=row.getCell(i+1),v=c.value;
    if(c.isMerged||(v!==null&&!['string','number','boolean'].includes(typeof v)))fail(400,'结构化文件不接受公式、日期对象、链接或合并单元格，请先转换为明确文本');
    const text=v===null?'':String(v);if(text.length>4000)fail(400,'结构化字段最多4000字符');return text;
   });if(values.some(v=>v.trim()))rows.push(values);
  });
 }else fail(400,'结构化文件仅支持CSV和XLSX');
 const columns=rows.shift()?.map(x=>x.trim());
 if(!columns?.length||columns.some(x=>!x||x.length>63||x.includes('\0'))||new Set(columns).size!==columns.length)fail(400,'首行必须为非空且不重复的字段名称');
 if(!rows.length||rows.some(r=>r.length!==columns.length))fail(400,'记录为空或各行列数不一致');
 const records=rows.map(row=>Object.fromEntries(columns.map((name,i)=>[name,row[i]])));
 return {catalog:{schema:'file',tables:[{name:'records',estimatedRows:records.length,columns:columns.map(name=>({name,type:records.every(r=>!r[name]||/^-?\d{1,20}(\.\d{1,8})?$/.test(r[name]))?'numeric':'text',nullable:records.some(r=>!r[name])})),keys:[]}]},records};
}

// Mirror the same approved fields and identity predicates used by compileQuery; never expose raw rows.
export function selectFileRows(dataset,plan,principal,records){
 let rows=records.filter(r=>(!dataset.tenantColumn||r[dataset.tenantColumn]===dataset.tenantValue)&&
  (dataset.scope==='enterprise'||dataset.scope==='self'&&r[dataset.scopeColumn]===principal.email||dataset.scope==='department'&&dataset.departments.some(d=>principal.departments.includes(d.id)&&d.value===r[dataset.scopeColumn])));
 for(const f of plan.filters||[])rows=rows.filter(r=>f.operator==='eq'?r[f.column]===f.value:String(r[f.column]).toLowerCase().includes(f.value.toLowerCase()));
 if(plan.operation==='count')return [{count:String(rows.length)}];
 if(plan.operation==='sum'){
  const scale=100000000n;let sum=0n,seen=false;
  for(const r of rows){const value=r[plan.column];if(!value)continue;if(!/^-?\d{1,20}(\.\d{1,8})?$/.test(value))fail(400,'数值格式无法安全求和');const [whole,fraction='']=value.replace('-','').split('.');sum+=(BigInt(whole)*scale+BigInt(fraction.padEnd(8,'0')))*(value.startsWith('-')?-1n:1n);seen=true;}
  const abs=sum<0n?-sum:sum,fraction=String(abs%scale).padStart(8,'0').replace(/0+$/,'');return [{sum:seen?(sum<0n?'-':'')+String(abs/scale)+(fraction?'.'+fraction:''):null}];
 }
 return rows.sort((a,b)=>String(a[dataset.key]).localeCompare(String(b[dataset.key]))).slice(0,plan.limit||50).map(r=>Object.fromEntries(dataset.fields.map(f=>[f.column,r[f.column]])));
}

// A whole workbook for the data tables: every visible sheet that has data, as { name, columns, records }.
// More forgiving than parseDataFile, because people sync the spreadsheets they actually work in:
// dates become YYYY-MM-DD (with the time when there is one), formulas give their last calculated
// value, links and rich text give their text, merged cells repeat their value. Cells stay strings.
export const WORKBOOK_LIMITS=Object.freeze({bytes:10*1024*1024,sheets:20,rows:5000,columns:30,cell:4000});
function workbookCell(v){
 if(v===null||v===undefined)return '';
 if(v instanceof Date){
  const iso=v.toISOString(),day=iso.slice(0,10),time=iso.slice(11,16);
  return time==='00:00'?day:day+' '+time;
 }
 if(typeof v==='number')return Number.isFinite(v)?String(Number(v.toPrecision(15))):'';
 if(typeof v==='string'||typeof v==='boolean')return String(v);
 if('formula' in v||'sharedFormula' in v)return v.result===undefined||v.result===null||(typeof v.result==='object'&&'error' in v.result)?'':workbookCell(v.result);
 if(Array.isArray(v.richText))return v.richText.map(x=>x.text).join('');
 if('text' in v)return workbookCell(v.text);
 return '';
}
export async function parseWorkbook(name,buffer,encoding='utf-8'){
 if(buffer.length>WORKBOOK_LIMITS.bytes)fail(413,'表格文件不能超过 10 MB');
 const grids=[];
 if(/\.csv$/i.test(name))grids.push({name:'',rows:csv(decodeText(name,buffer,encoding))});
 else if(/\.xlsx$/i.test(name)){
  const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);
  for(const sheet of book.worksheets){
   if(sheet.state&&sheet.state!=='visible')continue;
   if(sheet.rowCount>WORKBOOK_LIMITS.rows+50)fail(400,'工作表“'+sheet.name+'”超过 5000 行');
   const width=Math.min(sheet.columnCount,200),rows=[];
   sheet.eachRow({includeEmpty:false},row=>{
    const values=Array.from({length:width},(_,i)=>{const text=workbookCell(row.getCell(i+1).value).replace(/\r\n?/g,'\n');if(text.length>WORKBOOK_LIMITS.cell)fail(400,'工作表“'+sheet.name+'”有单元格超过 4000 字');return text;});
    if(values.some(x=>x.trim()))rows.push(values);
   });
   if(rows.length)grids.push({name:sheet.name,rows});
   if(grids.length>WORKBOOK_LIMITS.sheets)fail(400,'一个文件最多 20 个工作表');
  }
 }else fail(400,'只支持 CSV 和 XLSX');
 const sheets=[];
 for(const grid of grids){
  const label=grid.name?'工作表“'+grid.name+'”':'文件';
  const header=grid.rows.shift();
  // Columns without a name and without data are dropped; a column with data but no name is called 列N.
  const keep=header.map((h,i)=>h.trim()||grid.rows.some(r=>(r[i]||'').trim())).map((k,i)=>k?i:-1).filter(i=>i>=0);
  if(!keep.length)continue;
  if(keep.length>WORKBOOK_LIMITS.columns)fail(400,label+'的列数超过上限（30 列）');
  const used=new Set(),columns=keep.map(i=>{
   let base=(header[i]||'').trim().replace(/[\r\n\t]+/g,' ').slice(0,40)||'列'+(i+1),nameText=base;
   for(let n=2;used.has(nameText.normalize('NFKC').toLowerCase());n++)nameText=base.slice(0,36)+' ('+n+')';
   used.add(nameText.normalize('NFKC').toLowerCase());return nameText;
  });
  if(grid.rows.length>WORKBOOK_LIMITS.rows)fail(400,label+'超过 5000 行');
  const records=grid.rows.map(r=>Object.fromEntries(keep.map((i,k)=>[columns[k],r[i]??''])));
  sheets.push({name:grid.name,columns,records});
 }
 if(!sheets.length)fail(400,'文件里没有数据');
 return {sheets};
}
