// What a slide's shapes look like when everything they do not say themselves has been looked up: a placeholder's place
// and formatting from the layout and the master, text formatting through the list styles, colors through the color map.
import type { Drawing, Frame, Group, ListStyle, Placeholder, Shape, ShapeLook, ShapeStyle, TextBody, TextLevel } from '../../core/drawing/model.ts';
import type { TextOwner } from '../../core/drawing/paint/environment.ts';
import { asListStyle, cascadeCharacter, cascadeParagraph } from '../../core/drawing/list-style.ts';
import { fontOf } from '../../core/drawing/paint/look.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import type { Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { copied } from '../../core/paint/tags.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { textLength, type RichText } from '../../core/text/text.ts';
import { defaultNotesMaster } from '../blank.ts';
import type { Background, Layout, Master, Notes, NotesMaster, Presentation, Slide } from '../model.ts';
import { slidePosition } from './positions.ts';
import { remember } from './remember.ts';

// A slide, layout, master or notes page with what it stands on. `slide` is there for a slide and its notes, `notes`
// only for the notes page, whose master is `notesMaster`.
export interface Sheet {
  readonly presentation: Presentation;
  readonly path: Path;                     // where that whose own shapes are shown is in the presentation: ['slides', 3]
  readonly slide?: Slide;
  readonly layout?: Layout;
  readonly master?: Master;
  readonly notes?: Notes;
  readonly notesMaster?: NotesMaster;
  readonly page?: number;                  // of handouts, which is the number shown on it
  readonly theme: Theme;
  readonly colorMap: ColorMap;
}

const withOverride = remember((theme: Theme, override: Partial<Theme> | undefined): Theme => (override ? { ...theme, ...override } : theme));
const themeOf = ({ themes }: Presentation, id: string | undefined): Theme => entryOf(themes, id ?? '') ?? Object.values(themes)[0] ?? OFFICE_THEME;

// The slide, layout, master or notes page that a path leads into.
export function sheetAt(presentation: Presentation, [list, key, part]: Path): Sheet | undefined {
  if (list === 'slides') {
    const slide = presentation.slides[key as number];
    return slide && (part === 'notes' ? sheetOfNotes(presentation, slide) : sheetOf(presentation, slide));
  }
  if (list === 'layouts') return entryOf(presentation.layouts, key as string) && sheetOfLayout(presentation, key as string);
  if (list === 'masters') return entryOf(presentation.masters, key as string) && sheetOfMaster(presentation, key as string);
  const notesMaster = list === 'notesMaster' || list === 'handoutMaster' ? presentation[list] : undefined;
  return notesMaster && { presentation, path: [list!], notesMaster, theme: themeOf(presentation, notesMaster.theme), colorMap: notesMaster.colorMap };
}

// A slide that is not in the presentation as it is, for it is being changed, counts as the one there with its id.
const pathOf = ({ slides }: Presentation, slide: Slide): Path => {
  const index = slidePosition(slides, slide);
  return ['slides', index < 0 ? slidePosition(slides, slide.id) : index];
};

// A shared slide should not keep earlier presentations alive through the sheets made from them.
const sheets = new WeakMap<Presentation, WeakMap<Slide, Sheet>>();
export function sheetOf(presentation: Presentation, slide: Slide): Sheet {
  let known = sheets.get(presentation);
  if (!known) sheets.set(presentation, (known = new WeakMap()));
  const found = known.get(slide);
  if (found) return found;
  const below = entryOf(presentation.layouts, slide.layout) ? sheetOfLayout(presentation, slide.layout) : sheetOfMaster(presentation, presentation.masterOrder[0] ?? '');
  const sheet = { ...below, path: pathOf(presentation, slide), slide, theme: withOverride(below.theme, slide.theme), colorMap: slide.colorMap ?? below.colorMap };
  known.set(slide, sheet);
  return sheet;
}

// A layout's own colors hold for the slides that stand on it too.
export function sheetOfLayout(presentation: Presentation, id: string): Sheet {
  const layout = entryOf(presentation.layouts, id), below = sheetOfMaster(presentation, layout?.master ?? '');
  return layout ? { ...below, path: ['layouts', id], layout, theme: withOverride(below.theme, layout.theme), colorMap: layout.colorMap ?? below.colorMap } : below;
}

