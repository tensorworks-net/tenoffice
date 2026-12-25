// What an element looks like and how its text does: c:spPr, c:txPr and c:rich, which are DrawingML's.
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import { leftover, withExtra } from '../../drawing/ooxml/extra.ts';
import { readLook, writeLook } from '../../drawing/ooxml/look.ts';
import { readCharacterProps, readText, writeCharacterProps, writeText } from '../../drawing/ooxml/text.ts';
import { equal } from '../../equal.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../package/xml.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { isEmpty, isParagraph, paragraph, type RichText } from '../../text/text.ts';
import type { ChartLook, TextLook } from '../model.ts';
import type { Codec, Field } from './codec.ts';

const LOOKS = ['geometry', 'fill', 'line', 'effects', 'scene3d', 'blackWhite'] as const;

export const look = <T extends ChartLook>(name = 'c:spPr'): Field<T> => ({
  name,
  read(parent, into, context) {
    const element = child(parent, name);
    if (!element) return;
    Object.assign(into, readLook(element, context));
    const rest = leftover({ ...element, name: 'c:spPr' }, context);
    if (rest) into.extra = { ...into.extra, 'c:spPr': rest };
  },
  write(from, context) {
    const extra = from.extra?.['c:spPr'];
    if (extra === undefined && LOOKS.every((key) => from[key] === undefined)) return [];
    return [{ ...withExtra(writeLook(from, 'c:spPr', context), extra, context), name }];
  },
});

// An element of which only the look matters: c:majorGridlines, c:dropLines…
export const looked = (): Codec<ChartLook> => ({
  read(element, context) {
    const into: ChartLook = {};
    look().read(element, into, context);
    return into;
  },
  write: (value, name, context) => xml(name, null, look().write(value, context)[0]),
});

// ---- text ----

// In charts the look of text is in the default run properties of its paragraphs (which PowerPoint ignores in shapes).
// The first paragraph's are taken for all; where another has its own, its runs get them.
function split(element: XmlElement, context: ReadContext): TextLook & { readonly text: RichText } {
  const defaults: CharacterProps[] = [];
  const paragraphs = [...elements(element, 'a:p')].map((p): XmlElement => {
    defaults.push(readCharacterProps(child(p, 'a:pPr', 'a:defRPr'), context));
    return { ...p, children: p.children.map((node) => (isElement(node) && node.name === 'a:pPr' ? without(node, 'a:defRPr') : node)) };
  });
  const { text, body } = readText({ ...element, children: [...element.children.filter((node) => !isElement(node) || node.name !== 'a:p'), ...paragraphs] }, context);
  const [font = {}] = defaults;
  const blocks = text.blocks.map((block, i) => {
    const own = defaults[i];
    if (!own || !isParagraph(block) || equal(own, font)) return block;
    return { ...block, content: block.content.map((inline) => ({ ...inline, props: { ...own, ...inline.props } })) };
  });
  return { text: { blocks }, ...(!isEmpty(font) && { font }), ...(!isEmpty(body) && { body }) };
}

const without = (element: XmlElement, name: string): XmlElement =>
  ({ ...element, children: element.children.filter((node) => !isElement(node) || node.name !== name) });

function joined(text: RichText, { font, body }: TextLook, name: string, context: WriteContext): XmlElement {
  const written = writeText({ text, ...(body && { body }) }, name, context);
  const defaults = writeCharacterProps(font ?? {}, 'a:defRPr', context);
  const children = written.children.map((p) => {
    if (!isElement(p) || p.name !== 'a:p') return p;
    const props = child(p, 'a:pPr') ?? xml('a:pPr');
    const last = props.children.findIndex((node) => isElement(node) && node.name === 'a:extLst');
    const at = last < 0 ? props.children.length : last;
    return { ...p, children: [{ ...props, children: props.children.toSpliced(at, 0, defaults) }, ...p.children.filter((node) => !isElement(node) || node.name !== 'a:pPr')] };
  });
  return { ...written, children };
}

// How text looks, without the text: a body of one empty paragraph.
export const textLook = <T extends TextLook>(name = 'c:txPr'): Field<T> => ({
  name,
  read(parent, into, context) {
    const element = child(parent, name);
    if (!element) return;
    const { text: { blocks: [first] }, font, body } = split(element, context);
    if (font) into.font = font;
    if (body) into.body = body;
    if (!isParagraph(first)) return;
    if (!isEmpty(first.props)) into.paragraph = first.props;
    // The newer kinds of charts say it in the text itself, or in its end.
    const said = name === 'cx:txPr' ? first.content[0]?.props ?? first.mark : undefined;
    if (said && !isEmpty(said)) into.font = { ...font, ...said };
  },
  write: ({ font, paragraph: props, body }, context) =>
    (font || props || body ? [joined({ blocks: [paragraph('', props, name === 'cx:txPr' ? font : undefined)] }, { ...(font && { font }), ...(body && { body }) }, name, context)] : []),
});

// Text of its own, and what its paragraphs say about their runs by default.
export const readRich = (element: XmlElement, context: ReadContext): TextLook & { readonly text: RichText } => split(element, context);
export const writeRich = (text: RichText, look: TextLook, name: string, context: WriteContext): XmlElement => joined(text, look, name, context);
