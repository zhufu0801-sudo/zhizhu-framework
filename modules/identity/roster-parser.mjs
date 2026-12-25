import ExcelJS from 'exceljs';
import { fail, str } from '../core/values.mjs';
import { decodeText } from '../knowledge/parsers/text-decoder.mjs';

// Deliberately small, strict CSV grammar: quoted commas/newlines and doubled quotes.
function csv(text) {
  const rows = []; let row = [], cell = '', quoted = false, closed = false;
  function field() { row.push(cell); cell = ''; closed = false; if (row.length > 4) fail(400, '名单只允许四列'); }
  function line() { field(); if (row.some(x => x.trim())) rows.push(row); row = []; if (rows.length > 301) fail(400, '每批最多300人'); }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; closed = true; } }
      else cell += c;
    } else if (c === ',') field();
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; line(); }
    else if (c === '"' && !cell && !closed) quoted = true;
    else { if (closed || c === '"') fail(400, 'CSV引号格式无效'); cell += c; }
    if (cell.length > 1000) fail(400, '名单字段过长');
  }
  if (quoted) fail(400, 'CSV引号未闭合');
  if (cell || row.length || closed) line();
  return rows;
}

export async function parseRoster(name, buffer, encoding = 'utf-8') {
  if (buffer.length > 1024 * 1024) fail(413, '员工名单不能超过1MB');
  let rows;
  if (/\.csv$/i.test(name)) rows = csv(decodeText(name, buffer, encoding));
  else if (/\.xlsx$/i.test(name)) {
    const book = new ExcelJS.Workbook(); await book.xlsx.load(buffer);
    if (book.worksheets.length !== 1) fail(400, '名单必须只有一个工作表');
    const sheet = book.worksheets[0];
    if (sheet.rowCount > 301 || sheet.columnCount > 4) fail(400, '名单最多300人和四列');
    rows = [];
    sheet.eachRow(row => {
      const cells = Array.from({ length: 4 }, (_, i) => {
        const cell = row.getCell(i + 1);
        if (cell.isMerged || (cell.value !== null && typeof cell.value !== 'string')) fail(400, '名单只接受文本单元格，不接受公式、链接或合并单元格');
        return cell.value || '';
      });
      if (cells.some(x => x.trim())) rows.push(cells);
    });
  } else fail(400, '员工名单仅支持CSV和XLSX');
  const headers = rows.shift()?.map(x => x.trim());
  const formats = [['name','email','department','role'], ['姓名','邮箱','部门','角色'], ['氏名','メール','部門','役割']];
  if (!formats.some(h => JSON.stringify(h) === JSON.stringify(headers))) fail(400, '表头须为：name,email,department,role');
  if (!rows.length || rows.length > 300) fail(400, '名单须为1至300人');
  const seen = new Set();
  return rows.map((r, index) => {
    if (r.length !== 4) fail(400, `第${index + 2}行须有四列`);
    const name = str(r[0], 80), email = str(r[1], 200).toLowerCase(), department = str(r[2], 80), role = r[3].trim() || 'member';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, `第${index + 2}行邮箱无效`);
    if (!['member', 'editor'].includes(role)) fail(400, `第${index + 2}行角色须为member或editor`);
    if (seen.has(email)) fail(400, `第${index + 2}行邮箱重复`);
    seen.add(email);
    return { line: index + 2, name, email, department, role };
  });
}