export function sheetOfMaster(presentation: Presentation, id: string): Sheet {
  const master = entryOf(presentation.masters, id);
  return { presentation, path: ['masters', id], ...(master && { master }), theme: themeOf(presentation, master?.theme), colorMap: master?.colorMap ?? {} };
}

// A page of handouts, whose master a presentation without one has from its notes: all but what is about one slide.
export const sheetOfHandouts = (presentation: Presentation, page: number): Sheet => {
  const { handoutMaster = handoutMasterFor(notesMasterFor(presentation)) } = presentation;
  return { presentation, path: ['handoutMaster'], page, notesMaster: handoutMaster, theme: themeOf(presentation, handoutMaster.theme), colorMap: handoutMaster.colorMap };
};
const handoutMasterFor = remember((master: NotesMaster): NotesMaster => ({ ...master, shapes: master.shapes.filter(({ placeholder }) => placeholder && placeholder.type !== 'slideImage' && placeholder.type !== 'body') }));

const notesMasterFor = remember((presentation: Presentation) => presentation.notesMaster ?? defaultNotesMaster(presentation));
export function sheetOfNotes(presentation: Presentation, slide: Slide): Sheet {
  const { notes } = slide, notesMaster = notesMasterFor(presentation);
  return {
    presentation, path: notes ? [...pathOf(presentation, slide), 'notes'] : ['notesMaster'], slide, notesMaster, ...(notes && { notes }),
    theme: withOverride(themeOf(presentation, notesMaster.theme), notes?.theme), colorMap: notes?.colorMap ?? notesMaster.colorMap,
  };
}

// ---- placeholders ----

// Kinds between which placeholders pass on what they look like. Whatever is not of these holds content, of any type.
const KINDS: Readonly<Partial<Record<Placeholder['type'], 'title' | 'date' | 'footer' | 'header' | 'slideNumber' | 'slideImage'>>> = {
  title: 'title', centeredTitle: 'title', date: 'date', footer: 'footer', header: 'header', slideNumber: 'slideNumber', slideImage: 'slideImage',
};
const kindOf = ({ type }: Placeholder): string => KINDS[type] ?? 'content';

// A master or layout is shared by many slides. All three searches take the first matching shape, in file order.
const placeholders = remember((shapes: readonly Drawing[]) => {
  const byIndex = new Map<number, Drawing>(), byType = new Map<Placeholder['type'], Drawing>(), byKind = new Map<string, Drawing>();
  for (const shape of shapes) {
    if (!shape.placeholder) continue;
    const { index = 0, type } = shape.placeholder, kind = kindOf(shape.placeholder);
    if (!byIndex.has(index)) byIndex.set(index, shape);
    if (!byType.has(type)) byType.set(type, shape);
    if (!byKind.has(kind)) byKind.set(kind, shape);
  }
  return { byIndex, byType, byKind };
});

// The placeholder of a layout that one on a slide fills. PowerPoint 2021 goes by the index alone and takes the first that has it, of
// whatever kind (measured with 30 pairs): none is 0, which is the title's, so that text in a file of LibreOffice, whose layouts have
// no other index, looks like a title where it says nothing itself. What has an index that the layout has not got inherits nothing
// there, and without a place of its own is not shown; here titles, dates, footers and numbers still find theirs.
export function onLayout(placeholder: Placeholder, shapes: readonly Drawing[]): Drawing | undefined {
  if (!shapes.length) return undefined;
  const { byIndex, byType, byKind } = placeholders(shapes), kind = kindOf(placeholder);
  return byIndex.get(placeholder.index ?? 0) ?? (kind !== 'content' ? byKind.get(kind) : placeholder.index === undefined ? byType.get(placeholder.type) : undefined);
}

// The placeholder of a master that stands behind one: masters have one of each kind.
export function onMaster(placeholder: Placeholder, shapes: readonly Drawing[]): Drawing | undefined {
  if (!shapes.length) return undefined;
  const { byType, byKind } = placeholders(shapes);
  return byType.get(placeholder.type) ?? byKind.get(kindOf(placeholder));
}

