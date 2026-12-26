// Which element stands for a node: its tag, its attributes, its style. No DOM is needed for that. The elements are those that HTML
// has for it, so that everything that reads pages knows them, not only screen readers; what HTML has not is a role of ARIA.
import { entryOf, setEntry } from '../entries.ts';
import type { FontNames } from '../fonts/css.ts';
import { safeLink } from '../links.ts';
import { cssFont } from '../paint/canvas/text.ts';
import type { AccessLook, AccessNode, AccessRole } from './tree.ts';
import { INLINE } from './tree.ts';
import type { AccessWords } from './words.ts';

export interface ElementLook {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly style: string;
}

export interface ElementContext {
  readonly words: AccessWords;
  readonly prefix: string;                 // of ids, for there may be several of these on a page
  readonly fonts?: FontNames;
  readonly inGrid?: boolean;               // cells are ones to move between
  readonly place?: InLine;                 // of a piece of text
  readonly measure?: Measure;
}

// How wide a text is in a font, as CSS has it, and how far that goes up and down from the baseline: in this browser, which may well
// show another font than the one that is asked for.
export type Measure = (text: string, font: string, features: readonly string[]) => Letters;
export interface Letters {
  readonly ascent: number;
  readonly descent: number;
  readonly width: number;
  readonly onPixels?: boolean;             // the browser has baselines only on whole pixels
}

// ---- tags and roles ----

type Name = 'label' | 'title' | 'none';    // how it is called: ARIA has no names for some
interface Kind { readonly tag: string; readonly role?: string; readonly name?: Name }

const KINDS: Readonly<Record<AccessRole, Kind>> = {
  page: { tag: 'div', role: 'group' }, slide: { tag: 'div', role: 'group' }, sheet: { tag: 'div', role: 'group' }, group: { tag: 'div', role: 'group' },
  header: { tag: 'div', role: 'group' }, footer: { tag: 'div', role: 'group' }, notes: { tag: 'div', role: 'group' }, note: { tag: 'div', role: 'note' },
  comments: { tag: 'div', role: 'group' }, comment: { tag: 'div', role: 'comment' },
  heading: { tag: 'div', role: 'heading', name: 'none' }, paragraph: { tag: 'p', name: 'none' }, list: { tag: 'ul', role: 'list' }, item: { tag: 'li', role: 'listitem', name: 'none' },
  table: { tag: 'div', role: 'table' }, grid: { tag: 'div', role: 'grid' }, row: { tag: 'div', role: 'row' }, cell: { tag: 'div', role: 'cell' },
  columnHeader: { tag: 'div', role: 'columnheader' }, rowHeader: { tag: 'div', role: 'rowheader' },
  picture: { tag: 'span', role: 'img' }, math: { tag: 'span', role: 'math' }, button: { tag: 'div', role: 'button' }, radio: { tag: 'div', role: 'radio' },
  text: { tag: 'span', name: 'none' }, link: { tag: 'a', role: 'link' }, noteLink: { tag: 'a', role: 'link' },
  inserted: { tag: 'ins', name: 'title' }, deleted: { tag: 'del', name: 'title' }, marked: { tag: 'mark', name: 'title' },
  checkbox: { tag: 'span', role: 'checkbox' }, field: { tag: 'span', role: 'textbox' }, choice: { tag: 'span', role: 'combobox' },
};

function kindOf({ role, level = 1, ordered, name, look }: AccessNode, inGrid: boolean): Kind {
  if (role === 'heading' && level <= 6) return { tag: `h${level}`, name: 'none' };
  if (role === 'list' && ordered) return { ...KINDS.list, tag: 'ol' };
  if (role === 'cell' && inGrid) return { ...KINDS.cell, role: 'gridcell' };
  if (role === 'text' && look?.raised) return { ...KINDS.text, tag: look.raised > 0 ? 'sup' : 'sub' };
  return role === 'group' && !name ? { tag: 'div' } : KINDS[role];
}

const LANGUAGE = /^[a-z]{2,3}(?:-|$)/i;     // Word's x-none is none that a voice could speak
const REACHED: ReadonlySet<AccessRole> = new Set(['link', 'noteLink', 'checkbox', 'field', 'choice', 'button', 'radio']); // by a screen reader, not by Tab

