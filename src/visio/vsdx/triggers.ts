// Update triggers in MS-VSDX 2.4.5. The values stay cached until Visio
// receives the corresponding event. Inspect the formulas without running them.
import { entryOf } from '../../core/entries.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { placeOf, writtenCalls, type CellPlace } from '../formula/parse.ts';
import type { Contents, Master, Sheet, VisioDocument, VisioShape } from '../model.ts';
import { findCell, type Styles } from '../resolve/cascade.ts';
import { implicitShapes, shapeLevels } from '../resolve/masters.ts';

type Updates = ReadonlyMap<string, ReadonlySet<string>>;
const NOW = 'RecalcNowAndRand';
const NAMES = new Map([
  ['NOW', NOW], ['DOCLASTEDIT', 'RecalcEditDT'], ['DOCLASTSAVE', 'RecalcSaveDT'], ['DIRECTORY', 'RecalcPath'],
  ...['CATEGORY', 'CREATOR', 'DESCRIPTION', 'KEYWORDS', 'SUBJECT', 'TITLE'].map((name) => [name, 'RecalcSummary'] as const),
]);
const POSSIBLE = /\b(?:NOW|DOCLASTEDIT|DOCLASTSAVE|DIRECTORY|CATEGORY|CREATOR|DESCRIPTION|KEYWORDS|SUBJECT|TITLE)\s*\(/i;
interface Use { readonly trigger: string; readonly place: CellPlace; readonly formula: string }
// Collect the handful of event-sensitive formulas during the existing cell
// write. The master parts are written first, and a page's shapes before its
// PageSheet, so there is no need for a second walk of the cells.
export class UpdateIndex {
  readonly pages: ReadonlySet<string>;
  readonly document = new Map<string, Set<string>>();
  readonly #styles: Styles;
  readonly #masters: ReadonlyMap<string, Master>;
  readonly #active = new Map<string, boolean>();
  #uses: WeakMap<Sheet, Use[]> | undefined;

  constructor(drawing: VisioDocument) {
    this.#styles = new Map(drawing.styles.map((style) => [style.id, style]));
    this.pages = new Set(drawing.pages.map(({ id }) => id));
    this.#masters = new Map(drawing.masters.map((master) => [master.id, master]));
  }

  formula(sheet: Sheet, formula: string, key: string, section?: string, row?: string): void {
    if (!POSSIBLE.test(formula)) return;
    if (section !== undefined) {
      const group = entryOf(sheet.sections, section);
      if (group?.deleted || (group && row !== undefined && entryOf(group.rows, row)?.deleted)) return;
    }
    for (const { node } of writtenCalls(formula)?.calls ?? []) {
      const trigger = NAMES.get(node.name);
      if (!trigger) continue;
      const uses = this.#uses ??= new WeakMap();
      let found = uses.get(sheet);
      if (!found) uses.set(sheet, found = []);
      found.push({ trigger, formula, place: placeOf(key, section, row) });
    }
  }

  // Only request master updates where the actual instance uses that formula.
  // Avoid building views for ordinary pages.
  forPage(page: Contents): Updates | undefined {
    const uses = this.#uses;
    if (!uses) return undefined;
    let now = false;
    const add = (name: string): void => {
      if (name === NOW) { now = true; return; }
      let ids = this.document.get(name);
      if (!ids) this.document.set(name, ids = new Set());
      ids.add(page.id);
    };
    const dynamic = (shapes: readonly VisioShape[]): boolean => shapes.some((shape) => !shape.deleted && (
      uses.has(shape) || shape.master !== undefined || !!shape.shapes && dynamic(shape.shapes)
    ));
    const groups = new Set<readonly VisioShape[]>();
    const check = (shape: VisioShape, parent?: Master): void => {
      if (shape.deleted) return;
      uses.get(shape)?.forEach(({ trigger }) => add(trigger));
      let active = parent !== undefined;
      if (shape.master !== undefined) {
        let used = this.#active.get(shape.master);
        if (used === undefined) this.#active.set(shape.master, used = dynamic(this.#masters.get(shape.master)?.shapes ?? []));
        active = used;
      }
      if (!active) {
        if (shape.shapes) for (const one of shape.shapes) check(one);
        return;
      }
      const { chain, master, inherited } = shapeLevels(shape, this.#masters, parent);
      for (let i = 1; i < chain.length; i++) {
        const required = uses.get(chain[i]!);
        if (required) for (const use of required) {
          if (findCell(chain, this.#styles, use.place)?.formula === use.formula) add(use.trigger);
        }
      }
      if (shape.shapes) for (const one of shape.shapes) check(one, master ?? parent);
      if (inherited?.length && !groups.has(inherited)) {
        groups.add(inherited);
        for (const one of implicitShapes(shape, inherited)) check(one, master ?? parent);
        groups.delete(inherited);
      }
    };
    uses.get(page.sheet)?.forEach(({ trigger }) => add(trigger));
    for (const shape of page.shapes) check(shape);
    return now ? new Map([[NOW, new Set([page.id])]]) : undefined;
  }
}

// Keep producer-specific triggers and their order. Only add missing dependencies
// and discard references to pages that no longer exist.
export function withUpdates(extra: XmlElement[], ids: ReadonlySet<string>, required?: Updates): XmlElement[] {
  if (!required?.size && !extra.some(({ name }) => name === 'vis:Trigger')) return extra;
  const needed = new Map(required), result: XmlElement[] = [];
  const ref = (id: string) => xml('vis:RefBy', { T: 'Page', ID: id });
  for (const element of extra) {
    if (element.name !== 'vis:Trigger') { result.push(element); continue; }
    const key = element.attributes['N'] ?? '', missing = new Set(needed.get(key));
    needed.delete(key);
    let removed = false;
    const children = element.children.filter((one) => {
      if (!isElement(one) || one.name !== 'vis:RefBy' || one.attributes['T'] !== 'Page') return true;
      const id = one.attributes['ID'] ?? '';
      if (!ids.has(id)) { removed = true; return false; }
      missing.delete(id);
      return true;
    });
    for (const id of missing) children.push(ref(id));
    if (!removed || children.some(isElement)) result.push({ ...element, children });
  }
  for (const [name, pages] of needed) result.push(xml('vis:Trigger', { N: name }, [...pages].map(ref)));
  return result;
}
