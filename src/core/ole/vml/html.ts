// The text that Excel and PowerPoint put into VML shapes: a little HTML, of divs and fonts.
import { entryOf } from '../../entries.ts';
import { isElement, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { paragraph, richText, run, type RichText } from '../../text/text.ts';
import { readColor as readArtColor } from '../art/color.ts';
import { readColor, readStyle } from './values.ts';

const FORMATS: Readonly<Record<string, CharacterProps>> = {
  b: { bold: true }, strong: { bold: true }, i: { italic: true }, em: { italic: true }, u: { underline: 'single' }, s: { strike: 'single' }, strike: { strike: 'single' },
  sup: { script: 'super' }, sub: { script: 'sub' },
};
const BLOCKS: ReadonlySet<string> = new Set(['div', 'p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HTML_SIZES = [7.5, 10, 12, 13.5, 18, 24, 36]; // of <font size="1"> to "7"; larger numbers are twentieths of a point

const htmlName = (element: XmlElement): string => element.name.slice(element.name.indexOf(':') + 1).toLowerCase();

export function readHtml(box: XmlElement): RichText | undefined {
  const paragraphs: { runs: ReturnType<typeof run>[]; props: ParagraphProps }[] = [];
  let open = false;
  const current = (props: ParagraphProps) => {
    if (!open) paragraphs.push({ runs: [], props });
    open = true;
    return paragraphs.at(-1)!;
  };
  const read = (nodes: readonly XmlNode[], character: CharacterProps, props: ParagraphProps): void => {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const text = node.replace(/\s+/g, ' ');
        if (text !== ' ' || open) current(props).runs.push(run(text, character));
      } else if (isElement(node)) {
        const name = htmlName(node);
        if (name === 'br') current(props).runs.push(run('\v', character));
        else if (BLOCKS.has(name)) {
          open = false;
          const own = { ...props, ...alignOf(node) };
          current(own);
          read(node.children, { ...character, ...entryOf(FORMATS, name) }, own);
          open = false;
        } else read(node.children, { ...character, ...entryOf(FORMATS, name), ...(name === 'font' && readFont(node)) }, props);
      }
    }
  };
  read(box.children, {}, {});
  if (!paragraphs.some(({ runs }) => runs.length)) return undefined;
  return richText(paragraphs.map(({ runs, props }) => paragraph(runs, props)));
}

function readFont({ attributes }: XmlElement): CharacterProps {
  const { face, size, color } = attributes, number = Number(size), rgb = readColor(color), known = rgb === undefined ? undefined : readArtColor(rgb, () => undefined);
  const points = !(number > 0) ? undefined : number <= 7 ? HTML_SIZES[Math.round(number) - 1] : number / 20;
  return { ...(face && { font: { latin: face } }), ...(points !== undefined && { size: points }), ...(known && { color: known }) };
}

const ALIGN = { left: 'left', center: 'center', right: 'right', justify: 'justify' } as const;
function alignOf({ attributes }: XmlElement): ParagraphProps {
  const align = ALIGN[(readStyle(attributes['style']).get('text-align') ?? attributes['align']) as keyof typeof ALIGN];
  return align ? { align } : {};
}
