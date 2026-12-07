// ER diagram layout: tables in columns by dependency (referenced tables to the
// left), and the path of each relation. Pure (no React) for node tests.

export interface ErColumn { name: string; dataType: string; primaryKey: boolean; foreignKey: boolean; nullable: boolean }
export interface ErTable { name: string; kind: string; columns: ErColumn[] }
export interface ErRelation { name: string; fromTable: string; fromColumns: string[]; toTable: string; toColumns: string[] }

export interface Box { name: string; x: number; y: number; w: number; h: number; external?: boolean }

export const HEADER = 30;
export const ROW = 20;
const GAP_X = 90;
const GAP_Y = 28;
const MAX_COLUMN_HEIGHT = 1600;

/** Width from the longest "name  type" line (monospace-ish estimate). */
export function boxSize(t: ErTable) {
  const longest = Math.max(t.name.length + 4, ...t.columns.map((c) => c.name.length + c.dataType.length + 4));
  return { w: Math.min(420, Math.max(160, longest * 7.2 + 28)), h: HEADER + Math.max(1, t.columns.length) * ROW + 6 };
}

/** Level of each table: 0 for tables that reference nothing; a table sits right of what it references. */
export function levels(tables: string[], relations: ErRelation[]) {
  const level = new Map(tables.map((t) => [t, 0]));
  // Longest-path relaxation; bounded so reference cycles cannot loop forever.
  for (let pass = 0; pass < tables.length; pass++) {
    let changed = false;
    for (const r of relations) {
      if (r.fromTable === r.toTable || !level.has(r.fromTable) || !level.has(r.toTable)) continue;
      const want = level.get(r.toTable)! + 1;
      if (want > level.get(r.fromTable)! && want < tables.length) {
        level.set(r.fromTable, want);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return level;
}

export function layout(tables: ErTable[], relations: ErRelation[]): Box[] {
  // Referenced tables from other schemas appear as small header-only boxes.
  const external = [...new Set(relations.map((r) => r.toTable).filter((t) => !tables.some((x) => x.name === t)))];
  const all: ErTable[] = [...tables, ...external.map((name) => ({ name, kind: "external", columns: [] }))];
  const level = levels(all.map((t) => t.name), relations);
  const byLevel = new Map<number, ErTable[]>();
  for (const t of all) {
    const l = level.get(t.name)!;
    byLevel.set(l, [...(byLevel.get(l) ?? []), t]);
  }
  // Inside a level, keep related tables near each other: sort by name of the first referenced table.
  const firstRef = (t: string) => relations.find((r) => r.fromTable === t)?.toTable ?? t;

  const boxes: Box[] = [];
  let x = 40;
  for (const l of [...byLevel.keys()].sort((a, b) => a - b)) {
    const list = byLevel.get(l)!.sort((a, b) => firstRef(a.name).localeCompare(firstRef(b.name)) || a.name.localeCompare(b.name));
    let y = 40;
    let colWidth = 0;
    for (const t of list) {
      const { w, h } = t.kind === "external" ? { w: Math.max(140, t.name.length * 7.2 + 28), h: HEADER } : boxSize(t);
      if (y > 40 && y + h > MAX_COLUMN_HEIGHT) {
        x += colWidth + GAP_X;
        y = 40;
        colWidth = 0;
      }
      boxes.push({ name: t.name, x, y, w, h, external: t.kind === "external" || undefined });
      y += h + GAP_Y;
      colWidth = Math.max(colWidth, w);
    }
    x += colWidth + GAP_X;
  }
  return boxes;
}

/** Y of a column row's middle inside its box (header when the column is unknown). */
function rowY(box: Box, table: ErTable | undefined, column: string | undefined) {
  const i = table?.columns.findIndex((c) => c.name === column) ?? -1;
  return i < 0 ? box.y + HEADER / 2 : box.y + HEADER + i * ROW + ROW / 2;
}

/** SVG path from the FK column of `fromTable` to the referenced column, leaving and entering on the facing sides. */
export function relationPath(r: ErRelation, boxes: Box[], tables: ErTable[]) {
  const a = boxes.find((b) => b.name === r.fromTable);
  const b = boxes.find((b) => b.name === r.toTable);
  if (!a || !b) return null;
  const y1 = rowY(a, tables.find((t) => t.name === a.name), r.fromColumns[0]);
  const y2 = rowY(b, tables.find((t) => t.name === b.name), r.toColumns[0]);
  if (a === b) {
    // Self reference: a loop on the right side.
    const x = a.x + a.w;
    return { d: `M ${x} ${y1} C ${x + 50} ${y1}, ${x + 50} ${y2}, ${x} ${y2}`, start: { x, y: y1 }, end: { x, y: y2 } };
  }
  const aLeft = a.x + a.w / 2 > b.x + b.w / 2;
  const x1 = aLeft ? a.x : a.x + a.w;
  const x2 = aLeft ? b.x + b.w : b.x;
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  const dir = aLeft ? -1 : 1;
  return {
    d: `M ${x1} ${y1} C ${x1 + dir * bend} ${y1}, ${x2 - dir * bend} ${y2}, ${x2} ${y2}`,
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
  };
}

export function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
