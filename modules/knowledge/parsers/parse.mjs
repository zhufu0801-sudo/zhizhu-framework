import { createLocalOcr, imageSize } from './ocr.mjs';
import { fail } from '../../core/values.mjs';
import { decodeText, textEncoding } from './text-decoder.mjs';
function excelValue(v) {
  if (v instanceof Date) return v.toISOString();
  if (typeof v !== 'object' || v === null) return v ?? '';
  if ('formula' in v || 'sharedFormula' in v) return v.result === undefined ? '[公式无缓存结果]' : excelValue(v.result);
  return v.text ?? v.richText?.map(x => x.text).join('') ?? v.error ?? '';
}
// A file read without anyone looking at the result (folder sync) may refuse pages that need text recognition.
export const NEEDS_OCR = '这份文件要做文字识别（扫描件或图片），请在资料页导入并核对识别结果';
export async function parseFile(name, buffer, { forceOcr = false, encoding = 'utf-8', noOcr = false } = {}) {
  if (buffer.length > 8 * 1024 * 1024) fail(413, '文件不能超过 8 MB');
  textEncoding(name, encoding);
  const ext = name.toLowerCase().split('.').pop();
  let text = '';
  if (['txt', 'md', 'csv', 'json'].includes(ext)) {
    text = decodeText(name, buffer, encoding);
  } else if (['png', 'jpg', 'jpeg'].includes(ext)) {
    imageSize(buffer);
    if (noOcr) fail(422, NEEDS_OCR);
    const ocr = await createLocalOcr();
    try {
      text = await ocr.recognize(buffer, 1);
    } finally {
      await ocr.close();
    }
  } else if (ext === 'docx') {
    const { parseDocx } = await import('./docx.mjs');
    text = await parseDocx(buffer);
  } else if (ext === 'xlsx') {
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);
    book.eachSheet((sheet) => {
      text += `\n工作表：${sheet.name}\n`;
      let headers;
      sheet.eachRow((row) => {
        const cells = [];
        row.eachCell((cell, column) => {
          const v = cell.value;
          const raw = excelValue(v);
          const value = String(raw) + (typeof raw === 'number' && cell.numFmt && cell.numFmt !== 'General' ? ` [数值显示格式：${cell.numFmt}]` : '');
          cells.push({ column, address: cell.address.replace(/\d+$/, ''), value: String(value).replace(/\r?\n/g, ' / ') });
        });
        if (!headers && cells.length >= 2) {
          headers = new Map(cells.map((c) => [c.column, c.value]));
          text += `表头候选：第 ${row.number} 行（请核对；合并单元格不自动填充）\n`;
        }
        text += `第 ${row.number} 行 | ` + cells.map((c) =>
          `${c.address}${headers?.get(c.column) ? '【' + headers.get(c.column) + '】' : ''}=${c.value}`,
        ).join(' | ') + '\n';
      });
    });
  } else if (ext === 'pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    let ocr;
    try {
      const result = await parser.getText();
      const scanned = result.pages.filter((p) => forceOcr || !p.text.trim());
      if (noOcr && scanned.length) fail(422, NEEDS_OCR);
      if (scanned.length > 10) fail(413, '扫描PDF一次最多10页，请拆分文件');
      const texts = [];
      for (const p of result.pages) {
        if (!forceOcr && p.text.trim()) {
          texts.push('第 ' + p.num + ' 页\n' + p.text);
          continue;
        }
        if (!ocr) ocr = await createLocalOcr();
        const info = await parser.getInfo({ partial: [p.num], parsePageInfo: true });
        const dim = info.pages[0];
        if (
          !dim ||
          dim.width <= 0 ||
          dim.height <= 0 ||
          dim.height / dim.width > 5 ||
          dim.width / dim.height > 5
        )
          fail(400, '扫描PDF页面尺寸异常');
        const image = await parser.getScreenshot({
          partial: [p.num],
          desiredWidth: 1800,
          imageDataUrl: false,
          imageBuffer: true,
        });
        texts.push(await ocr.recognize(image.pages[0].data, p.num));
      }
      text = texts.filter(Boolean).join('\n\n');
    } finally {
      await ocr?.close();
      await parser.destroy();
    }
  } else fail(400, '支持 TXT、MD、CSV、JSON、PDF、DOCX、XLSX、PNG 和 JPEG');
  if (!text.trim()) fail(400, '没有识别到有效文字，请提供清晰图片或含文字的文档。');
  if (text.length > 600000) fail(413, '提取文字超过 60 万字符，请拆分文档');
  return text.trim();
}
