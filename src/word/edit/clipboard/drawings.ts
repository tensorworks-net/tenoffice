// Drawings on their way between a text and the other kinds of documents, by the form that all of this library know (core/edit/clipboard).
// What a shape says in Word goes by the styles and lists of the document, and elsewhere by what the shape itself says of its text: so
// all that its letters look like is spelled out on the way, in either direction.
import { chain, type Path } from '../../../core/document/op.ts';
import { Draft } from '../../../core/drawing/edit/draft.ts';
import { mapDrawings } from '../../../core/drawing/edit/ids.ts';
import { drawingAt, type DrawingSelection } from '../../../core/drawing/edit/places.ts';
import { boundsOf, toPage, type Point } from '../../../core/drawing/edit/transform.ts';
import { mergeCharacter } from '../../../core/drawing/list-style.ts';
import type { Drawing, Shape } from '../../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../../core/drawing/paint/paragraphs.ts';
import { bringDrawings, clipOf, withDrawings, type DrawingClip } from '../../../core/edit/clipboard.ts';
import { entryOf } from '../../../core/entries.ts';
import { union } from '../../../core/paint/bounds.ts';
import { rangeOf, selectOf, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import type { Clipboard } from '../../../core/text/edit/input/clipboard.ts';
import type { Bullet, CharacterProps, ParagraphProps } from '../../../core/text/properties.ts';
import { blockLength, blockStarts, isParagraph, type Inline, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { labelsOf, placeWith, resolveParagraph, resolveRun, type Label } from '../../resolve/index.ts';
import { insertDrawing } from '../drawings.ts';
import { setListLevel, toggleList, type ListKind } from '../lists.ts';
import { roomAt } from '../tables/insert.ts';

// ---- out of a text ----

// The drawings that are selected, beside what else goes onto the clipboard. `placeOf`: where the corner of one is, as it is seen.
export function shareDrawings(clipboard: Clipboard, document: WordDocument, selection: DrawingSelection, placeOf: (path: Path) => Point | undefined): Clipboard {
  const clip = drawingsClip(document, selection, placeOf);
  return clip ? withDrawings(clipboard, clip) : clipboard;
}

export function drawingsClip(document: WordDocument, { drawings }: DrawingSelection, placeOf: (path: Path) => Point | undefined): DrawingClip | undefined {
  const found = drawings.flatMap(({ path }) => {
    const whole = path.slice(0, path.lastIndexOf('drawing') + 1), drawing = drawingAt(document, path), [x, y] = placeOf(whole) ?? [0, 0];
    if (!drawing?.frame) return [];
    const frame = toPage(document, path, drawing.frame); // out of the groups it is in
    return { ...drawing, frame: { ...frame, x: x + frame.x, y: y + frame.y } };
  });
  return found.length ? clipOf(mapDrawings(found, (drawing) => (drawing.type === 'shape' ? spelledOut(document, drawing) : drawing)), document.media) : undefined;
}

const SCHEMES: Readonly<Record<string, string>> = { decimal: 'arabicPeriod', lowerLetter: 'alphaLcPeriod', upperLetter: 'alphaUcPeriod', lowerRoman: 'romanLcPeriod', upperRoman: 'romanUcPeriod' };

const bulletOf = ({ text, level, picture }: Label): Bullet | undefined => {
  if (level.format !== 'bullet') return { type: 'number', scheme: entryOf(SCHEMES, level.format) ?? 'arabicPeriod' };
  const font = level.character?.font?.latin;
  return picture !== undefined ? { type: 'picture', picture } : text ? { type: 'character', text, ...(font && { font }) } : undefined;
};

function spelledOut(document: WordDocument, { textFlow: _, ...shape }: Shape): Shape {
  if (!shape.text) return shape;
  const color = shape.style?.font?.color, place = color && placeWith(color), blocks: Paragraph[] = [];
  const add = (text: RichText): void => {
    const labels = labelsOf(document, text).paragraphs;
    for (const [i, block] of text.blocks.entries()) {
      if (block.type === 'table') for (const { cells } of (block as Table).rows) for (const { content } of cells) add(content);
      if (!isParagraph(block)) continue;
      const paragraph = resolveParagraph(document, block.props, place), { align, rtl, indentStart, indentEnd, indentFirst, spaceBefore, spaceAfter, lineSpacing } = paragraph.props, label = labels.get(i), bullet = label && bulletOf(label);
      const props: ParagraphProps = { align, rtl, indentStart, indentEnd, indentFirst, spaceBefore, spaceAfter, lineSpacing, bullet };
      const content = block.content.flatMap((inline): Inline[] => {
        const { deleted, movedFrom, hidden, ...look } = resolveRun(document, inline.props, paragraph).props;
        if (deleted || movedFrom || hidden || ('embed' in inline && inline.embed && inline.embed.type !== 'math')) return [];
        return [{ ...inline, props: lettersOf(look) }];
      });
      blocks.push({ type: 'paragraph', props: defined(props), content });
    }
  };
  add(shape.text);
  const size = blocks.flatMap(({ content }) => content)[0]?.props.size;
  return { ...shape, text: { blocks }, ...(size && { listStyle: { base: { character: { size } }, levels: [] } }) };
}

// What letters have in every program. Automatic is what they are without a color.
const lettersOf = ({ font, size, bold, italic, underline, underlineColor, strike, color, fill, outline, effects, highlight, caps, script, spacing, link, language, rtl }: CharacterProps): CharacterProps => defined({
  font: font && defined({ latin: font.latin, eastAsian: font.eastAsian, complex: font.complex }), size, bold, italic, underline, underlineColor, strike, color: color && 'auto' in color ? undefined : color, fill, outline, effects,
  highlight, caps, script, spacing, link, language, rtl,
});

const defined = <T extends object>(props: { readonly [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as T;

// ---- into a text ----

const USUAL = 18;                          // the size of letters of which nothing says it
const FLUID: ReadonlySet<string> = new Set(['picture', 'chart']); // these can be made smaller to fit

// One stands in the line, several lie over the text as they lay beside each other.
export function pasteDrawings(document: WordDocument, selection: TextSelection, clip: DrawingClip): TextEdit {
  const { path, from } = rangeOf(document, selection), room = roomAt(document, path, from), draft = new Draft<WordDocument>(document);
  const drawings = bringDrawings(draft, clip), box = drawings.map(({ frame }) => boundsOf(frame!)).reduce(union), isAlone = drawings.length === 1;
  const { ops, selection: after } = chain<WordDocument, TextSelection>(draft.document, selection, ...drawings.map((drawing) => (document: WordDocument, selection: TextSelection): TextEdit => {
    const { x, y, ...frame } = drawing.frame!, scale = isAlone && FLUID.has(drawing.type) ? Math.min(1, room / frame.width) : 1, listed: Listed = new Map();
    const [own] = mapDrawings([{ ...drawing, frame: { ...frame, x: 0, y: 0, width: frame.width * scale, height: frame.height * scale } }], (one) => (one.type === 'shape' ? inWord(one, listed) : one)) as [Drawing];
    const { path, from } = rangeOf(document, selection);
    const anchor = isAlone ? undefined : { x: { relativeTo: 'column', offset: x - box.x }, y: { relativeTo: 'paragraph', offset: y - box.y } } as const;
    return chain<WordDocument, TextSelection>(document, selection, (document, selection) => insertDrawing(document, selection, own, anchor), ...lists(own, [...path, from, 'drawing'], listed));
  }));
  return { ops: [...draft.ops, ...ops], selection: after };
}

// By the ids of shapes: which bullet each paragraph has, and how deep it is.
type Listed = Map<string, readonly { readonly kind: ListKind | undefined; readonly level: number }[]>;

// Makes lists of the document of the paragraphs that have bullets or numbers.
function lists(drawing: Drawing, path: Path, listed: Listed): ((document: WordDocument, selection: TextSelection) => TextEdit)[] {
  if (drawing.type === 'group') return drawing.children.flatMap((child, i) => lists(child, [...path, 'children', i], listed));
  const { text } = drawing.type === 'shape' ? drawing : {}, kinds = listed.get(drawing.id), starts = text && blockStarts(text), steps: ReturnType<typeof lists> = [];
  const does = (command: (document: WordDocument, selection: TextSelection) => TextEdit, first: number, end: number): void => {
    const range = { path: [...path, 'text'], from: starts![first]!, to: starts![end]! + blockLength(text!.blocks[end]!) - 1 };
    steps.push((document, selection) => ({ ops: command(document, selectOf(range)).ops, selection }));
  };
  for (let i = 0; kinds && i < kinds.length; i++) {
    const { kind } = kinds[i]!, first = i;
    if (!kind) continue;
    while (kinds[i + 1]?.kind === kind) i++;
    does((document, selection) => toggleList(document, selection, kind), first, i);
    for (let at = first; at <= i; at++) if (kinds[at]!.level) does((document, selection) => setListLevel(document, selection, kinds[at]!.level), at, at);
  }
  return steps;
}

function inWord({ listStyle, ...shape }: Shape, listed: Listed): Shape {
  if (!shape.text) return shape;
  const styles = [{ base: { character: { size: USUAL } }, levels: [] }, listStyle], kinds: { kind: ListKind | undefined; level: number }[] = [];
  const blocks = shape.text.blocks.filter(isParagraph).map(({ props: { level = 0, ...own }, content }): Paragraph => {
    const { bullet, ...props } = cascadeParagraph(styles, level, own), looks = cascadeCharacter(styles, level);
    kinds.push({ level, kind: !content.length || !bullet?.type || bullet.type === 'none' ? undefined : bullet.type === 'number' ? 'number' : 'bullet' });
    return { type: 'paragraph', props: { ...CLOSE, ...props }, content: content.map((inline) => ({ ...plainField(inline), props: mergeCharacter(looks, inline.props) })) };
  });
  listed.set(shape.id, kinds);
  return { ...shape, text: { blocks } };
}
const CLOSE: ParagraphProps = { spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 } }; // Word's own have space between them

// The number of a slide is only a number here.
const plainField = (inline: Inline): Inline => (inline.embed?.type === 'field' ? { text: String((inline.embed as { readonly text?: unknown }).text ?? ''), props: inline.props } : inline);
