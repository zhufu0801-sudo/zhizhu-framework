import { fail } from '../../core/values.mjs';

export const TEXT_ENCODING_ERROR = '文字编码不匹配或包含无效字节，请取消任务，选择正确编码后重新上传';
const encodings = ['utf-8', 'shift_jis', 'gbk', 'utf-16le', 'utf-16be'];
export function textEncoding(name, value = 'utf-8') {
  if (!encodings.includes(value)) fail(400, '文字编码选项无效');
  if (value !== 'utf-8' && !/\.(txt|md|csv)$/i.test(name))
    fail(400, '自选文字编码仅用于 TXT、MD 和 CSV');
  return value;
}

export function decodeText(name, buffer, encoding = 'utf-8') {
  textEncoding(name, encoding);
  const bom = buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf-16le'
    : buffer[0] === 0xfe && buffer[1] === 0xff ? 'utf-16be'
    : buffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 'utf-8' : null;
  let text;
  try {
    if (bom && bom !== encoding) throw Error('bom');
    text = new TextDecoder(encoding, { fatal: true }).decode(buffer);
    // A UTF-16 file without a BOM can otherwise look like valid UTF-8 with embedded NULs.
    if (text.includes('\0')) throw Error('nul');
  } catch { fail(400, TEXT_ENCODING_ERROR); }
  if (/\.json$/i.test(name)) {
    try { JSON.parse(text); } catch { fail(400, 'JSON 文件内容无效'); }
  }
  return text;
}
