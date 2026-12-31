// Themes: colors, a font and formats for everything on a page at once, in four variants. Pages say by number which theme of the
// drawing is theirs; what follows it has cells with THEMEVAL(), and 'quick styles' choose among its colors and formats. All
// that somebody has given a look by hand keeps that.
import { toHex, type Color, type ColorContext } from '../../core/color.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { blankDrawing, NO_STYLE, NORMAL_STYLE, ON_PAGE } from '../blank.ts';
import { placeOf } from '../formula/parse.ts';
import { THEMED, type Cell, type Row, type Sheet, type StyleSheet, type ThemePart, type VisioDocument, type VisioShape } from '../model.ts';
import { colorAt } from '../resolve/colors.ts';
import { cellAt, pageSheets, type SheetView } from '../resolve/sheets.ts';
import { rgbaIn, SCHEMES as NUMBERS, schemeFrom, themeOf, type VisioTheme } from '../resolve/theme-part.ts';
import { namedColors, OF_PAGE, themeFor, variantOf } from '../resolve/theme.ts';
import { pageColorOf, setPageColor } from './backdrop.ts';
import { freshId } from './carry.ts';
import { contentsAt, isGuarded, isLocked, nothing, pickedIn, plain, putCell, selectShapes, viewAt, type Command } from './context.ts';
import { isLine } from './frames.ts';
import { clearLook, openLeaves } from './look.ts';
import { lookOf, type LookNow } from './looks.ts';
import { newShape } from './make.ts';
import { stylesIn } from './shapes.ts';
import { LEADS, themePart, variantColors, type FormatSet, type ThemeDesign } from './themes/make.ts';
import { READY } from './themes/ready.ts';

export interface ThemeChoice {
  readonly name: string;
  readonly number: number;                 // what cells call it
  readonly colors: readonly string[];      // the six that stand out, '#RRGGBB'
  readonly background: string;             // of the page
  readonly font: string;
  readonly variants: readonly (readonly string[])[]; // the seven colors of each
  readonly from: ThemeDesign | ThemePart;
}

const css = (rgb: string): string => `#${rgb}`;
const choiceFrom = (design: ThemeDesign): ThemeChoice => ({
  name: design.name, number: design.number, colors: design.accents.map(css), background: css(design.background ?? 'FFFFFF'), font: design.font, variants: LEADS.map((lead) => variantColors(design, lead).map(css)), from: design,
});
// To choose from, in the order of a gallery. The first is what there is where nobody has chosen one.
export const THEMES: readonly ThemeChoice[] = READY.map(choiceFrom);

export interface NewTheme { readonly name: string; readonly colors: readonly string[]; readonly dark?: string; readonly background?: string; readonly font?: string; readonly formats?: FormatSet } // colors are 'RRGGBB'; fewer than six begin again
// One of somebody's own colors. `formats`: how shapes look with them, 'night' for a dark page.
export function makeTheme({ name, colors, dark = '1F2D42', background, font = 'Calibri', formats = 'flat' }: NewTheme): ThemeChoice {
  if (!colors.length) throw new RangeError('A theme takes a color at least');
  const all = [name, formats, font, dark, background, ...colors].join('|');
  let sum = 0;
  for (let i = 0; i < all.length; i++) sum = (sum * 31 + all.charCodeAt(i)) % 60_000;
  return choiceFrom({ name, number: 1000 + sum, accents: Array.from({ length: 6 }, (_, i) => colors[i % colors.length]!.toUpperCase()), dark: dark.toUpperCase(), font, formats, ...(background !== undefined && { background: background.toUpperCase() }) });
}

