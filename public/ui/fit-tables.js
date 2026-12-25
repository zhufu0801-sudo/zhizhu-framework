// Tables on a phone. A narrow screen squeezes every column of a wide table until short values break
// one character per line ("M-", "1001"; "原/材/料"). On narrow screens this keeps short cells on one
// line and lets a wide table scroll sideways inside its own box instead of squeezing or widening the page.
// Long text cells still wrap. Pages only load this file; their own markup stays as it is.
const NARROW = matchMedia('(max-width: 760px)');
const SHORT = 16; // characters: codes, numbers with units, names, column headings

const style = document.createElement('style');
style.textContent = `@media (max-width: 760px){
  table td.zz-nw,table th.zz-nw{white-space:nowrap}
  .zz-table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}
}`;
document.head.append(style);

function scrollsSideways(table) {
  for (let el = table.parentElement; el && el !== document.body; el = el.parentElement) {
    const x = getComputedStyle(el).overflowX;
    if (x === 'auto' || x === 'scroll') return true;
  }
  return false;
}

function fit(table) {
  if (!table.isConnected || table.closest('[data-fit-tables="off"]')) return;
  for (const cell of table.querySelectorAll(':scope > * > tr > td, :scope > * > tr > th')) {
    // Cells holding forms, lists or other tables lay themselves out.
    if (cell.querySelector('input,select,textarea,table,ul,ol,details,form')) continue;
    // Line by line: a cell may stack a name over a small note with <br>.
    const lines = (cell.innerText || cell.textContent).split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    cell.classList.toggle('zz-nw', lines.length > 0 && lines.every((x) => x.length <= SHORT));
  }
  if (!scrollsSideways(table)) {
    const box = document.createElement('div');
    box.className = 'zz-table-scroll';
    table.replaceWith(box);
    box.append(table);
  }
}

let queued = false;
function run() {
  queued = false;
  if (!NARROW.matches) return;
  for (const table of document.querySelectorAll('table')) fit(table);
}
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(run);
}

new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
NARROW.addEventListener?.('change', schedule);
schedule();
