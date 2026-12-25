// New presentations: what stands on the slides is in content.ts, what they start from in blank.ts.
import { Draft, insert, type NewDrawing } from '../core/drawing/edit/index.ts';
import { tidy } from '../core/drawing/edit/transform.ts';
import type { Frame, ListStyle, Shape, TextBody, TextLevel } from '../core/drawing/model.ts';
import type { ColorMap, Theme } from '../core/drawing/theme.ts';
import { entryOf } from '../core/entries.ts';
import { blankPresentation } from './blank.ts';
import type { NewBackground, NewSlide, PictureOf } from './content.ts';
import { backgroundOf, insertSlides } from './edit/compose.ts';
import { isPictureOf, pictureOf } from './edit/drawings.ts';
import { setFooters, type FooterChange } from './edit/footers.ts';
import { isEdge, isHolder, isTitle, shapesFor } from './edit/placeholders.ts';
import type { Layout, Master, Presentation } from './model.ts';

export interface NewPresentation extends Partial<Omit<Presentation, 'kind' | 'slides' | 'sections'>>, Pick<FooterChange, 'date' | 'footer' | 'slideNumber'> {
  readonly slides?: readonly NewSlide[];   // default: one with nothing on it but room for titles
  readonly theme?: Theme;                  // colors and fonts: see `createTheme`
  readonly design?: Design;
}

// How a design of one's own is different from Office's: on the master, which all layouts follow in what they do not say
// themselves, and on layouts, by their names.
export interface Design extends SheetDesign {
  readonly layouts?: Readonly<Record<string, SheetDesign>>;
}
export interface SheetDesign {
  readonly background?: NewBackground;
  readonly dark?: boolean;                 // light text on a dark background
  readonly drawings?: readonly (NewDrawing | PictureOf)[]; // behind what is on the slides: a logo, a line
  readonly showMasterShapes?: boolean;     // on a layout: with those of the master, which is usual
  readonly title?: PlaceDesign;
  readonly body?: PlaceDesign;             // of all places but the title. A frame is for the first
}
export interface PlaceDesign extends TextLevel {
  readonly frame?: Frame;
  readonly anchor?: TextBody['anchor'];
  readonly levels?: readonly TextLevel[];  // what is different from level to level
}

// A presentation with these slides that otherwise is like a new one in PowerPoint. What else is given replaces that, so for
// slides in the design of a template: createPresentation({ ...(await read(template)), slides }).
export function createPresentation({ slides, theme, design, date, footer, slideNumber, ...parts }: NewPresentation = {}): Presentation {
  const { width, height } = parts, blank = blankPresentation({ ...(width !== undefined && { width }), ...(height !== undefined && { height }), ...(theme && { theme }) });
  const start = { ...blank, ...parts, slides: [] }, { sections: _, ...empty }: Presentation = start; // those of a template have its slides
  const draft = new Draft<Presentation>({ ...empty, ...(theme && parts.masters && { themes: { ...empty.themes, [entryOf(parts.masters, empty.masterOrder[0]!)!.theme]: theme } }) });
  if (design) redesign(draft, design);
  if (slides) draft.add(...insertSlides(draft.document, 0, slides, (i) => String(256 + i)).ops);
  else { const layout = entryOf(draft.document.masters, draft.document.masterOrder[0]!)!.layouts[0]!; draft.insert(['slides'], 0, [{ id: '256', layout, shapes: shapesFor(draft.document, layout) }]); }
  const edges = { ...(date !== undefined && { date }), ...(footer !== undefined && { footer }), ...(slideNumber !== undefined && { slideNumber }) };
  if (Object.keys(edges).length) draft.add(...setFooters(draft.document, { slides: [] }, { date: null, footer: null, slideNumber: false, ...edges }, { all: true, notOnTitle: parts.hideTitleFooters ?? false }).ops);
  return draft.document;
}

// ---- designs ----

