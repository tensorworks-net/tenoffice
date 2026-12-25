// What a screen reader is told that has nothing to read it from. Letters that are typed and a caret that moves it learns from the
// text field (core/text/edit/input), which has the text around the caret and nothing else. Whether that is in a heading, in which
// cell of a table, or that a picture is selected, it hears from here.
import { positionOf, textIn, type AccessNode, type AccessRole, type Trail } from './tree.ts';
import { ENGLISH, type AccessWords } from './words.ts';

// Says things without anybody having to go there. One for the application is enough.
export class Announcer {
  readonly element: HTMLElement;
  #turn = 0;

  constructor(page: Document = document) {
    this.element = page.createElement('div');
    // Out of sight and yet drawn, for what is not drawn is not read.
    this.element.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    // By turns, for a text that is the same as before would be no change.
    for (let i = 0; i < 2; i++) {
      const region = page.createElement('div');
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-atomic', 'true');
      this.element.append(region);
    }
  }

  // `urgent`: at once, instead of after what is being read.
  say(text: string, urgent = false): void {
    const { children } = this.element, region = children[this.#turn]!, other = children[1 - this.#turn]!;
    if (!text && !other.textContent) return;
    region.setAttribute('aria-live', urgent ? 'assertive' : 'polite');
    region.textContent = text;
    other.textContent = '';
    this.#turn = 1 - this.#turn;
  }

  close(): void {
    this.element.remove();
  }
}

// ---- the caret ----

// What the caret has come into and out of, by the ways to where it was and where it is (`trailTo`): "out of table, heading level
// 2". Empty if that is the same, as it is nearly always. For when somebody has moved the caret or typed: after changes that others
// have made, just find the way again, for then things may be elsewhere without the caret being in others.
export function contextChange(before: Trail | undefined, after: Trail, words: AccessWords = ENGLISH): string {
  const old = before ? contextsOf(before) : [], now = contextsOf(after), { context } = words;
  const same = (a: Context, b: Context): boolean => a.node.role === b.node.role && a.at === b.at;
  const left = old.filter((one) => !now.some((other) => same(one, other))), entered = now.filter((one) => !old.some((other) => same(one, other)));
  const out = left.flatMap(({ node: { role } }) => (!now.some(({ node }) => outOf(node.role) === outOf(role)) ? outOf(role) ?? [] : []));
  return [...[...new Set(out)].map((what) => context.leaving(context.out[what])), ...entered.map(({ node, trail }) => entering(node, trail, words)).filter(Boolean)].join(', ');
}

type Left = keyof AccessWords['context']['out'];
const LEFT: Readonly<Partial<Record<AccessRole, Left>>> = { table: 'table', list: 'list', link: 'link', header: 'header', footer: 'footer', note: 'note', group: 'group', marked: 'marked' };
const outOf = (role: AccessRole): Left | undefined => LEFT[role];

interface Context {
  readonly node: AccessNode;
  readonly at: string;                     // where that is, to know it again
  readonly trail: Trail;
}

// Of lists inside each other only the outermost is one to come out of.
function contextsOf(trail: Trail): Context[] {
  const found: Context[] = [];
  for (const [i, node] of trail.entries()) {
    if (!TOLD.has(node.role) || (node.role === 'list' && (node.level ?? 1) > 1)) continue;
    const way = trail.slice(0, i + 1), first = node.role === 'list' ? node.children?.[0]?.children?.[0] : node.role === 'item' ? node.children?.[0] : undefined;
    found.push({ node, trail: way, at: JSON.stringify([positionOf(first ? [...way, first] : way), node.row, node.column]) });
  }
  return found;
}
const TOLD: ReadonlySet<AccessRole> = new Set<AccessRole>([
  'header', 'footer', 'note', 'group', 'heading', 'list', 'item', 'table', 'cell', 'columnHeader', 'rowHeader', 'link', 'noteLink', 'inserted', 'deleted', 'marked', 'checkbox', 'field', 'choice',
]);

function entering(node: AccessNode, trail: Trail, { context, ...words }: AccessWords): string {
  const { role, name = '', level = 1, rows = 1, columns = 1, row = 0, column = 0, children = [], checked } = node;
  switch (role) {
    case 'heading': return context.heading(level);
    case 'list': return context.list(children.length);
    case 'item': {
      const list = trail.at(-2), all = list?.children ?? [];
      return context.item(list?.level ?? 1, all.indexOf(node) + 1, all.length);
    }
    case 'table': return [name, context.table(rows, columns)].filter(Boolean).join(', ');
    case 'cell': case 'columnHeader': case 'rowHeader': return context.cell(row + 1, column + 1);
    case 'link': return context.link;
    case 'marked': return context.commented;
    case 'checkbox': return [words.checkbox, name, checked ? context.checked : context.unchecked].filter(Boolean).join(', ');
    default: return name;
  }
}

// What is selected as a whole: a picture, a shape with its text. For a cell of a sheet see `AccessLayer.follow`.
export function announceThing(node: AccessNode, words: AccessWords = ENGLISH): string {
  const { name = '', description = '', box } = node, inside = node.children ? textIn(node).replace(/\s+/g, ' ').trim() : '', { context } = words;
  const what = [name, name === inside ? '' : inside, description].filter(Boolean).join(', ');
  return [context.selected(what || words.things.shape), box && context.size(box.width, box.height)].filter(Boolean).join(', ');
}
