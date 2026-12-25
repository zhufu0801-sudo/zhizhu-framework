// 9: moving a bar of the Gantt chart. Pure date arithmetic on 'YYYY-MM-DD' (UTC days), shared by the page and tests.
//   move — start and end shift together; end — only the end moves, never before the start.
// Returns the values to save: { [startField]: day, [endField]: day } (end only when the view has an end field).
const DAY = 86400000;
const toMs = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export function moveBar({ start, end, startField, endField }, days, mode = 'move') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start || '')) || !Number.isInteger(days)) return null;
  const a = toMs(start), b = /^\d{4}-\d{2}-\d{2}$/.test(String(end || '')) && toMs(end) >= a ? toMs(end) : a;
  if (mode === 'end') {
    if (!endField) return null;
    const next = Math.max(a, b + days * DAY);
    return next === b ? null : { [endField]: toDay(next) };
  }
  if (!days) return null;
  return { [startField]: toDay(a + days * DAY), ...(endField ? { [endField]: toDay(b + days * DAY) } : {}) };
}
// Whether the bars of a view can be moved: date fields (not formulas), the table editable, and not closed to the person.
export const movable = (canEdit, start, end) => !!canEdit && start?.type === 'date' && start.lock !== 'read' && (!end || (end.type === 'date' && end.lock !== 'read'));
