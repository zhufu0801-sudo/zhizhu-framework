// Shared by keyword search, vector indexing and the preparation preview.
// Locations refer to extracted/reviewed text, not coordinates in the original file.
export const CHUNK_FORMAT = 'source-context-v2';
export function chunks(doc) {
  const out = [];
  const lines = doc.text.replace(/\r\n?/g, '\n').split('\n');
  let context = {}, pending = [], start = 0, end = 0, marker = null;
  const prefix = () => [context.pageNotice || (context.page && `第 ${context.page} 页`), context.sheet && `工作表：${context.sheet}`, context.heading].filter(Boolean).join('\n');
  function emit(text, from, to) {
    const label = [context.page && `第 ${context.page} 页`, context.sheet && `工作表：${context.sheet}`, `原文行 ${from}–${to}`].filter(Boolean).join(' · ');
    out.push({ id: doc.id, name: doc.name, version: doc.version, access: doc.access,
      ...(doc.origin ? {origin:doc.origin} : {}),
      ...(doc.authority ? {authority:doc.authority} : {}),
      text: text === prefix() ? text : [prefix(), text].filter(Boolean).join('\n'), index: out.length + 1,
      location: { ...context, lineStart: from, lineEnd: to, label } });
  }
  function flush() { if (pending.length) emit(pending.join('\n'), start, end); pending = []; }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) { flush(); continue; }
    const page = line.length <= 200 && line.match(/^第\s*(\d+)\s*页(?:\s*\[.*\])?$/);
    const sheet = line.length <= 200 && line.match(/^工作表[：:]\s*(.+)$/);
    const heading = line.length <= 200 && line.match(/^#{1,6}\s+(.+)$/);
    if (page || sheet || heading) {
      flush();
      if (page) context = { page: Number(page[1]), ...(line.includes('[OCR') ? {pageNotice:line} : {}) };
      else if (sheet) context = { sheet: sheet[1] };
      else context = { ...context, heading: line };
      // Carry context into evidence, without ranking a duplicate heading-only candidate.
      marker = { text:line, line:i + 1 };
      continue;
    }
    const limit = Math.max(300, 750 - prefix().length);
    if (pending.join('\n').length + line.length + 1 > limit) flush();
    if (line.length > limit) {
      for (let offset = 0; offset < line.length; offset += limit - 80)
        emit(line.slice(offset, offset + limit), i + 1, i + 1);
    } else {
      if (!pending.length) start = i + 1;
      pending.push(line); end = i + 1;
    }
  }
  flush();
  if (!out.length && marker) emit(marker.text, marker.line, marker.line);
  return out;
}