export function elementFor(node: AccessNode, context: ElementContext): ElementLook {
  const { role, name, description, language, rtl, id, level = 1, rows, columns, row, column, checked, locked, required, selected } = node, { words, prefix, inGrid = false } = context;
  const { tag, role: own, name: named = 'label' } = kindOf(node, inGrid), isTable = role === 'table' || role === 'grid', isCell = role === 'cell' || role === 'columnHeader' || role === 'rowHeader';
  const url = role === 'link' && node.url !== undefined ? safeLink(node.url) : undefined, isLabeled = named === 'label', about = isLabeled ? description : [name, description].filter(Boolean).join('. ');
  const all: Readonly<Record<string, string | number | boolean | undefined>> = {
    role: own, id: id && `${prefix}${id}`, lang: language && LANGUAGE.test(language) ? language : undefined, dir: rtl === undefined ? undefined : rtl ? 'rtl' : 'ltr', href: url, tabindex: REACHED.has(role) ? -1 : undefined,
    'aria-label': isLabeled ? name : undefined, 'aria-description': isLabeled ? about : undefined, title: isLabeled ? undefined : about,
    'aria-roledescription': role === 'slide' ? words.slideRole : undefined,
    'aria-level': role === 'heading' && level > 6 ? level : undefined,
    'aria-rowcount': isTable ? rows : undefined, 'aria-colcount': isTable ? columns : undefined, 'aria-rowindex': role === 'row' && row !== undefined ? row + 1 : undefined,
    'aria-colindex': isCell && column !== undefined ? column + 1 : undefined, 'aria-rowspan': isCell && (rows ?? 1) > 1 ? rows : undefined, 'aria-colspan': isCell && (columns ?? 1) > 1 ? columns : undefined,
    'aria-checked': role === 'checkbox' || role === 'radio' ? checked === true : undefined, 'aria-pressed': role === 'button' ? checked : undefined, 'aria-multiselectable': role === 'grid' || undefined, 'aria-readonly': locked && (role === 'field' || role === 'checkbox' || role === 'choice' || (isCell && inGrid)) ? true : undefined,
    'aria-required': required || undefined, 'aria-selected': selected, ...(role === 'choice' && { 'aria-expanded': false, 'aria-haspopup': 'listbox' }),
  };
  const attributes: Record<string, string> = {};
  for (const key in all) if (entryOf(all, key) !== undefined && entryOf(all, key) !== '') setEntry(attributes, key, String(entryOf(all, key)));
  return { tag, attributes, style: styleOf(node, context) };
}

// What leads from a number to its note, and from a text or a cell to what is said about it, if that is on the same page: `ids` are those there.
export function referring({ role, refers }: AccessNode, prefix: string, ids: ReadonlySet<string>): Readonly<Record<string, string | undefined>> {
  const id = refers && ids.has(refers) ? `${prefix}${refers}` : undefined;
  return { 'aria-details': id, ...(role === 'noteLink' && { href: id && `#${id}`, role: id ? 'doc-noteref' : 'link' }) };
}

// ---- where it is and how large the letters are ----

const px = (value: number): string => `${Math.round(value * 100) / 100}px`;

function styleOf(node: AccessNode, { place, fonts, measure }: ElementContext): string {
  const { role, box, turn, unseen, cuts, children } = node;
  if (role === 'text') return place ? lineStyle(node, place, fonts, measure) : '';
  const style = box ? [`position:absolute;left:${px(box.x)};top:${px(box.y)};width:${px(box.width)};height:${px(box.height)}`] : [];
  if (turn) style.push(`transform-origin:0 0;transform:matrix(${turn.map((value) => Math.round(value * 1e5) / 1e5).join()},0,0)`);
  if (unseen || cuts) style.push('overflow:hidden');
  const top = unseen || !box ? undefined : topOfLines(children);
  if (top !== undefined) style.push('white-space:pre;line-height:0', top > 0 ? `padding-top:${px(top)}` : '');
  return style.filter(Boolean).join(';');
}

// ---- pieces of text ----

// All of a paragraph is one run of text, in which the lines end where they do on the page: a word that a line ends in is still
// one word, and a sentence is read to its end. So the pieces are not put in their places but come to stand there, because they
// have the same fonts as on the page and the room before them that is there.
export interface InLine {
  readonly before: number;                 // the room from the piece before, or from the edge: at the left, or at the right in text that goes to the left
  readonly rtl?: true;
  readonly height: number;                 // down to the next line
  readonly up?: number;                    // how far the text begins above its box: a cell that is lower than its letters
  readonly ends?: true;                    // the line ends after it, without a sign for that in the text
}

const hasLines = new WeakMap<readonly AccessNode[], boolean>();
export function isLines(children: readonly AccessNode[] | undefined): boolean {
  if (!children?.length) return false;
  let is = hasLines.get(children);
  if (is === undefined) hasLines.set(children, (is = children.every(({ role }) => INLINE.has(role) || role === 'picture') && !leaves(children).next().done));
  return is;
}

// Where the first line begins: above it there may be some with nothing but pictures.
export function topOfLines(children: readonly AccessNode[] | undefined): number | undefined {
  if (!isLines(children)) return undefined;
  const [first] = leaves(children!);
  return first!.box!.y;
}

// The pieces of text, without what is around them.
function* leaves(children: readonly AccessNode[]): Generator<AccessNode> {
  for (const child of children) {
    if (child.children && child.role !== 'picture') yield* leaves(child.children);
    else if (child.role === 'text' && child.box) yield child;
  }
}

