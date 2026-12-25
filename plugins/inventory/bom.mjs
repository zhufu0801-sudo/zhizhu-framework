// 2B 通用 BOM: the arithmetic, kept apart from storage so the rules can be read and tested on their own.
//
// A BOM (bill of materials) says what one unit of a product is made of: lines of { product, qty, loss } where
// loss is a percentage (scrap, cutting waste). A component may itself have a BOM (a sub-assembly), so a product
// explodes level by level down to parts that have none: those are what is bought or taken from stock.
//
//   need(part) = Σ over every path from the ordered product to the part of  qty × Π (line.qty × (1 + loss / 100))
//
// Figures are rounded to 4 decimals only at the end, so a long chain does not lose precision.

export const MAX_DEPTH = 10;
const round = (n) => Math.round(n * 10000) / 10000;

export class BomCycle extends Error {
  constructor(path) { super('cycle'); this.path = path; }
}

// items: [{ product, qty, version? }]. bomOf(product, version?) → { version, lines: [{ product, qty, loss }] } | null.
// A version given for an ordered item (the one its order was taken with) is used for that item only; sub-assemblies
// use their current version. Returns the merged parts and the tree, for showing how each figure came about.
export function explode(items, bomOf, { maxDepth = MAX_DEPTH } = {}) {
  const parts = new Map(), tree = [];
  function walk(product, qty, version, path, into) {
    if (path.includes(product)) throw new BomCycle([...path, product]);
    if (path.length > maxDepth) throw new BomCycle([...path, product]);
    const bom = bomOf(product, version);
    const node = { product, qty: round(qty), version: bom?.version ?? null, children: [] };
    into.push(node);
    if (!bom || !bom.lines.length) {
      parts.set(product, (parts.get(product) || 0) + qty);
      return;
    }
    for (const line of bom.lines) walk(line.product, qty * line.qty * (1 + (line.loss || 0) / 100), undefined, [...path, product], node.children);
  }
  for (const item of items) walk(item.product, item.qty, item.version, [], tree);
  return { parts: new Map([...parts].map(([p, q]) => [p, round(q)])), tree };
}

// Whether saving `lines` as the BOM of `parent` would make a loop (A uses B, B uses A). Returns the loop or null.
export function findCycle(parent, lines, bomOf) {
  try {
    explode([{ product: parent, qty: 1 }], (product, version) => (product === parent ? { version: 0, lines } : bomOf(product, version)));
    return null;
  } catch (error) {
    if (error instanceof BomCycle) return error.path;
    throw error;
  }
}

// Shortage against available stock (E1: on hand − reserved). What is already on the way (open purchase orders) is
// taken off what to buy, so an order placed yesterday is not placed again; what to buy is rounded up to whole units.
export function shortages(parts, stockOf) {
  return [...parts].map(([product, need]) => {
    const { available = 0, incoming = 0 } = stockOf(product) || {};
    const shortage = round(Math.max(0, need - available));
    return { product, need, available, incoming, shortage, toBuy: Math.max(0, Math.ceil(round(shortage - incoming))) };
  });
}
