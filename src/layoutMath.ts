/** The editor layout VS Code reports (vscode.getEditorLayout) and accepts (vscode.setEditorLayout). Sizes are pixels or fractions. */
export interface EditorLayout {
  orientation: number;
  groups: LayoutGroup[];
}
export interface LayoutGroup {
  size?: number;
  groups?: LayoutGroup[];
}

/**
 * Path to the editor group shown in a view column: the leaves of the tree, taken depth first, are the groups in
 * view column order, so the leaf index is viewColumn - 1. The path is the list of child indexes from the root.
 * Returns null when the column is outside the layout.
 */
export function stripLeaf(layout: EditorLayout, viewColumn: number): number[] | null {
  if (!layout || !Array.isArray(layout.groups) || !Number.isInteger(viewColumn) || viewColumn < 1) return null;
  let seen = 0;
  let found: number[] | null = null;
  const walk = (groups: LayoutGroup[], path: number[]): void => {
    for (let i = 0; i < groups.length && !found; i++) {
      const g = groups[i];
      if (g && Array.isArray(g.groups) && g.groups.length > 0) {
        walk(g.groups, path.concat(i));
      } else {
        seen++;
        if (seen === viewColumn) found = path.concat(i);
      }
    }
  };
  walk(layout.groups, []);
  return found;
}

/** Size of the group at a path from stripLeaf, or undefined when the path does not lead to a sized leaf. */
export function leafSize(layout: EditorLayout, path: number[]): number | undefined {
  let groups: LayoutGroup[] | undefined = layout.groups;
  let node: LayoutGroup | undefined;
  for (const i of path) {
    node = groups?.[i];
    if (!node) return undefined;
    groups = node.groups;
  }
  return typeof node?.size === 'number' ? node.size : undefined;
}

/** True when both layouts have the same tree and the same number of leaves; sizes are ignored. */
export function sameShape(a: EditorLayout, b: EditorLayout): boolean {
  if (!a || !b || a.orientation !== b.orientation) return false;
  const same = (x: LayoutGroup[] | undefined, y: LayoutGroup[] | undefined): boolean => {
    const xs = x ?? [];
    const ys = y ?? [];
    if (xs.length !== ys.length) return false;
    for (let i = 0; i < xs.length; i++) {
      const xl = !xs[i].groups || xs[i].groups!.length === 0;
      const yl = !ys[i].groups || ys[i].groups!.length === 0;
      if (xl !== yl) return false;
      if (!xl && !same(xs[i].groups, ys[i].groups)) return false;
    }
    return true;
  };
  return same(a.groups, b.groups);
}

/** The children of the strip leaf's parent, and the strip leaf's index among them; null when the path does not lead to a leaf. */
function siblingsOf(layout: EditorLayout, path: number[]): { list: LayoutGroup[]; at: number } | null {
  if (!layout || !Array.isArray(path) || path.length === 0) return null;
  let list: LayoutGroup[] | undefined = layout.groups;
  for (let d = 0; d < path.length - 1; d++) list = list?.[path[d]]?.groups;
  const at = path[path.length - 1];
  if (!Array.isArray(list) || !list[at]) return null;
  return { list, at };
}

/** Sum of the sizes of the other children of the strip leaf's parent; undefined when any size is missing. */
export function siblingSum(layout: EditorLayout, path: number[]): number | undefined {
  const s = siblingsOf(layout, path);
  if (!s) return undefined;
  let sum = 0;
  for (let i = 0; i < s.list.length; i++) {
    if (i === s.at) continue;
    const size = s.list[i].size;
    if (typeof size !== 'number') return undefined;
    sum += size;
  }
  return sum;
}

/** True when the strip leaf has a size and it is less than the sum of its siblings (it takes under half of its split). */
export function isSmall(layout: EditorLayout, path: number[]): boolean {
  const size = leafSize(layout, path);
  const others = siblingSum(layout, path);
  return size !== undefined && others !== undefined && size < others;
}

/**
 * A NEW layout with the strip leaf px larger and its nearest sibling (the next one, or the previous when the strip is last)
 * px smaller. Null when a size is missing or the sibling is smaller than px. The input is not changed.
 */
export function growLeaf(layout: EditorLayout, path: number[], px: number): EditorLayout | null {
  const s = siblingsOf(layout, path);
  if (!s || s.list.length < 2) return null;
  const copy = JSON.parse(JSON.stringify(layout)) as EditorLayout;
  const c = siblingsOf(copy, path)!;
  const other = c.at + 1 < c.list.length ? c.list[c.at + 1] : c.list[c.at - 1];
  const mine = c.list[c.at];
  if (typeof mine.size !== 'number' || typeof other.size !== 'number' || other.size < px) return null;
  mine.size += px;
  other.size -= px;
  return copy;
}
