// A shape's text: letters with marks in between that say which rows of the shape's sections count from there on.
//
//   <Text><cp IX="0"/><pp IX="0"/>Pump <cp IX="1"/>no. <fld IX="0">7</fld>⏎</Text>
//
// Every paragraph ends in a line feed, the last one mostly too. The rows themselves stay in their sections, where formulas
// find them; what a run or a paragraph says here is only their number, in `style`.
import { isElement, textContent, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, LINE_BREAK, run, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import type { VisioField, VisioShape } from '../model.ts';

const SOFT_BREAK = '\u2028';
const NONE: CharacterProps = Object.freeze({});

// The row of a mark. The first is what counts without any.
const styled = (index: string | undefined): { readonly style?: string } => (index === undefined || index === '0' ? NONE : { style: index });

// The row of tab stops is a paragraph's own, beside that of the rest. Rarely there is more than one.
export const tabsMark = (index: string): string => `<vis:tp IX="${index}"/>`;
export const tabsRow = ({ extra }: ParagraphProps): string => (extra && /^<vis:tp IX="(\d+)"\/>$/.exec(extra)?.[1]) || '0';

export function readText(element: XmlElement): RichText {
  const blocks: Block[] = [];
  let content: Inline[] = [], characters = NONE, row: string | undefined, tabs: string | undefined;
  const end = (): void => {
    const props: ParagraphProps = { ...styled(row), ...(tabs && tabs !== '0' && { extra: tabsMark(tabs) }) };
    blocks.push({ type: 'paragraph', props, content, ...(characters !== NONE && { mark: characters }) });
    content = [];
  };
  const add = (text: string): void => {
    for (const [index, line] of text.split('\n').entries()) {
      if (index) end();
      if (line) content.push(run(line.replaceAll(SOFT_BREAK, LINE_BREAK), characters));
    }
  };
  for (const node of element.children) {
    if (typeof node === 'string') { add(node); continue; }
    if (!isElement(node)) continue;
    const index = node.attributes['IX'];
    if (node.name === 'vis:cp') characters = index === undefined || index === '0' ? NONE : { style: index };
    else if (node.name === 'vis:pp') row = index;
    else if (node.name === 'vis:tp') tabs = index;
    else if (node.name === 'vis:fld') {
      const field: VisioField = { type: 'field', field: index ?? '0', text: textContent(node) };
      content.push(embedded(field, characters));
    } else add(textContent(node));
  }
  if (content.length || !blocks.length) end();
  return { blocks: blocks.map(joined) };
}

// Marks that change nothing divide a run in the file. They do not here.
function joined(block: Block): Block {
  if (!isParagraph(block)) return block;
  const content: Inline[] = [];
  for (const inline of block.content) {
    const last = content.at(-1);
    if (last?.text !== undefined && inline.text !== undefined && last.props.style === inline.props.style) content[content.length - 1] = run(last.text + inline.text, last.props);
    else content.push(inline);
  }
  return { ...block, content };
}

// Whether something in a text looks other than its rows say.
export const saysMore = ({ blocks }: RichText): boolean => blocks.some((block) => isParagraph(block)
  && (Object.keys(block.props).some((key) => key !== 'style' && key !== 'extra') || [block.mark ?? NONE, ...block.content.map(({ props }) => props)].some((props) => Object.keys(props).some((key) => key !== 'style'))));
export const says = (shapes: readonly VisioShape[]): boolean => shapes.some(({ text, shapes: inner }) => (text && saysMore(text)) || (inner && says(inner)));

// Properties beyond `style` have rows of their own by now: see rows.ts.
export function writeText(text: RichText): XmlElement {
  const nodes: XmlNode[] = [], now = { cp: '0', pp: '0', tp: '0' };
  const mark = (name: keyof typeof now, index: string): void => {
    if (now[name] === index) return;
    now[name] = index;
    nodes.push(xml(`vis:${name}`, { IX: index }));
  };
  for (const block of text.blocks) {
    if (!isParagraph(block)) continue;
    mark('pp', block.props.style ?? '0');
    mark('tp', tabsRow(block.props));
    for (const { text: letters, embed, props } of block.content) {
      mark('cp', props.style ?? '0');
      if (letters !== undefined) nodes.push(letters.replaceAll(LINE_BREAK, SOFT_BREAK));
      else if (embed?.type === 'field') nodes.push(xml('vis:fld', { IX: (embed as VisioField).field }, (embed as VisioField).text));
    }
    mark('cp', block.mark?.style ?? '0');
    nodes.push('\n');
  }
  return { name: 'vis:Text', attributes: {}, children: nodes };
}