function choiceOf(part: ThemePart): ThemeChoice | undefined {
  const theme = themeOf(part);
  if (!theme) return undefined;
  const shown = (color: Color): string => css(toHex(rgbaIn(color, theme)));
  return {
    name: theme.name, number: theme.index, colors: (['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const).map((slot) => shown(theme.colors[slot])), background: theme.background, font: theme.font.latin, from: part,
    variants: theme.variants.map(({ colors }) => colors.map(shown)),
  };
}
// Those that are in the drawing already.
export const themesIn = ({ themeParts = [] }: VisioDocument): ThemeChoice[] => themeParts.flatMap((part) => choiceOf(part) ?? []);

const pageView = (drawing: VisioDocument, page: Path): SheetView => { const view = viewAt(drawing, page.slice(0, 2)); if (!view) throw new RangeError('There is no such page'); return view; };

// What a page has now: its theme, undefined for none, and which of the variants.
export function themeOn(drawing: VisioDocument, page: Path): { readonly theme: ThemeChoice; readonly variant: number } | undefined {
  const view = pageView(drawing, page), theme = themeFor(view, 'ThemeIndex') ?? themeFor(view, 'ColorSchemeIndex'), part = theme && drawing.themeParts?.find((one) => themeOf(one) === theme), choice = part && choiceOf(part);
  return choice && { theme: choice, variant: variantOf(view) };
}

// For menus of colors: what 'accent1' and the rest are on a page. `setLook` and `setTextLook` take colors by these names, and
// what is given one goes on with the theme.
export const themeColors = (drawing: VisioDocument, page: Path): NonNullable<ColorContext['theme']> => namedColors(pageView(drawing, page));

// ---- making a drawing able to follow ----

const VARIANTS = ['VariationColorIndex', 'VariationStyleIndex'] as const;
const LOOKS = ('LineWeight LineColor LinePattern Rounding LineCap LineColorTrans CompoundType FillForegnd FillBkgnd FillPattern FillForegndTrans FillBkgndTrans ShdwForegnd ShdwPattern ShdwForegndTrans ShapeShdwType ShapeShdwOffsetX ShapeShdwOffsetY ShapeShdwObliqueAngle ShapeShdwScaleFactor ShapeShdwBlur '
  + 'BevelTopType BevelTopWidth BevelTopHeight BevelContourColor BevelContourSize BevelMaterialType BevelLightingType BevelLightingAngle '
  + 'LineGradientDir LineGradientAngle FillGradientDir FillGradientAngle LineGradientEnabled FillGradientEnabled RotateGradientWithShape UseGroupGradient ReflectionTrans ReflectionSize ReflectionDist ReflectionBlur GlowColor GlowColorTrans GlowSize SoftEdgesSize').split(' ');
const LETTERS = ['Font', 'Color', 'Style', 'AsianFont', 'ComplexScriptFont'], FOLLOWS: Cell = { value: THEMED, formula: 'THEMEVAL()' }, STOPS = 10;
const all = (names: readonly string[], cell: Cell): Record<string, Cell> => Object.fromEntries(names.map((name) => [name, cell]));
const stops = (): Record<string, Row> => Object.fromEntries(Array.from({ length: STOPS }, (_, i) => [String(i), { cells: all(['GradientStopColor', 'GradientStopColorTrans', 'GradientStopPosition'], FOLLOWS) }]));
const nameOf = ({ universalName, name }: StyleSheet): string => universalName ?? name;

// Visio keeps what follows the theme in a style of its own, between the first of all and the rest. Without a theme all of its cells
// come to what the first one says, so that nothing looks different for it.
function followThemes(draft: Draft<VisioDocument>): void {
  if (draft.document.styles.some((style) => nameOf(style) === 'Theme')) return;
  for (const id of [NO_STYLE, NORMAL_STYLE]) stylesIn(draft)(id);
  const { styles } = draft.document, first = styles.find((style) => nameOf(style) === 'No Style')!, id = freshId(styles);
  for (const [i, style] of styles.entries()) {
    if (style === first) continue;
    for (const kind of ['lineStyle', 'fillStyle', 'textStyle'] as const) if (style[kind] === first.id) draft.set(['styles', i, kind], id);
    // Text by itself, and what is said beside a line, is in the color that can be read on the page
    if (nameOf(style) === 'Text Only') for (const [name, value] of [['QuickStyleFontColor', 0], ['QuickStyleFontMatrix', 1]] as const) if (!entryOf(style.cells, name)) draft.set(['styles', i, 'cells', name], plain(value));
    const behind = entryOf(style.cells, 'TextBkgnd');
    if (behind?.value === 2 && behind.formula === undefined) draft.set(['styles', i, 'cells', 'TextBkgnd'], ON_PAGE);
  }
  draft.insert(['styles'], styles.length, [{
    id, name: 'Theme', lineStyle: first.id, fillStyle: first.id, textStyle: first.id,
    cells: { ...all(LOOKS, FOLLOWS), ...all('LineColor FillColor ShadowColor FontColor LineMatrix FillMatrix EffectsMatrix FontMatrix'.split(' ').map((name) => `QuickStyle${name}`), plain(100)), ...all([...NUMBERS, ...VARIANTS, 'EmbellishmentIndex'], plain(OF_PAGE)) },
    sections: { Character: { rows: { 0: { cells: all(LETTERS, FOLLOWS) } } }, FillGradient: { rows: stops() }, LineGradient: { rows: stops() } },
  }]);
  // A gradient of somebody's own has no more stops than it had
  for (const [i, page] of draft.document.pages.entries()) eachShape(['pages', i], page.shapes, (path, { sections }) => {
    for (const kind of ['FillGradient', 'LineGradient']) {
      const rows = entryOf(sections, kind)?.rows;
      if (rows) for (let row = 0; row < STOPS; row++) if (!entryOf(rows, String(row))) draft.set([...path, 'sections', kind, 'rows', String(row)], { cells: {}, deleted: true });
    }
  });
}

function eachShape(path: Path, shapes: readonly VisioShape[], visit: (path: Path, shape: VisioShape) => void): void {
  for (const [i, shape] of shapes.entries()) { const own = [...path, 'shapes', i]; visit(own, shape); if (shape.shapes) eachShape(own, shape.shapes, visit); }
}

const numberOf = (drawing: VisioDocument, index: number): number | undefined => { const value = entryOf(drawing.pages[index]!.sheet.cells, 'ColorSchemeIndex')?.value; return typeof value === 'number' ? value : undefined; };
const putPage = (draft: Draft<VisioDocument>, index: number, cells: Readonly<Record<string, number>>): void => { for (const [name, value] of Object.entries(cells)) putCell(draft, ['pages', index, 'sheet'], placeOf(name), plain(value)); };
const numbered = (number: number): Record<string, number> => Object.fromEntries(NUMBERS.map((name) => [name, number]));
const components = (choice: ThemeChoice) => ('xml' in choice.from && themeOf(choice.from)?.schemes) || numbered(choice.number);

// Brings a theme into the drawing beside those in it. Pages that had none, and did not say so, say it now.
function bring(draft: Draft<VisioDocument>, { from, number }: ThemeChoice): void {
  const { themeParts: parts = [], pages } = draft.document, there = parts.findIndex((part) => themeOf(part)?.index === number), id = `theme${freshId(parts.map((part) => ({ id: part.id.replace(/\D+/g, '') })))}`;
  if ('xml' in from && parts.includes(from)) return;
  const part = 'xml' in from ? { ...from, id } : themePart(from, id);
  if (there >= 0) { if (parts[there]!.xml !== part.xml) draft.set(['themeParts', there], { ...part, id: parts[there]!.id }); return; }
  if (parts.length) { draft.insert(['themeParts'], parts.length, [part]); return; }
  for (const index of pages.keys()) if (numberOf(draft.document, index) === undefined) putPage(draft, index, numbered(0));
  draft.set(['themeParts'], [part]);
}

function dropUnused(draft: Draft<VisioDocument>): void {
  const { pages, masters, styles, themeParts: parts = [] } = draft.document, used = new Set<VisioTheme>();
  // A page can still be using the effects or fonts of a part whose palette was replaced.
  function remember({ cells }: Sheet, page = false): void {
    for (const name of NUMBERS) {
      const value = entryOf(cells, name)?.value;
      if (value === 0 || value === OF_PAGE || !page && typeof value !== 'number') continue;
      const theme = schemeFrom(parts, name, typeof value === 'number' ? value : -1);
      if (theme) used.add(theme);
    }
  }
  function visit(shapes: readonly VisioShape[]): void {
    for (const shape of shapes) {
      remember(shape);
      if (shape.shapes) visit(shape.shapes);
    }
  }
  for (const page of pages) { remember(page.sheet, true); visit(page.shapes); }
  for (const master of masters) { remember(master.sheet); visit(master.shapes); }
  for (const style of styles) remember(style);
  const kept = parts.filter((part) => { const theme = themeOf(part); return !theme || used.has(theme); });
  if (!kept.length) { draft.set(['themeParts'], undefined); return; }
  for (let i = parts.length - 1; i >= 0; i--) if (!kept.includes(parts[i]!)) draft.remove(['themeParts'], i);
}

// The page, and what lies behind it alone; or all of them.
function covered({ pages }: VisioDocument, page: Path | undefined): number[] {
  const index = page?.[1];
  if (typeof index !== 'number') return [...pages.keys()];
  if (!pages[index]) throw new RangeError('There is no such page');
  const found = [index];
  for (let at = index; ;) {
    const behind = pages.findIndex(({ id }) => id === pages[at]!.behind);
    if (behind < 0 || found.includes(behind) || pages.some((other, i) => i !== at && other.behind === pages[behind]!.id)) return found;
    found.push(at = behind);
  }
}

// ---- commands ----

export interface ApplyTheme {
  readonly page?: Path;                    // absent: all pages
  readonly variant?: number;               // 0 to 3
  readonly reset?: boolean;                // also what was given a look by hand follows it from now on
}

// A theme for a page or all of them, or `null` to take it away. One with a colored background colors the page.
export function applyTheme<S>(drawing: VisioDocument, selection: S, theme: ThemeChoice | null, { page, variant = 0, reset = false }: ApplyTheme = {}): Edit<S> {
  const draft = new Draft(drawing), pages = covered(drawing, page);
  if (theme) { followThemes(draft); bring(draft, theme); } else if (!drawing.themeParts?.length) return nothing(selection);
  for (const index of pages) {
    putPage(draft, index, { ...(theme ? components(theme) : numbered(0)), ...Object.fromEntries(VARIANTS.map((name) => [name, theme ? variant : 0])) });
    const at: Path = ['pages', index];
    if (reset) draft.add(clearLook(draft.document, selectShapes(...draft.document.pages[index]!.shapes.map((_, i) => [...at, 'shapes', i]))).ops);
    const cleared = draft.document;
    eachShape(at, cleared.pages[index]!.shapes, (path, { cells }) => {
      for (const name of NUMBERS) if ((entryOf(cells, name)?.value ?? OF_PAGE) !== OF_PAGE) putCell(draft, path, placeOf(name), plain(OF_PAGE));
      // A line that only somebody has drawn has the formats of those that connect: those of shapes may have none
      const view = theme && !entryOf(cells, 'QuickStyleType') && entryOf(cells, 'BeginX') ? viewAt(cleared, path) : undefined;
      if (view && isLine(view) && !view.is('FillPattern')) putCell(draft, path, placeOf('QuickStyleType'), plain(3));
    });
  }
  dropUnused(draft);
  for (const index of pages) {
    if (draft.document.pages[index]?.background) continue;
    const now = pageColorOf(draft.document, index), isColored = theme !== null && theme.background.toUpperCase() !== '#FFFFFF';
    if (isColored && !now) draft.add(setPageColor(draft.document, selection, index, 'theme').ops);
    if (!isColored && now?.follows) draft.add(setPageColor(draft.document, selection, index, null).ops);
  }
  return { ops: draft.ops, selection };
}

export function setVariant<S>(drawing: VisioDocument, selection: S, variant: number, page?: Path): Edit<S> {
  const draft = new Draft(drawing);
  for (const index of covered(drawing, page)) if (themeOn(drawing, ['pages', index])) putPage(draft, index, Object.fromEntries(VARIANTS.map((name) => [name, variant])));
  return { ops: draft.ops, selection };
}

// ---- quick styles ----

export interface QuickStyle {
  readonly color: number;                  // 0 and 1: the dark and the light one, 2 to 7: those that stand out, 100 to 106: of the variant
  readonly format: number;                 // 1, hardly seen, to 6, strong; 100 to 103: the first to fourth that the variant is for. 100 for both is what shapes have without one
}
export interface QuickLook extends QuickStyle { readonly fill: Fill; readonly line: LookNow['line']; readonly text: Color }

const ROWS = [1, 2, 3, 4, 5, 6], TEXT_COLOR = cellAt('Character', '0', 'Color');
const quickCells = ({ color, format }: QuickStyle): Record<string, Cell> => ({ ...all(['QuickStyleLineColor', 'QuickStyleFillColor', 'QuickStyleShadowColor', 'QuickStyleFontColor'], plain(color)), ...all(['QuickStyleLineMatrix', 'QuickStyleFillMatrix', 'QuickStyleEffectsMatrix', 'QuickStyleFontMatrix'], plain(format)) });

let plainDrawing: VisioDocument | undefined; // one that is able to follow a theme
// A drawing with nothing but shapes of those styles.
function probe(parts: readonly ThemePart[], cells: Readonly<Record<string, number>>, styles: readonly QuickStyle[]) {
  if (!plainDrawing) { const blank = blankDrawing(), draft = new Draft(blank); followThemes(draft); plainDrawing = draft.document; }
  const [page] = plainDrawing.pages, shapes = styles.map((style, i): VisioShape => { const shape = newShape(String(i + 1), { x: 0, y: 0, width: 72, height: 36 }, (id) => id); return { ...shape, cells: { ...shape.cells, ...quickCells(style) } }; });
  const own = { ...page!, sheet: { ...page!.sheet, cells: { ...page!.sheet.cells, ...Object.fromEntries(Object.entries(cells).map(([name, value]) => [name, plain(value)])) } }, shapes };
  return pageSheets({ ...plainDrawing, pages: [own], themeParts: parts }, own);
}

const looks = new WeakMap<readonly ThemePart[], Map<string, readonly QuickLook[]>>();
let usual: readonly ThemePart[] | undefined;
// To choose from: seven in a row, a neutral one and those that stand out, and a row for each format, as they look on that page. Without a theme they are those of the first.
export function quickStyles(drawing: VisioDocument, page: Path): readonly QuickLook[] {
  const view = pageView(drawing, page), theme = themeFor(view, 'ColorSchemeIndex');
  const parts = theme ? drawing.themeParts! : (usual ??= [themePart(READY[0]!, 'theme1')]);
  const cells = theme ? Object.fromEntries([...NUMBERS, ...VARIANTS].flatMap((name) => {
    const value = entryOf(view.sheet.cells, name)?.value;
    return typeof value === 'number' ? [[name, value] as const] : [];
  })) : numbered(READY[0]!.number);
  const key = JSON.stringify(cells);
  let known = looks.get(parts);
  if (!known) looks.set(parts, known = new Map());
  let found = known.get(key);
  if (!found) {
    const strong = (theme ? themeFor(view, 'FontSchemeIndex') : themeOf(parts[0]!))?.shapes.letters[4]?.color, neutral = strong && 'theme' in strong && strong.theme === 'dk1' ? 1 : 0; // where strong colors are light ones, white is what is neutral
    const styles = ROWS.flatMap((format) => [neutral, 2, 3, 4, 5, 6, 7].map((color): QuickStyle => ({ color, format })));
    if (known.size >= 64) known.clear();
    known.set(key, found = probe(parts, cells, styles).shapes.map((shape, i): QuickLook => { const { fill, line } = lookOf(shape); return { ...styles[i]!, fill, line, text: colorAt(shape, TEXT_COLOR) ?? { rgb: '000000' } }; }));
  }
  return found;
}

export const quickStyleOf = (view: SheetView): QuickStyle => ({ color: view.number('QuickStyleFillColor', 100), format: view.number('QuickStyleFillMatrix', 100) });

const COLORS = ['FillForegnd', 'LineColor'], ASKS = /THEMEVAL\(\s*(?:\)|"(?:Fill|Line|Text|Connector)Color)/i;
const KEPT_BY_LINES = new Set(['LinePattern', 'FillPattern', 'LineCap', 'CompoundType', 'Rounding']);

// Takes away what a shape was given by hand, but for what is guarded.
export const setQuickStyle: Command<[style: QuickStyle]> = (drawing, selection, style) => {
  const picked = pickedIn(drawing, selection), draft = new Draft(drawing), styled: Path[] = [], hasTheme = new Map<unknown, boolean>();
  for (const one of openLeaves(drawing, picked)) {
    const { path, shape, view } = one, isPicked = picked.includes(one), line = isLine(view), page = path.slice(0, 2), formula = (place: string | typeof TEXT_COLOR): string => view.find(typeof place === 'string' ? placeOf(place) : place)?.formula ?? '';
    if (!isPicked && ![...COLORS, TEXT_COLOR].some((place) => ASKS.test(formula(place))) && !COLORS.some((name) => entryOf(shape.cells, name))) continue; // a part that asks the whole goes on with that
    if (!styled.length) followThemes(draft);
    styled.push(path);
    if (!hasTheme.has(page[1])) hasTheme.set(page[1], themeFor(pageView(draft.document, page), 'ColorSchemeIndex') !== undefined);
    if (!hasTheme.get(page[1])) {
      // Where the page has no theme the shape has one for itself
      const [first] = themesIn(draft.document), choice = first ?? THEMES[0]!;
      if (!first) bring(draft, choice);
      if (!first || !themeFor(view, 'ColorSchemeIndex')) for (const [name, value] of Object.entries(components(choice))) putCell(draft, path, placeOf(name), plain(value));
    } else if (!themeFor(view, 'ColorSchemeIndex')) for (const name of NUMBERS) putCell(draft, path, placeOf(name), plain(OF_PAGE));
    for (const name of LOOKS) if (entryOf(shape.cells, name) && !isGuarded(view, name) && !(line && KEPT_BY_LINES.has(name))) putCell(draft, path, placeOf(name), undefined);
    for (const section of ['FillGradient', 'LineGradient']) if (entryOf(shape.sections, section)) draft.set([...path, 'sections', section], undefined);
    for (const row of Object.keys(entryOf(shape.sections, 'Character')?.rows ?? {})) for (const name of ['Color', 'ColorTrans']) putCell(draft, path, cellAt('Character', row, name), undefined);
    for (const [name, cell] of Object.entries(quickCells(style))) if (!isLocked(view, name.endsWith('Matrix') ? 'ThemeEffects' : 'ThemeColors')) putCell(draft, path, placeOf(name), cell);
    if (line && !shape.master && !view.is('FillPattern') && !view.is('QuickStyleType')) putCell(draft, path, placeOf('QuickStyleType'), plain(3));
  }
  // What its master or a style says by itself, and not by the theme, gives way
  const { document } = draft;
  for (const path of styled) {
    const now = viewAt(document, path)!;
    for (const place of [...COLORS.map((name) => placeOf(name)), TEXT_COLOR]) if (now.find(place)?.formula === undefined) putCell(draft, path, place, FOLLOWS);
  }
  return { ops: draft.ops, selection };
};