// What a drawing on the sheet inherits from, the nearest first.
export function ancestorsOf({ placeholder }: Drawing, { slide, layout, master, notesMaster }: Sheet): readonly Drawing[] {
  if (!placeholder) return [];
  if (notesMaster) return present(onMaster(placeholder, notesMaster.shapes));
  const onIt = slide && layout ? onLayout(placeholder, layout.shapes) : undefined;
  return present(onIt, (slide || layout) && master ? onMaster(onIt?.placeholder ?? placeholder, master.shapes) : undefined);
}
const present = <T>(...values: readonly (T | undefined)[]): T[] => values.filter((value) => value !== undefined);

export function frameOf(drawing: Drawing, sheet: Sheet): Frame | undefined {
  return drawing.frame ?? ancestorsOf(drawing, sheet).find(({ frame }) => frame)?.frame;
}

const merged = <T extends object>(own: T | undefined, inherited: readonly (T | undefined)[]): T | undefined => {
  const all = present(own, ...inherited);
  return all.length > 1 ? Object.assign({}, ...all.toReversed()) as T : all[0];
};
const shapesIn = (drawings: readonly Drawing[]): Shape[] => drawings.filter((drawing) => drawing.type === 'shape');

// The titles of title slides stand in the middle of their boxes if their master has none, other titles do not.
export function bodyOf(shape: Shape, sheet: Sheet): TextBody {
  const body = merged(shape.body, shapesIn(ancestorsOf(shape, sheet)).map(({ body }) => body)) ?? {}, { placeholder } = shape;
  const isAlone = placeholder?.type === 'centeredTitle' && !sheet.notesMaster && sheet.master && !onMaster(placeholder, sheet.master.shapes);
  return isAlone && !body.anchor ? { ...body, anchor: 'center' } : body;
}

// The drawing with all that it inherits laid in, apart from the formatting of its text.
export const resolveDrawing = <D extends Drawing>(drawing: D, sheet: Sheet): D => copied(resolved(drawing, sheet), drawing);

function resolved<D extends Drawing>(drawing: D, sheet: Sheet): D {
  if (drawing.type === 'group') return withChildren(drawing, sheet) as D;
  const from = ancestorsOf(drawing, sheet);
  if (!from.length) return drawing;
  const frame = drawing.frame ?? from.find((other) => other.frame)?.frame, result = frame ? { ...drawing, frame } : drawing;
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return result;
  const own: ShapeLook = drawing, looks = shapesIn(from).map((look) => underStyle(own.style, look));
  const first = <K extends keyof ShapeLook>(key: K): Partial<ShapeLook> => {
    const value = own[key] ?? looks.find((look) => look[key] !== undefined)?.[key];
    return value === undefined ? {} : { [key]: value };
  };
  const line = merged(own.line, looks.map((look) => look.line));
  return {
    ...result, ...first('geometry'), ...first('fill'), ...first('effects'), ...first('style'), ...first('scene3d'), ...(line && { line }),
    ...(drawing.type === 'shape' && { body: bodyOf(drawing, sheet) }),
  };
}

// What a shape's own style names goes before all that it inherits, even if that is said outright.
const underStyle = (style: ShapeStyle | undefined, { fill, line, effects, ...look }: ShapeLook): ShapeLook => ({
  ...look, ...(fill && !style?.fill?.index && { fill }), ...(line && !style?.line?.index && { line }), ...(effects && !style?.effect?.index && { effects }),
});

// Files have placeholders in groups now and then, though PowerPoint makes none.
function withChildren(group: Group, sheet: Sheet): Group {
  const children = group.children.map((child) => resolveDrawing(child, sheet));
  return children.some((child, i) => child !== group.children[i]) ? { ...group, children } : group;
}

export const isEmptyPlaceholder = (drawing: Drawing): drawing is Shape & { readonly placeholder: Placeholder } =>
  drawing.type === 'shape' && drawing.placeholder !== undefined && (!drawing.text || textLength(drawing.text) <= 1);

// ---- text ----

// What titles and contents look like where the styles of their master do not say it: not as the theme has it (PowerPoint 2021).
const LEFT_OPEN = asListStyle({ color: { rgb: '000000' }, font: { latin: 'Arial' }, size: 18 });

