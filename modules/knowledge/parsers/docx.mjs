import mammoth from 'mammoth';
import { fail } from '../../core/values.mjs';

// Uses Mammoth 1.11.0's document transform, not generated HTML. Keep fixture coverage when upgrading.
export async function parseDocx(buffer) {
  let result = '';
  await mammoth.convertToHtml({ buffer }, {
    externalFileAccess: false,
    includeEmbeddedStyleMap: false,
    transformDocument(document) {
      const output = [], notes = new Map();
      let size = 0, tableNumber = 0;
      function emit(value) {
        size += value.length + 1;
        if (size > 600000) fail(413, '提取文字超过 60 万字符，请拆分文档');
        output.push(value);
      }
      function inline(node) {
        if (node.type === 'text') return node.value;
        if (node.type === 'tab') return '\t';
        if (node.type === 'break') return '\n';
        if (node.type === 'checkbox') return node.checked ? '[已勾选]' : '[未勾选]';
        if (node.type === 'image') return '[图片未提取文字' + (node.altText ? '：' + node.altText : '') + ']';
        if (node.type === 'noteReference') {
          const key = node.noteType + ':' + node.noteId;
          if (!notes.has(key)) notes.set(key, document.notes.resolve(node));
          return '[注 ' + key + ']';
        }
        return (node.children || []).map(inline).join(node.type === 'tableCell' ? '\n' : '');
      }
      function block(node) {
        if (node.type === 'table') {
          const number = ++tableNumber, rows = node.children || [];
          emit('表格 ' + number + '（提取行列；合并单元格不自动填充）');
          // A merged grid can shift apparent columns; do not infer header associations in that case.
          const merged = rows.some(r => r.children.some(c => c.colSpan > 1 || c.rowSpan > 1));
          const headers = !merged && rows[0]?.children.length >= 2
            ? rows[0].children.map(c => inline(c).trim().replace(/\s*\n\s*/g, ' / ')) : [];
          if (headers.length) emit('表头候选：第 1 行（请核对）');
          const occupied = new Map();
          rows.forEach((row, ri) => {
            let column = 1;
            const fields = [];
            for (const cell of row.children) {
              while ((occupied.get(column) || 0) > ri) column++;
              const value = (cell.children || []).map(c => {
                if (c.type === 'table') return '[嵌套表格见后文]';
                return inline(c);
              }).join(' / ').trim().replace(/\s*\n\s*/g, ' / ');
              const span = cell.colSpan > 1 || cell.rowSpan > 1 ? ` [跨${cell.colSpan}列、${cell.rowSpan}行]` : '';
              fields.push(`第${column}列${headers[column - 1] ? '【' + headers[column - 1] + '】' : ''}=${value}${span}`);
              for (let i = 0; i < cell.colSpan; i++) occupied.set(column + i, ri + cell.rowSpan);
              column += cell.colSpan;
            }
            emit(`表格 ${number} 第 ${ri + 1} 行 | ` + fields.join(' | '));
            for (const cell of row.children) for (const child of cell.children || []) if (child.type === 'table') block(child);
          });
          emit('');
        } else if (node.type === 'paragraph') {
          const level = [node.styleId, node.styleName].map(s => /^(?:heading|标题|標題|見出し)\s*([1-6])$/i.exec(s || '')?.[1]).find(Boolean);
          const list = node.numbering ? `[${node.numbering.isOrdered ? '有序' : '无序'}列表·层级${Number(node.numbering.level) + 1}，原编号请核对] ` : '';
          emit((level ? '#'.repeat(Number(level)) + ' ' : list) + inline(node));
          emit('');
        } else for (const child of node.children || []) block(child);
      }
      block(document);
      for (const [key, note] of notes) if (note) { emit('注 ' + key); for (const node of note.body || []) block(node); }
      result = output.join('\n');
      // No HTML or image reads are needed; external links remain plain labels.
      return { ...document, children: [], comments: [] };
    },
  });
  return result;
}