function redesign(draft: Draft<Presentation>, { layouts = {}, ...own }: Design): void {
  const master = draft.document.masterOrder[0]!, ids = entryOf(draft.document.masters, master)!.layouts, old = bodyFrame(draft, master);
  change(draft, ['masters', master], own);
  const body = bodyFrame(draft, master);
  if (old && body && own.body?.frame) for (const id of ids) moveHalves(draft, id, old, body);
  for (const [name, design] of Object.entries(layouts)) {
    const id = ids.find((id) => entryOf(draft.document.layouts, id)?.name === name);
    if (id === undefined) throw new RangeError(`There is no layout '${name}', only ${ids.map((id) => `'${entryOf(draft.document.layouts, id)?.name}'`).join(', ')}`);
    change(draft, ['layouts', id], design);
  }
}

const bodyFrame = ({ document }: Draft<Presentation>, master: string): Frame | undefined => entryOf(document.masters, master)!.shapes.find(({ placeholder }) => placeholder?.type === 'body')?.frame;
const DARK: Partial<ColorMap> = { bg1: 'dk1', tx1: 'lt1', bg2: 'dk2', tx2: 'lt2' }, LIGHT: Partial<ColorMap> = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };

function change(draft: Draft<Presentation>, path: readonly ['masters' | 'layouts', string], { background, dark, drawings = [], showMasterShapes, title, body }: SheetDesign): void {
  const [list, id] = path, sheet = draft.get<Master | Layout>(path)!, shapes = [...path, 'shapes'];
  if (background !== undefined) draft.set([...path, 'background'], backgroundOf(draft, background));
  if (dark !== undefined) draft.set([...path, 'colorMap'], { ...entryOf(draft.document.masters, 'master' in sheet ? sheet.master : id)!.colorMap, ...(dark ? DARK : LIGHT) });
  if (showMasterShapes !== undefined && list === 'layouts') draft.set([...path, 'showMasterShapes'], showMasterShapes);
  if (list === 'masters') {
    if (title) draft.set([...path, 'titleStyle'], restyled((sheet as Master).titleStyle, title));
    if (body) draft.set([...path, 'bodyStyle'], restyled((sheet as Master).bodyStyle, body));
  }
  let isFirst = true;
  for (const [i, holder] of sheet.shapes.entries()) {
    if (!isHolder(holder) || holder.type !== 'shape' || isEdge(holder.placeholder.type)) continue;
    const own = isTitle(holder.placeholder) ? title : body, frame = own?.frame && (own === title || isFirst) ? own.frame : undefined;
    if (own === body) isFirst = false;
    if (frame) draft.set([...shapes, i, 'frame'], frame);
    if (own?.anchor) draft.set([...shapes, i, 'body', 'anchor'], own.anchor);
    if (own && list === 'layouts' && (own.character || own.paragraph || own.levels)) draft.set([...shapes, i, 'listStyle'], restyled((holder as Shape).listStyle, own));
  }
  draft.add(...insert(draft.document, shapes, drawings.map((drawing) => (isPictureOf(drawing) ? pictureOf(draft, drawing) : drawing)), 0).ops);
}

const restyled = (style: ListStyle | undefined, { character, paragraph, levels = [] }: PlaceDesign): ListStyle => ({
  ...style,
  levels: Array.from({ length: Math.max(style?.levels.length ?? 0, levels.length, 1) }, (_, i): TextLevel => {
    const old = style?.levels[i], own = levels[i];
    const both = { ...old?.paragraph, ...paragraph, ...own?.paragraph }, letters = { ...old?.character, ...character, ...own?.character };
    return { ...old, ...(Object.keys(both).length && { paragraph: both }), ...(Object.keys(letters).length && { character: letters }) };
  }),
});

// Places that share the master's room between them, side by side, go on doing that when it is another.
function moveHalves(draft: Draft<Presentation>, layout: string, from: Frame, to: Frame): void {
  const { type = '', shapes } = entryOf(draft.document.layouts, layout)!;
  if (!SHARED.has(type)) return;
  const scaleX = to.width / from.width, scaleY = to.height / from.height;
  for (const [i, { placeholder, frame }] of shapes.entries()) {
    if (!frame || !placeholder || isTitle(placeholder)) continue;
    draft.set(['layouts', layout, 'shapes', i, 'frame'], tidy({ ...frame, x: to.x + (frame.x - from.x) * scaleX, y: to.y + (frame.y - from.y) * scaleY, width: frame.width * scaleX, height: frame.height * scaleY }));
  }
}
const SHARED: ReadonlySet<string> = new Set(['twoObj', 'twoTxTwoObj']);
