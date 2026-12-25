// The table grid behaving like a spreadsheet: moving between cells with the keyboard, selecting a block of cells
// (Shift with a click or an arrow key), copying it as tab-separated text, pasting a block copied from Excel or
// another table, and dragging column edges to set widths (kept per person and table in this browser).
// The cells are the page's own controls ([data-cell] with data-row and data-field). This module only moves the
// focus, marks the selection, and hands copied and pasted text to the page; it writes nothing itself.

// Tab-separated text as spreadsheets put it on the clipboard: a cell in quotes may hold tabs, line breaks and
// doubled quotes. The last line break is not a row.
export function parseTSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0;
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i += 1; continue; }
      cell += c; i += 1; continue;
    }
    if (c === '"' && cell === '') { quoted = true; i += 1; continue; }
    if (c === '\t') { row.push(cell); cell = ''; i += 1; continue; }
    if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1; continue; }
    cell += c; i += 1;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function toTSV(rows) {
  const cell = (v) => { const s = String(v ?? ''); return /[\t\n"]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; };
  return rows.map((r) => r.map(cell).join('\t')).join('\n');
}
// Several cells or just text inside one cell.
export const isBlock = (text) => /[\t\n]/.test(String(text ?? '').replace(/\r?\n$/, ''));

const WIDTH_KEY = (table) => 'zz_tables_w:' + table;
export function widths(table) { try { return JSON.parse(localStorage.getItem(WIDTH_KEY(table)) || '{}') || {}; } catch { return {}; } }
function saveWidth(table, field, px) { try { const w = widths(table); w[field] = px; localStorage.setItem(WIDTH_KEY(table), JSON.stringify(w)); } catch {} }

// hooks: table() → id of the table shown; copy(cells) → text of a block [[row, field], ...] as rows of values;
// paste(start: { row, field }, rows: string[][]) → the page writes them; focus({ row, field }) → where the cursor is.
export function attachSheet(root, hooks) {
  let anchor = null, end = null;
  const cells = () => [...root.querySelectorAll('table.data [data-cell]')];
  const grid = () => {
    // Rows in screen order, and in each the cells in column order.
    const out = [], index = new Map();
    for (const el of cells()) {
      const tr = el.closest('tr');
      if (!index.has(tr)) { index.set(tr, out.length); out.push([]); }
      out[index.get(tr)].push(el);
    }
    return out;
  };
  const where = (el) => { const g = grid(); for (let r = 0; r < g.length; r++) { const c = g[r].indexOf(el); if (c >= 0) return { r, c, g }; } return null; };
  const at = (g, r, c) => g[Math.max(0, Math.min(g.length - 1, r))]?.[c] ?? null;
  function clear() { for (const el of root.querySelectorAll('td.sel')) el.classList.remove('sel'); }
  function mark() {
    clear();
    if (!anchor || !end) return;
    const g = grid(), a = where(anchor), b = where(end);
    if (!a || !b) { anchor = end = null; return; }
    const [r0, r1] = [Math.min(a.r, b.r), Math.max(a.r, b.r)], [c0, c1] = [Math.min(a.c, b.c), Math.max(a.c, b.c)];
    if (r0 === r1 && c0 === c1) return;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r]?.[c]?.closest('td')?.classList.add('sel');
  }
  function block() {
    if (!anchor || !end) return null;
    const g = grid(), a = where(anchor), b = where(end);
    if (!a || !b) return null;
    const out = [];
    for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) out.push(g[r].slice(Math.min(a.c, b.c), Math.max(a.c, b.c) + 1).map((el) => ({ row: el.dataset.row, field: el.dataset.field })));
    return out.length > 1 || out[0].length > 1 ? out : null;
  }
  const move = (el) => { if (!el) return; el.focus(); if (el.select && el.type !== 'checkbox' && el.type !== 'date') el.select(); };
  // At the edge of the text: the arrow leaves the cell. In a select, a date or a checkbox it always does.
  const atEdge = (el, dir) => {
    if (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date') return true;
    if (el.selectionStart !== el.selectionEnd) return false;
    return dir < 0 ? el.selectionStart === 0 : el.selectionEnd === el.value.length;
  };

  root.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('[data-cell]');
    if (!el) return;
    const pos = where(el);
    if (!pos) return;
    let r = pos.r, c = pos.c, go = false;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // A select opens with Alt+arrow; plain arrows move between rows like a spreadsheet.
      if (el.tagName === 'SELECT' && e.altKey) return;
      r += e.key === 'ArrowUp' ? -1 : 1; go = true;
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && (e.shiftKey || atEdge(el, e.key === 'ArrowLeft' ? -1 : 1))) {
      c += e.key === 'ArrowLeft' ? -1 : 1; go = true;
    } else if (e.key === 'Enter' && el.tagName !== 'SELECT') {
      r += e.shiftKey ? -1 : 1; go = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (e.key === 'Escape') {
      // Back to what is stored; the page keeps it on the element.
      if (el.dataset.stored !== undefined) { if (el.type === 'checkbox') el.checked = el.dataset.stored === 'true'; else el.value = el.dataset.stored; }
      anchor = end = null; clear(); el.blur(); e.preventDefault(); return;
    }
    if (!go) return;
    const next = at(pos.g, r, Math.max(0, Math.min(pos.g[0].length - 1, c)));
    if (!next || next === el) return;
    e.preventDefault();
    if (e.shiftKey && e.key !== 'Enter') { anchor = anchor || el; end = next; next.focus(); mark(); return; }
    anchor = end = null; clear(); move(next);
  });
  root.addEventListener('mousedown', (e) => {
    const el = e.target.closest?.('[data-cell]');
    if (!el) { if (!e.target.closest?.('table.data')) { anchor = end = null; clear(); } return; }
    if (e.shiftKey && document.activeElement?.matches?.('[data-cell]')) { e.preventDefault(); anchor = anchor || document.activeElement; end = el; el.focus(); mark(); return; }
    anchor = el; end = null; clear();
  });
  root.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('[data-cell]');
    if (el) hooks.focus?.({ row: el.dataset.row, field: el.dataset.field });
  });
  root.addEventListener('copy', (e) => {
    const b = block();
    if (!b) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', toTSV(hooks.copy(b)));
  });
  root.addEventListener('paste', (e) => {
    const el = e.target.closest?.('[data-cell]');
    if (!el) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!isBlock(text)) return; // into one cell: the input takes it as usual
    e.preventDefault();
    hooks.paste({ row: el.dataset.row, field: el.dataset.field }, parseTSV(text));
  });

  // Column widths: drag the right edge of a heading.
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest?.('[data-grip]');
    if (!grip) return;
    e.preventDefault();
    const th = grip.closest('th');
    drag = { th, field: grip.dataset.grip, x: e.clientX, w: th.getBoundingClientRect().width };
    grip.setPointerCapture?.(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const px = Math.max(60, Math.min(600, Math.round(drag.w + e.clientX - drag.x)));
    drag.th.style.width = drag.th.style.minWidth = drag.th.style.maxWidth = px + 'px';
    drag.px = px;
  });
  const stop = () => { if (drag?.px) saveWidth(hooks.table(), drag.field, drag.px); drag = null; };
  root.addEventListener('pointerup', stop);
  root.addEventListener('pointercancel', stop);

  return {
    // After the page redraws: the same cell keeps the cursor, the same block stays selected.
    keep() {
      const active = document.activeElement?.matches?.('[data-cell]') ? document.activeElement : null;
      const id = (el) => (el ? { row: el.dataset.row, field: el.dataset.field } : null);
      const saved = { active: id(active), value: active && active.type !== 'checkbox' ? active.value : null, dirty: !!active && active.dataset.stored !== undefined && active.type !== 'checkbox' && active.value !== active.dataset.stored, start: active?.selectionStart ?? null, endAt: active?.selectionEnd ?? null, anchor: id(anchor), end: id(end) };
      return () => {
        const find = (p) => (p ? root.querySelector(`[data-cell][data-row="${CSS.escape(p.row)}"][data-field="${CSS.escape(p.field)}"]`) : null);
        anchor = find(saved.anchor); end = find(saved.end);
        const el = find(saved.active);
        if (el) {
          if (saved.dirty) { el.value = saved.value; el.dataset.restored = ''; } // what this person was typing is not lost; saved when they leave the cell
          el.focus({ preventScroll: true });
          try { if (saved.start !== null && el.setSelectionRange) el.setSelectionRange(saved.start, saved.endAt); } catch {}
        }
        mark();
      };
    },
    reset() { anchor = end = null; clear(); },
  };
}
