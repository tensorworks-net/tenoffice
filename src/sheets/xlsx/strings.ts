// Text in cells: plain, or rich, where runs have a font of their own (CT_Rst). A line break ends a paragraph; its own
// formatting is the paragraph mark's, so that the runs come out as they were.
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, paragraph, plainText, run, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import { equal } from '../../core/equal.ts';
import type { CellFont, CellValue } from '../model.ts';
import { escape, unescape } from './fields.ts';
import { keptChildren, readFont, writeFont } from './font.ts';

export function readText(item: XmlElement | undefined): string | RichText {
  const runs = [...elements(item, 'x:r')];
  if (!runs.length) return unescape(textContent(child(item, 'x:t')));
  const before = textContent(child(item, 'x:t')); // not allowed, but there are files with both
  return richOf([...(before ? [run(unescape(before))] : []), ...runs.map((element) => run(unescape(textContent(child(element, 'x:t'))), readRunProps(child(element, 'x:rPr'))))]);
}

// Runs of text with line breaks in them, as paragraphs. Neighbors that look the same are one.
export function richOf(runs: readonly Inline[]): RichText {
  const blocks: Block[] = [];
  let content: Inline[] = [];
  const end = (mark?: CharacterProps): void => {
    // The break looks like the text before it, unless there is a mark that says otherwise
    blocks.push({ ...paragraph(content), ...(mark && !equal(mark, content.at(-1)?.props ?? {}) && { mark }) });
    content = [];
  };
  for (const { text = '', props } of runs) {
    text.split('\n').forEach((line, i) => {
      if (i) end(props);
      const last = content.at(-1);
      if (line && last && equal(last.props, props)) content[content.length - 1] = { text: last.text + line, props };
      else if (line) content.push({ text: line, props });
    });
  }
  end();
  return { blocks };
}

// How a sound is written over East Asian text, which has no place in the model but the cell's `extra`.
export const readPhonetics = (item: XmlElement | undefined): string =>
  [...elements(item)].filter(({ name }) => name === 'x:rPh' || name === 'x:phoneticPr').map(serialize).join('');

export function writeText(value: string | RichText, name: string, phonetics?: string): XmlElement {
  const more = phonetics ? [{ raw: phonetics }] : [];
  if (typeof value === 'string') return xml(name, null, writeCharacters(value), more);
  return xml(name, null, runsOf(value).map(({ text, props }) => xml('x:r', null, writeRunProps(props), writeCharacters(text))), more);
}

// The opposite of richOf.
export function runsOf(value: RichText): { readonly text: string; readonly props: CharacterProps }[] {
  const runs: { text: string; props: CharacterProps }[] = [];
  const add = (text: string, props: CharacterProps): void => {
    const last = runs.at(-1);
    if (last && (last.props === props || equal(last.props, props))) last.text += text;
    else runs.push({ text, props });
  };
  value.blocks.forEach((block, i) => {
    if (!isParagraph(block)) return;
    for (const { text, props } of block.content) if (text) add(text.replaceAll('\v', '\n'), props);
    if (i < value.blocks.length - 1) add('\n', block.mark ?? block.content.at(-1)?.props ?? {});
  });
  return runs;
}

const writeCharacters = (text: string): XmlElement => xml('x:t', /^\s|\s$|[\n\t]|  /.test(text) ? { 'xml:space': 'preserve' } : null, escape(text));

export const plainValue = (value: CellValue): Exclude<CellValue, RichText> =>
  (typeof value === 'object' && 'blocks' in value ? plainText(value) : value);

// ---- fonts of runs ----

// A run has the same properties as a cell's font. What characters elsewhere have no word for is in `extra`.
function readRunProps(element: XmlElement | undefined): CharacterProps {
  if (!element) return {};
  const { scheme, family, charset, accounting, outline, ...font } = readFont(element, 'x:rFont');
  const extra = keptChildren(element, [scheme && 'x:scheme', family !== undefined && 'x:family', charset !== undefined && 'x:charset', accounting && 'x:u']);
  return { ...font, ...(outline && { outline: true as const }), ...(extra && { extra }) };
}

function writeRunProps(props: CharacterProps): XmlElement | undefined {
  const { font, size, bold, italic, underline, strike, color, script, shadow, outline, extra } = props;
  const own: CellFont = { ...(font && { font }), ...(size !== undefined && { size }), ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }),
    ...(underline && { underline }), ...(strike && { strike }), ...(color && { color }), ...(script && { script }), ...(shadow !== undefined && { shadow }), ...(outline && { outline: true }) };
  const element = writeFont(own, 'x:rPr', 'x:rFont', extra);
  return element.children.length ? element : undefined;
}
