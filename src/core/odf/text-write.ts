// Rich text in shapes and cells of slides and sheets → <text:p> and <text:list>. Paragraphs and runs say all that they take
// from list styles and that the style of the shape in the file does not say for them.
import type { ListStyle, TextField, TextLevel, TextMath } from '../drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../drawing/paint/paragraphs.ts';
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import { toLinear } from '../math/linear/write.ts';
import { equationIn } from '../math/omml.ts';
import { isElement, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import type { Bullet, CharacterProps, ParagraphProps } from '../text/properties.ts';
import { isParagraph, type Inline, type Paragraph, type RichText } from '../text/text.ts';
import { roomOf, writeBullets, type LevelLook } from './bullets.ts';
import { writeCharacter } from './character.ts';
import type { OdfTarget } from './context.ts';
import { writeDataStyle } from './data-styles.ts';
import { codeOfField, isTimeField } from './date-fields.ts';
import { closed, lastCharacter, writeText } from './inline.ts';
import { NumbersWritten } from './numbering.ts';
import type { OdfOutput } from './output.ts';
import { withHyphens, writeParagraph } from './paragraph.ts';
import { beyond, PLAIN, PLAIN_SHAPE_PARAGRAPH, takenBack } from './plain.ts';
import { round } from './values.ts';

export interface ParagraphLook {
  readonly styles: readonly (ListStyle | undefined)[]; // all that the text takes its formatting from, the weakest first
  readonly given?: ((level: number) => TextLevel) | undefined; // what of it the styles in the file say already; of lists in outlines, the indents beside their room
  readonly finish?: ((props: CharacterProps) => CharacterProps) | undefined; // makes the formatting of runs what the styles have
  readonly ids?: ((paragraph: number) => string | undefined) | undefined; // by which animations refer to paragraphs
}

interface Item { readonly block: Paragraph; readonly index: number; readonly level: number; readonly props: ParagraphProps; readonly inherited: CharacterProps; readonly bullet: Bullet | undefined }

export function writeShapeText(text: RichText, target: OdfTarget, look: ParagraphLook = { styles: [] }): XmlElement[] {
  const out: XmlElement[] = [], blocks = text.blocks.filter(isParagraph), { styles } = look;
  const numbers = new NumbersWritten();
  let items: Item[] = [], bullets: (Bullet | undefined)[] = [];
  const flush = (): void => {
    if (items.length) out.push(writeList(items, target, look));
    items = [];
    bullets = [];
  };
  const all = blocks.map((block, index): Item => {
    const level = block.props.level ?? 0, props = cascadeParagraph(styles, level, block.props), { bullet } = props;
    return { block, index, level, props, inherited: cascadeCharacter(styles, level), bullet: bullet?.type && bullet.type !== 'none' ? bullet : undefined };
  });
  // Whether the next number on the first level is of a list that began before.
  const goOn = all.map(() => false);
  for (let i = all.length - 2; i >= 0; i--) {
    const { bullet, level } = all[i + 1]!;
    goOn[i] = bullet && !level ? bullet.type === 'number' && (bullet.start ?? 1) > 1 : goOn[i + 1]!;
  }
  all.forEach((item, index) => {
    const { bullet: shown, level, props } = item, known = bullets[level], outside = !shown && !level && !(items.length && goOn[index]);
    // Another kind of bullet at the same level is another list, and so is one with other numbers.
    const goesOn = numbers.next(level, outside ? undefined : shown ?? { type: 'none' });
    if (outside || (known && shown && ((shown.type === 'number' && !goesOn) || !equal({ ...known, start: undefined }, { ...shown, start: undefined })))) flush();
    if (outside) out.push(writeShapeParagraph(item, props, target, look));
    else {
      if (shown) bullets[level] = shown;
      items.push(item);
    }
  });
  flush();
  return out;
}

// ---- lists ----

// The first item with a bullet at a level says how much room that has, which is the level's; the others go on from there.
function writeList(items: readonly Item[], target: OdfTarget, look: ParagraphLook): XmlElement {
  const levels: LevelLook[] = Array.from({ length: Math.max(...items.map(({ level }) => level)) + 1 }, (_, level) => {
    const first = items.find((item) => item.level === level && item.bullet);
    return { bullet: first?.bullet, ...roomOf(first?.props), textSize: first?.block.content[0]?.props.size ?? first?.inherited.size };
  });
  const elements = items.map((item) => {
    const { space, width } = levels[item.level]!, { indentStart = 0, indentFirst = 0 } = item.props;
    return { level: item.level, bullet: item.bullet !== undefined, element: writeShapeParagraph(item, { ...item.props, indentStart: round(indentStart - space - width), indentFirst: round(indentFirst + (item.bullet ? width : 0)) }, target, look) };
  });
  return nest(elements, writeBullets(levels, target));
}

// Items at their levels as lists in lists. What has no bullet belongs to the item before it, whose number it does not have, or
// is the list's header.
function nest(items: readonly { readonly level: number; readonly bullet: boolean; readonly element: XmlElement }[], style: string): XmlElement {
  const build = (from: number, to: number, level: number): XmlElement => {
    const children: { readonly header: boolean; readonly content: XmlElement[] }[] = [];
    for (let i = from; i < to; i++) {
      const { level: own, bullet, element } = items[i]!, last = children.at(-1), start = i;
      if (own > level) {
        while (i + 1 < to && items[i + 1]!.level > level) i++;
        children.push({ header: false, content: [build(start, i + 1, level + 1)] });
      } else if (!bullet && last) last.content.push(element);
      else children.push({ header: !bullet, content: [element] });
    }
    return xml('text:list', level === 0 ? { 'text:style-name': style } : null, children.map(({ header, content }) => xml(header ? 'text:list-header' : 'text:list-item', null, content)));
  };
  return build(0, items.length, 0);
}

// ---- paragraphs ----

const isSaid = (props: object, below: object): boolean => Object.keys(below).some((key) => entryOf(below as Record<string, unknown>, key) !== undefined && entryOf(props as Record<string, unknown>, key) === undefined);

// What has to be said over what is said already. What is said there and not wanted is taken back.
function over<T extends object>(props: T, below: T, defaults: T): T {
  const more = isSaid(props, below) ? Object.fromEntries(Object.entries(takenBack(below, defaults)).filter(([key]) => entryOf(props as Record<string, unknown>, key) === undefined)) : {};
  return { ...more, ...beyond(props, below) };
}

// What of the end's look can be the paragraph's: what a run cannot take back is that only if all have it.
function common(end: CharacterProps, runs: readonly CharacterProps[]): CharacterProps {
  const says = (props: CharacterProps, key: string): boolean => entryOf(props as Record<string, unknown>, key) !== undefined;
  return Object.fromEntries(Object.entries(end).filter(([key]) => says(PLAIN, key) || runs.every((run) => says(run, key))));
}

// The paragraph's style has the look of its end, and runs say what differs from that.
function writeShapeParagraph({ block, index, level, inherited }: Item, props: ParagraphProps, target: OdfTarget, { given, ids, finish = (all) => all }: ParagraphLook): XmlElement {
  const { out, book } = target, writer = { font: (family: string): string => out.font(family), rgb: out.rgb.bind(out), map: out.colors.map }, known = given?.(level) ?? {}, said = known.character ?? {}, { lineHeight: ____, ...below } = known.paragraph ?? {};
  const whole = (own: CharacterProps | undefined): CharacterProps => finish({ ...inherited, ...own, ...(own?.font && { font: { ...inherited.font, ...own.font } }) });
  const style = (all: CharacterProps, below: CharacterProps): XmlElement | undefined => writeCharacter(over(all, below, PLAIN), { ...writer, ...(all.size && { size: all.size }) });
  const end = common(whole(block.mark ?? block.content.at(-1)?.props), block.content.map((run) => whole(asLink(run.props)))), { bullet: _, level: __, lineHeight: ___, ...lines } = props;
  const own = over({ ...lines, ...lineSpaces(props, inherited, block) }, below, PLAIN_SHAPE_PARAGRAPH);
  const name = book.style('paragraph', [writeParagraph(own, writer), withHyphens(style(end, said), own)]), id = ids?.(index);
  return xml('text:p', { 'xml:id': id, 'text:id': id, 'text:style-name': name }, closed(writeInlines(block.content, (own) => book.style('text', [style(whole(asLink(own)), { ...said, ...end, ...(own.link && { color: undefined }) })]), target)));
}

// Space counted in lines is so much of the size of the text.
function lineSpaces({ spaceBefore, spaceAfter }: ParagraphProps, inherited: CharacterProps, block: Paragraph): Pick<ParagraphProps, 'spaceBefore' | 'spaceAfter'> {
  const line = (block.content[0]?.props.size ?? inherited.size ?? 18) * 1.2;
  const points = (space: ParagraphProps['spaceBefore']): number | undefined => (typeof space === 'object' ? round(space.lines * line, 2) : typeof space === 'number' ? space : undefined);
  const [before, after] = [points(spaceBefore), points(spaceAfter)];
  return { ...(before !== undefined && { spaceBefore: before }), ...(after !== undefined && { spaceAfter: after }) };
}

// ---- runs ----

// Links have the theme's color for them and a line, if they do not say something else.
const asLink = ({ link, ...props }: CharacterProps): CharacterProps => (link ? { ...props, ...(link.color !== 'text' && { color: { theme: 'hlink' } }), underline: props.underline ?? 'single' } : props);

function writeInlines(content: readonly Inline[], style: (props: CharacterProps) => string | undefined, target: OdfTarget): XmlNode[] {
  const nodes: XmlNode[] = [];
  for (const { text: letters, embed, props } of content) {
    const text = embed?.type === 'math' ? equationAsText(embed as TextMath, target.out) : letters;
    const inner = text === undefined ? (embed?.type === 'field' ? writeField(embed as TextField, target) : []) : writeText(text, lastCharacter(nodes));
    if (!inner.length) continue;
    const name = style(props), { link } = props;
    const href = link?.url ?? (link?.anchor === undefined ? undefined : `#${target.anchorOf?.(link.anchor) ?? link.anchor}`);
    // LibreOffice does not see text that is in a span in a link.
    const all = href === undefined ? inner : [xml('text:a', { 'xlink:href': href, 'xlink:type': 'simple', 'office:name': link?.tooltip || undefined }, inner)];
    nodes.push(...(name ? [xml('text:span', { 'text:style-name': name }, all)] : all));
  }
  return nodes;
}

// Shapes have no place for a formula among their letters.
function equationAsText(embed: TextMath, out: OdfOutput): string {
  out.warn('Equations within the text of shapes are written as text');
  return toLinear(equationIn(embed));
}

function writeField(field: TextField, { book, field: write }: OdfTarget): readonly XmlNode[] {
  const { field: name, text } = field, own = write?.(field);
  if (own) return [own];
  if (name === 'slidenum') return [xml('text:page-number', null, text || '<number>')];
  if (!/^datetime(\d+|FigureOut)?$/.test(name)) return text ? [text] : [];
  const style = book.add('N', (own) => writeDataStyle(codeOfField(name), own)), time = isTimeField(name);
  return [xml(time ? 'text:time' : 'text:date', { 'text:fixed': 'false', 'style:data-style-name': style }, text)];
}