// The list styles that a shape's text takes its formatting from, the weakest first. `defaults` are what the shape's
// style or the table's says. Text that is in no placeholder follows the presentation's defaults, and that in tables the
// master's: so say the heights that PowerPoint gave text boxes and rows where the two differ.
export function stylesOf(drawing: Drawing, sheet: Sheet, defaults: CharacterProps, cell?: TextOwner['cell']): readonly (ListStyle | undefined)[] {
  const { presentation: { defaultText }, master, notesMaster } = sheet, { placeholder } = drawing;
  const own = drawing.type === 'shape' ? drawing.listStyle : undefined;
  if (drawing.type === 'table') return [defaultText, master?.otherStyle, asListStyle(defaults), cell && drawing.table.rows[cell.row]?.cells[cell.column]?.listStyle];
  if (!placeholder) return [master?.otherStyle, defaultText, asListStyle(defaults), own];
  const from = ancestorsOf(drawing, sheet), kind = kindOf(from[0]?.placeholder ?? placeholder), below = shapesIn(from).map(({ listStyle }) => listStyle).toReversed();
  // Titles and contents have a style of their own, and take nothing from the defaults that it does not say.
  const of = kind === 'title' ? [master?.titleStyle] : kind === 'content' ? [notesMaster ? notesMaster.textStyle : master?.bodyStyle] : [defaultText, master?.otherStyle];
  return [...(kind === 'title' || kind === 'content' ? [LEFT_OPEN] : []), ...of, asListStyle(defaults), ...below, own];
}

// The formatting of a paragraph with these properties of its own, for toolbars and for editing.
export function paragraphOf(shape: Shape, props: ParagraphProps, sheet: Sheet): TextLevel {
  const font = resolveDrawing(shape, sheet).style?.font, level = props.level ?? 0;
  const styles = stylesOf(shape, sheet, font ? { ...fontOf(font.role), ...(font.color && { color: font.color }) } : {});
  return { paragraph: cascadeParagraph(styles, level, props), character: cascadeCharacter(styles, level) };
}

// ---- backgrounds ----

// The slide's own background, or that of what it stands on.
export const backgroundOf = ({ slide, layout, master, notes, notesMaster }: Sheet): Background | undefined =>
  (notesMaster ? notes?.background ?? notesMaster.background : slide?.background ?? layout?.background ?? master?.background);

// The box of the title that a background is shaded from, if there is one.
export function titleBehind(sheet: Sheet): Frame | undefined {
  const { slide, layout, master, notesMaster } = sheet, background = backgroundOf(sheet);
  if (notesMaster || !background || !('fill' in background) || !background.followsTitle) return undefined;
  const title = (slide ?? layout ?? master)?.shapes.find(({ placeholder, hidden }) => placeholder && !hidden && kindOf(placeholder) === 'title');
  return title && frameOf(title, sheet);
}

// ---- what is seen ----

const fixed = remember((shapes: readonly Drawing[]) => shapes.filter(({ placeholder }) => !placeholder));

// The drawings that a slide shows of its layout and master, from the back to the front: all but the placeholders, which
// are only patterns for the slide's own.
export function behind({ slide, layout, master, notes, notesMaster }: Sheet): readonly { readonly of: 'master' | 'layout'; readonly shapes: readonly Drawing[] }[] {
  if (notesMaster) return notes?.showMasterShapes === false ? [] : [{ of: 'master', shapes: fixed(notesMaster.shapes) }];
  const above = slide ?? layout;
  if (!above || above.showMasterShapes === false) return [];
  return [
    ...(slide && layout?.showMasterShapes === false ? [] : [{ of: 'master', shapes: master ? fixed(master.shapes) : [] } as const]),
    ...(slide && layout ? [{ of: 'layout', shapes: fixed(layout.shapes) } as const] : []),
  ];
}

// ---- notes ----

// What the speaker has written for a slide.
export function notesOf({ notes }: Slide): RichText | undefined {
  const body = notes?.shapes.find((shape) => shape.placeholder?.type === 'body');
  return body?.type === 'shape' ? body.text : undefined;
}
