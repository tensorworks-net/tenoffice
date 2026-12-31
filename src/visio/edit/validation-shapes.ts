// The sets used by Check Diagram. A glue records one end touching another
// shape. A connection relates the two shapes at opposite ends of a line.
import { parseFormula, placeOf } from '../formula/parse.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { layersOf } from '../resolve/pages.ts';
import { calloutsOf, itemsOf, membersOf, RELATION, relationsOf, structureOf } from '../resolve/relations.ts';
import type { PageSheets, SheetView } from '../resolve/sheets.ts';
import { isLine } from './frames.ts';

const NONE: readonly SheetView[] = [];
// Relationship codes for the left, right, top and bottom boundary of a container.
const BOUNDARIES = [7, 8, 9, 10];

export function role(view: SheetView): number {
  const kind = structureOf(view);
  if (kind === 'callout') return 4;
  if (kind === 'container' || kind === 'list') return 2;
  return isLine(view) && (view.number('ObjType') & 2) ? 1 : 0;
}

export function onLayer(view: SheetView, name: string): boolean {
  const wanted = name.toLowerCase();
  return !!wanted && layersOf(view).some((row) => view.page.sheet.string(placeOf('Name', 'Layer', row)).toLowerCase() === wanted);
}

// A group whose members cannot be selected is checked as one object.
// Within a group Visio checks members front to back.
export function targetsOn(page: PageSheets): readonly SheetView[] {
  const targets: SheetView[] = [];
  function add(view: SheetView): void {
    targets.push(view);
    if (view.shapes.length && view.number('SelectMode', 1) !== 0) for (let i = view.shapes.length - 1; i >= 0; i--) add(view.shapes[i]!);
  }
  for (const view of page.shapes) add(view);
  return targets;
}

// A glued pin is stored as PNTX/Y(LOCTOPAR(PNT(target!Connections.Xn,
// target!Connections.Yn), ...)) with an optional offset. A quoted name or a
// reference used only to calculate an offset does not establish a connection.
function pin(shape: SheetView, axis: 'X' | 'Y'): SheetView | undefined {
  const formula = shape.find(placeOf(`Pin${axis}`))?.formula;
  if (!formula || !/LOCTOPAR/i.test(formula)) return;
  let node = parseFormula(formula);
  while (node.kind === 'operation' && (node.operator === '+' || node.operator === '-')
    || node.kind === 'call' && node.name === 'GUARD' && node.arguments[0])
    node = node.kind === 'operation' ? node.left : node.arguments[0]!;
  if (node.kind !== 'call' || node.name !== `PNT${axis}`) return;
  const transform = node.arguments[0];
  if (transform?.kind !== 'call' || transform.name !== 'LOCTOPAR') return;
  const point = transform.arguments[0];
  if (point?.kind !== 'call' || point.name !== 'PNT') return;
  const [x, y] = point.arguments;
  if (x?.kind !== 'cell' || y?.kind !== 'cell' || x.section !== 'Connection' || y.section !== 'Connection'
    || x.cell !== 'X' || y.cell !== 'Y' || x.row !== y.row || !x.sheet?.shape || x.sheet.shape !== y.sheet?.shape
    || x.sheet.page || y.sheet.page || x.sheet.master || y.sheet.master) return;
  const name = x.sheet.shape, id = /^Sheet\.(\d+)$/i.exec(name)?.[1];
  return id ? shape.page.get(id) : shape.page.named(name);
}

type Related = Map<SheetView, Map<number, Set<SheetView>>>;
class Links {
  readonly #glues: Related = new Map();
  readonly #connected: Related = new Map();

  constructor(page: PageSheets) {
    const add = (all: Related, subject: SheetView, direction: number, other: SheetView) => {
      let entries = all.get(subject);
      if (!entries) all.set(subject, entries = new Map());
      let set = entries.get(direction);
      if (!set) entries.set(direction, set = new Set());
      set.add(other);
    };
    const glue = (subject: SheetView, other: SheetView, incoming: boolean) => {
      const kind = isLine(other) ? 0 : 3;
      add(this.#glues, subject, kind, other);
      add(this.#glues, subject, kind + (incoming ? 1 : 2), other);
    };
    const ends = new Map<SheetView, { begin?: SheetView; end?: SheetView }>();
    for (const connect of page.contents.connects ?? []) {
      const line = page.get(connect.from), other = page.get(connect.to), fromCell = fromCellOf(connect);
      if (!line || !other || line === other || !fromCell) continue;
      if (/^Pin[XY]$/i.test(fromCell)) { glue(line, other, false); glue(other, line, true); continue; }
      if (!/^(Begin|End)[XY]$/i.test(fromCell)) continue;
      const begin = /^Begin/i.test(fromCell);
      glue(line, other, begin !== isLine(other));
      glue(other, line, begin === isLine(other));
      let pair = ends.get(line);
      if (!pair) ends.set(line, pair = {});
      if (begin) pair.begin = other; else pair.end = other;
    }
    // Ordinary lines can be glued but only routable connectors link their neighbors.
    // Parallel connectors and the two ends of a self-loop each count a neighbor once.
    for (const [line, { begin, end }] of ends) {
      if (!begin || !end || role(line) !== 1) continue;
      add(this.#connected, end, 0, begin);
      add(this.#connected, end, 1, begin);
      add(this.#connected, begin, 0, end);
      add(this.#connected, begin, isLine(begin) ? 1 : 2, end);
    }
    // Two-dimensional point glue may be recorded solely in the shape's Pin formulas.
    for (const shape of page.all()) {
      if (isLine(shape)) continue;
      const other = pin(shape, 'X');
      if (!other || other === shape || other !== pin(shape, 'Y')) continue;
      glue(shape, other, false);
      glue(other, shape, true);
    }
  }

  of(view: SheetView, connected: boolean, direction: number): readonly SheetView[] {
    const values = (connected ? this.#connected : this.#glues).get(view)?.get(direction);
    return values ? [...values] : NONE;
  }
}

const links = new WeakMap<PageSheets, Links>();

export function related(view: SheetView, name: string, direction: number): readonly SheetView[] {
  if (!view.shape) return NONE;
  switch (name) {
    case 'CONTAINERMEMBERS': return structureOf(view) === 'container' ? membersOf(view) : NONE;
    case 'LISTMEMBERS': return itemsOf(view);
    case 'CALLOUTS': return calloutsOf(view);
    case 'PARENTCONTAINERS': case 'ONBOUNDARYOF': {
      const links = relationsOf(view), kinds = name === 'PARENTCONTAINERS' ? [RELATION.containers] : BOUNDARIES;
      const ids = new Set(kinds.flatMap((kind) => links.get(kind) ?? []));
      return [...ids].flatMap((id) => view.page.get(id) ?? []);
    }
    case 'GLUEDSHAPES': case 'CONNECTEDSHAPES': {
      let graph = links.get(view.page);
      if (!graph) links.set(view.page, graph = new Links(view.page));
      return graph.of(view, name === 'CONNECTEDSHAPES', direction);
    }
    default: return NONE;
  }
}
