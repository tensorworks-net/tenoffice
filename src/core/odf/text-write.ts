// Rich text in shapes and cells of slides and sheets → <text:p> and <text:list>. Paragraphs and runs say all that they take
// from list styles and that the style of the shape in the file does not say for them.
import type { ListStyle, TextField, TextLevel, TextMath } from '../drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../drawing/paint/paragraphs.ts';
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
import { lastCharacter, writeText } from './inline.ts';
import type { OdfOutput } from './output.ts';
import { writeParagraph } from './paragraph.ts';
import { beyond, PLAIN, PLAIN_PARAGRAPH, takenBack } from './plain.ts';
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
  let items: Item[] = [], bullets: (Bullet | undefined)[] = [];
  const flush = (): void => {
    if (items.length) out.push(writeList(items, target, look));
    items = [];
    bullets = [];
  };
  blocks.forEach((block, index) => {
    const level = block.props.level ?? 0, props = cascadeParagraph(styles, level, block.props), { bullet } = props, shown = bullet?.type && bullet.type !== 'none' ? bullet : undefined;
    const item: Item = { block, index, level, props, inherited: cascadeCharacter(styles, level), bullet: shown }, known = bullets[level];
    // Another kind of bullet at the same level is another list.
    if ((!shown && !level) || (known && shown && !equal(known, shown))) flush();
    if (!shown && !level) out.push(writeShapeParagraph(item, props, target, look));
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
    return { bullet: first?.bullet, ...roomOf(first?.props) };
  });
  const elements = items.map((item) => {
    const { space, width } = levels[item.level]!, { indentStart = 0, indentFirst = 0 } = item.props;
    return { level: item.level, bullet: item.bullet !== undefined, element: writeShapeParagraph(item, { ...item.props, indentStart: round(indentStart - space - width), indentFirst: round(indentFirst + width) }, target, look) };
  });
  return nest(elements, writeBullets(levels, target));
}

// Items at their levels as lists in lists. What has no bullet is a list's header.
function nest(items: readonly { readonly level: number; readonly bullet: boolean; readonly element: XmlElement }[], style: string): XmlElement {
  const build = (from: number, to: number, level: number): XmlElement => {
    const children: XmlElement[] = [];
    let i = from;
    while (i < to) {
      const { level: own, bullet, element } = items[i]!;
      if (own > level) {
        let end = i;
        while (end < to && items[end]!.level > level) end++;
        children.push(xml('text:list-item', null, build(i, end, level + 1)));
        i = end;
      } else {
        children.push(xml(bullet ? 'text:list-item' : 'text:list-header', null, element));
        i++;
      }
    }
    return xml('text:list', level === 0 ? { 'text:style-name': style } : null, children);
  };
  // A header can only be the first in a list: further on it is an item whose number is not shown.
  return tidy(build(0, items.length, 0));
}
const tidy = (list: XmlElement): XmlElement => ({
  ...list, children: list.children.map((node, i) => (!isElement(node) ? node : { ...node, name: i && node.name === 'text:list-header' ? 'text:list-item' : node.name, children: node.children.map((inner) => (isElement(inner) && inner.name === 'text:list' ? tidy(inner) : inner)) })),
});

// ---- paragraphs ----

const isSaid = (props: object, below: object): boolean => Object.keys(below).some((key) => (below as Record<string, unknown>)[key] !== undefined && (props as Record<string, unknown>)[key] === undefined);

// What has to be said over what is said already. What is said there and not wanted is taken back.
function over<T extends object>(props: T, below: T, defaults: T): T {
  const more = isSaid(props, below) ? Object.fromEntries(Object.entries(takenBack(below, defaults)).filter(([key]) => (props as Record<string, unknown>)[key] === undefined)) : {};
  return { ...more, ...beyond(props, below) };
}

// The paragraph's style has the look of its end, and runs say what differs from that.
function writeShapeParagraph({ block, index, level, inherited }: Item, props: ParagraphProps, target: OdfTarget, { given, ids, finish = (all) => all }: ParagraphLook): XmlElement {
  const { out, book } = target, writer = { font: (family: string): string => out.font(family), rgb: out.rgb.bind(out), map: out.colors.map }, known = given?.(level) ?? {}, said = known.character ?? {};
  const whole = (own: CharacterProps | undefined): CharacterProps => finish({ ...inherited, ...own, ...(own?.font && { font: { ...inherited.font, ...own.font } }) });
  const style = (all: CharacterProps, below: CharacterProps): XmlElement | undefined => writeCharacter(over(all, below, PLAIN), { ...writer, ...(all.size && { size: all.size }) });
  const end = whole(block.mark ?? block.content.at(-1)?.props), { bullet: _, level: __, ...lines } = props;
  const name = book.style('paragraph', [writeParagraph(over({ ...lines, ...lineSpaces(props, inherited, block) }, known.paragraph ?? {}, PLAIN_PARAGRAPH), writer), style(end, said)]), id = ids?.(index);
  return xml('text:p', { 'xml:id': id, 'text:id': id, 'text:style-name': name }, writeInlines(block.content, (own) => book.style('text', [style(whole(own), { ...said, ...end })]), target));
}

// Space counted in lines is so much of the size of the text.
function lineSpaces({ spaceBefore, spaceAfter }: ParagraphProps, inherited: CharacterProps, block: Paragraph): Pick<ParagraphProps, 'spaceBefore' | 'spaceAfter'> {
  const line = (block.content[0]?.props.size ?? inherited.size ?? 18) * 1.2;
  const points = (space: ParagraphProps['spaceBefore']): number | undefined => (typeof space === 'object' ? round(space.lines * line, 2) : typeof space === 'number' ? space : undefined);
  const [before, after] = [points(spaceBefore), points(spaceAfter)];
  return { ...(before !== undefined && { spaceBefore: before }), ...(after !== undefined && { spaceAfter: after }) };
}

// ---- runs ----

function writeInlines(content: readonly Inline[], style: (props: CharacterProps) => string | undefined, target: OdfTarget): XmlNode[] {
  const nodes: XmlNode[] = [];
  for (const { text: letters, embed, props } of content) {
    const text = embed?.type === 'math' ? equationAsText(embed as TextMath, target.out) : letters;
    const inner = text === undefined ? (embed?.type === 'field' ? writeField(embed as TextField, target) : []) : writeText(text, lastCharacter(nodes));
    if (!inner.length) continue;
    const name = style(props), { link } = props, span = name ? xml('text:span', { 'text:style-name': name }, inner) : undefined;
    const href = link?.url ?? (link?.anchor === undefined ? undefined : `#${target.anchorOf?.(link.anchor) ?? link.anchor}`);
    if (href !== undefined) nodes.push(xml('text:a', { 'xlink:href': href, 'xlink:type': 'simple' }, span ?? inner));
    else if (span) nodes.push(span);
    else nodes.push(...inner);
  }
  return nodes;
}

// Shapes have no place for a formula among their letters.
function equationAsText(embed: TextMath, out: OdfOutput): string {
  out.warn('Equations within the text of shapes are written as text');
  return toLinear(equationIn(embed));
}

function writeField({ field: name, text }: TextField, { book }: OdfTarget): readonly XmlNode[] {
  if (name === 'slidenum') return [xml('text:page-number', null, text || '<number>')];
  if (!/^datetime(\d+|FigureOut)?$/.test(name)) return text ? [text] : [];
  const style = book.add('N', (own) => writeDataStyle(codeOfField(name), own)), time = isTimeField(name);
  return [xml(time ? 'text:time' : 'text:date', { 'text:fixed': 'false', 'style:data-style-name': style }, text)];
}
