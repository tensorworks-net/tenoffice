// What the commands on drawings and on text have to be told about slides: where placeholders are and what they look like,
// which the layout and the master say.
import { blockOf, cellPath, drawingAt, type CellSelection, type LookOptions, type Place } from '../../core/drawing/edit/index.ts';
import type { Drawing, Shape, TableFrame } from '../../core/drawing/model.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { cellText } from '../../core/drawing/paint/table.ts';
import { get, samePath, type Path } from '../../core/document/op.ts';
import { rangeOf, type TextContext, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isRichText, textLength, type RichText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import { frameOf, paragraphOf, resolveDrawing, sheetOf, sheetOfLayout, sheetOfMaster, sheetOfNotes, stylesOf, type Sheet } from '../resolve/index.ts';

// Selected slides, in the overview or beside the one that is edited.
export interface SlideSelection {
  readonly slides: readonly Place[];       // ['slides', 3]
}
export const selectSlides = (...indexes: readonly number[]): SlideSelection => ({ slides: indexes.map((index) => ({ path: ['slides', index] })) });

// The selected slides that there are, in their order.
export function slidesIn({ slides }: Presentation, selection: SlideSelection): { readonly index: number; readonly path: Path; readonly slide: Slide }[] {
  const indexes = new Set(selection.slides.flatMap(({ path: [list, index] }) => (list === 'slides' && typeof index === 'number' && slides[index] ? index : [])));
  return [...indexes].sort((a, b) => a - b).map((index) => ({ index, path: ['slides', index], slide: slides[index]! }));
}

// The slide, layout, master or notes page that a path leads into, with what it stands on.
export function sheetAt(presentation: Presentation, path: Path): Sheet | undefined {
  const [list, key, part] = path;
  if (list === 'slides') {
    const slide = presentation.slides[key as number];
    return slide && (part === 'notes' ? sheetOfNotes(presentation, slide) : sheetOf(presentation, slide));
  }
  if (list === 'layouts') return presentation.layouts[key as string] && sheetOfLayout(presentation, key as string);
  if (list === 'masters') return presentation.masters[key as string] && sheetOfMaster(presentation, key as string);
  const notesMaster = list === 'notesMaster' || list === 'handoutMaster' ? presentation[list] : undefined;
  return notesMaster && { presentation, notesMaster, theme: presentation.themes[notesMaster.theme] ?? Object.values(presentation.themes)[0]!, colorMap: notesMaster.colorMap };
}

// The options for commands on drawings.
export const onSlides = (presentation: Presentation, presets?: Presets): LookOptions => ({
  frameOf: (drawing, path) => { const sheet = sheetAt(presentation, path); return sheet && frameOf(drawing, sheet); },
  lookOf: (drawing, path) => {
    const sheet = sheetAt(presentation, path), resolved = sheet ? resolveDrawing(drawing, sheet) : drawing;
    if (resolved.type !== 'shape' && resolved.type !== 'picture') return undefined;
    const themed = !resolved.effects && resolved.style?.effect && sheet?.theme.effects[resolved.style.effect.index - 1];
    if (!themed) return resolved;
    const { scene3d: _, ...effects } = themed;
    return { ...resolved, effects };
  },
  ...(presets && { presets }),
});

// ---- text ----

// The drawing whose text is at a path, and in which cell of it.
export function ownerOf(document: unknown, path: Path): { readonly drawing: Drawing; readonly path: Path; readonly cell?: { readonly row: number; readonly column: number } } | undefined {
  if (path.at(-1) !== 'text') return undefined;
  const cell = path.at(-3) === 'cells' ? { row: path.at(-4) as number, column: path.at(-2) as number } : undefined;
  const at = path.slice(0, cell ? -6 : -1), drawing = drawingAt(document, at);
  return drawing && { drawing, path: at, ...(cell && { cell }) };
}

// The formatting of a level in a text, before what its paragraphs and characters say themselves.
function levelAt(presentation: Presentation, path: Path, props: ParagraphProps): { readonly paragraph: ParagraphProps; readonly character: CharacterProps } {
  const owner = ownerOf(presentation, path), sheet = owner && sheetAt(presentation, path);
  if (!sheet) return { paragraph: props, character: {} };
  if (owner.drawing.type === 'shape') {
    const { paragraph = props, character = {} } = paragraphOf(owner.drawing, props, sheet);
    return { paragraph, character };
  }
  const { drawing, cell } = owner, tableStyle = (id: string) => presentation.tableStyles[id];
  const defaults = drawing.type === 'table' && cell ? cellText(drawing.table, cell.row, cell.column, { tableStyle }) : {};
  const styles = stylesOf(drawing, sheet, defaults), level = props.level ?? 0;
  return { paragraph: cascadeParagraph(styles, level, props), character: cascadeCharacter(styles, level) };
}

// For the commands of core/text/edit. A selection from one cell to another covers the cells between them.
export const TEXT: TextContext<Presentation> = {
  ranges(document, selection) {
    const cells = cellsBetween(document, selection);
    return cells ? wholeTexts(document, cells) : [rangeOf(document, selection)];
  },
  paragraph: (document, path, { props }) => levelAt(document, path, props).paragraph,
  character: (document, path, { props }, own) => ({ ...levelAt(document, path, props).character, ...own }),
};

// The same for all of the text in what is selected otherwise: shapes, or cells.
export const textOfAll = (texts: readonly Path[]): TextContext<Presentation> => ({ ...TEXT, ranges: (document) => wholeTexts(document, texts) });

const wholeTexts = (document: unknown, paths: readonly Path[]): TextRange[] => paths.flatMap((path) => {
  const text = get(document, path);
  return isRichText(text) ? { path, from: 0, to: textLength(text) } : [];
});

function cellsBetween(document: unknown, { anchor, focus }: TextSelection): Path[] | undefined {
  if (samePath(anchor.path, focus.path)) return undefined;
  const [a, b] = [ownerOf(document, anchor.path), ownerOf(document, focus.path)];
  return a?.cell && b?.cell && samePath(a.path, b.path) ? textsOfCells(document, { anchor: { path: anchor.path.slice(0, -1) }, focus: { path: focus.path.slice(0, -1) } }) : undefined;
}

// The texts of selected cells, and of selected drawings with all that are in groups and tables there.
export function textsOfCells(document: unknown, selection: CellSelection): Path[] {
  const block = blockOf(document, selection), frame = selection.anchor.path.slice(0, -5);
  if (!block) return [];
  const paths: Path[] = [];
  for (let row = block.top; row <= block.bottom; row++) for (let column = block.left; column <= block.right; column++) {
    const path = cellPath(frame, row, column);
    if (!get(document, [...path, 'merged'])) paths.push([...path, 'text']);
  }
  return paths;
}

export const textsOfDrawings = (document: unknown, { drawings }: { readonly drawings: readonly Place[] }): Path[] =>
  drawings.flatMap(({ path }) => { const drawing = drawingAt(document, path); return drawing ? Array.from(textsOf(drawing, path), (text) => text.path) : []; });

export interface SlideText {
  readonly path: Path;
  readonly text: RichText;
  readonly drawing: Shape | TableFrame;
}

// Every text of a drawing, in reading order.
export function* textsOf(drawing: Drawing, path: Path): Generator<SlideText> {
  if (drawing.type === 'shape' && drawing.text) yield { path: [...path, 'text'], text: drawing.text, drawing };
  if (drawing.type === 'group') for (const [i, child] of drawing.children.entries()) yield* textsOf(child, [...path, 'children', i]);
  if (drawing.type !== 'table') return;
  for (const [row, { cells }] of drawing.table.rows.entries()) {
    for (const [column, { text, merged }] of cells.entries()) if (!merged) yield { path: [...cellPath(path, row, column), 'text'], text, drawing };
  }
}