export function linesIn(children: readonly AccessNode[], width: number, rtl?: boolean): ReadonlyMap<AccessNode, InLine> {
  const places = new Map<AccessNode, InLine>(), lines: AccessNode[][] = [];
  for (const node of leaves(children)) {
    if (lines.length && lines.at(-1)![0]!.box!.y === node.box!.y) lines.at(-1)!.push(node);
    else lines.push([node]);
  }
  const up = Math.max(0, -(lines[0]?.[0]!.box!.y ?? 0));
  for (const [i, line] of lines.entries()) {
    const { y, height } = line[0]!.box!, next = lines[i + 1]?.[0]?.box!.y ?? 0, down = next > y ? Math.max(height, next - y) : height; // in the next column it goes up
    // The browser puts pieces that run different ways in the same order as we do. The room is between neighbors on the page.
    const seen = line.filter(({ look }) => look), ordered = seen.length < 2 || (!rtl && !seen.some((node) => node.rtl)) ? seen : seen.toSorted((a, b) => (rtl ? b.box!.x - a.box!.x : a.box!.x - b.box!.x));
    const before = new Map<AccessNode, number>();
    let end = rtl ? width : 0;
    for (const node of ordered) {
      const { x, width: own } = node.box!;
      before.set(node, rtl ? end - x - own : x - end);
      end = rtl ? x : x + own;
    }
    for (const [at, node] of line.entries()) {
      places.set(node, { before: before.get(node) ?? 0, ...(rtl && { rtl }), height: down, ...(up && { up }), ...(at === line.length - 1 && i < lines.length - 1 && !node.text!.endsWith('\n') && { ends: true }) });
    }
  }
  return places;
}

export const LINE_END = 'e';               // the class of what a line ends after, see `RULES`

const NONE: readonly string[] = [];
const FEATURES: Readonly<Record<string, string>> = { '-kern': 'font-kerning:none', '-liga': 'font-variant-ligatures:none', smcp: 'font-variant-caps:small-caps' };

function lineStyle({ text = '', look, baseline = 0, box, rtl: isLeftward }: AccessNode, { before, height, up = 0, rtl }: InLine, fonts?: FontNames, measure?: Measure): string {
  // A tab, the end of a line: to be read, but the room it takes is the next one's.
  if (!look) return `font-size:0;line-height:${px(height)};vertical-align:top`;
  const { family, size, bold, italic, underline, strike, letterSpacing = 0, wordSpacing = 0, features = NONE } = look, lines = [underline && 'underline', strike && 'line-through'].filter(Boolean).join(' ');
  const font = cssFont({ family, size: Math.round(size * 100) / 100, ...(bold && { bold }), ...(italic && { italic }) }, fonts, text), found = measure?.(text, font, features), letters = [...text].length;
  // Office's widths and those of the font that stands in for its own are not the same. The canvas stretches the letters, here they
  // are put further apart, but not those that join.
  const missing = found && !isLeftward ? box!.width - found.width - letterSpacing * letters - wordSpacing * (text.split(' ').length - 1) : 0;
  const apart = letterSpacing + (Math.abs(missing) >= 0.5 ? missing / letters : 0), low = (found ? baseline - baselineIn(height, found) : 0) - up;
  return [
    `font:${font};line-height:${px(height)};vertical-align:top`,
    Math.abs(before) >= 0.01 && `margin-${rtl ? 'right' : 'left'}:${px(before)}`, Math.abs(low) >= 0.25 && `position:relative;top:${px(low)}`,
    apart && `letter-spacing:${Math.round(apart * 1e4) / 1e4}px`, wordSpacing && `word-spacing:${px(wordSpacing)}`, lines && `text-decoration:${lines}`,
    ...features.map((feature) => entryOf(FEATURES, feature)),
  ].filter(Boolean).join(';');
}

// Where a browser puts the baseline in a line of this height: the letters are in the middle.
function baselineIn(height: number, letters: Letters): number {
  const ascent = Math.round(letters.ascent), descent = Math.round(letters.descent), above = (height - ascent - descent) / 2;
  return ascent + (letters.onPixels ? Math.floor(above) : above);
}

// ---- for all of them ----

export const CLASS = 'tenoffice-access';

// Whatever styles the page has for its own headings and lists have no business here. The letters are there, but clear: a browser
// that finds one marks its place. Not even colors that a user forces on all pages may make them visible, for the page below them
// is drawn in its own.
export const RULES = `
.${CLASS} { position: absolute; left: 0; top: 0; transform-origin: 0 0; contain: layout style; }
.${CLASS}.${CLASS} * { all: unset; tab-size: 0; text-rendering: geometricPrecision; }
.${CLASS}, .${CLASS}.${CLASS} * { color: transparent; forced-color-adjust: none; text-decoration-color: transparent; }
.${CLASS}.${CLASS} :is(div, p, ul, ol, li, h1, h2, h3, h4, h5, h6) { display: block; }
.${CLASS} .${LINE_END}::after { content: '\\a'; content: '\\a' / ''; white-space: pre; }
@media print { .${CLASS} { display: none; } }
`;
