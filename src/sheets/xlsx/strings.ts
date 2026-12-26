// Text in cells: plain, or rich, where runs have a font of their own (CT_Rst). A line break ends a paragraph; its own
// formatting is the paragraph mark's, so that the runs come out as they were.
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { richOf } from '../../core/text/lines.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, plainText, run, type RichText } from '../../core/text/text.ts';
import { equal } from '../../core/equal.ts';
import type { CellFont, CellValue } from '../model.ts';
import { keepFonts, restoreFonts } from './codes.ts';
import { parseExtra } from './extra.ts';
import { escape, unescape } from './fields.ts';
import { keptChildren, readFont, writeFont } from './font.ts';

export { richOf };

export function readText(item: XmlElement | undefined): string | RichText {
  const runs = [...elements(item, 'x:r')];
  if (!runs.length) return unescape(textContent(child(item, 'x:t')));
  const before = textContent(child(item, 'x:t')); // not allowed, but there are files with both
  return richOf([
    ...(before ? [run(unescape(before))] : []),
    ...runs.map((element) => run(unescape(textContent(child(element, 'x:t'))), readRunProps(child(element, 'x:rPr')))),
  ]);
}

// How a sound is written over East Asian text, which has no place in the model but the cell's `extra`. `fontOf` gives the
// fonts of the file.
export const readPhonetics = (item: XmlElement | undefined, fontOf: (id: number) => CellFont | undefined): string =>
  (child(item, 'x:rPh') ?? child(item, 'x:phoneticPr'))
    ? [...elements(keepFonts(item!, fontOf))]
        .filter(({ name }) => name === 'x:rPh' || name === 'x:phoneticPr')
        .map(serialize)
        .join('')
    : '';
// The same as it is in files, where fonts have numbers.
export const withFontIds = (phonetics: string, idOf: (font: CellFont) => number): string =>
  phonetics.includes('<x:font>') ? [...elements(restoreFonts(parseExtra(phonetics)!, idOf))].map(serialize).join('') : phonetics;

export function writeText(value: string | RichText, name: string, phonetics?: string): XmlElement {
  const more = phonetics ? [{ raw: phonetics }] : [];
  if (typeof value === 'string') return xml(name, null, writeCharacters(value), more);
  return xml(
    name, null,
    runsOf(value).map(({ text, props }) => xml('x:r', null, writeRunProps(props), writeCharacters(text))),
    more,
  );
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

const writeCharacters = (text: string): XmlElement =>
  xml('x:t', /^\s|\s$|[\n\t]|  /.test(text) ? { 'xml:space': 'preserve' } : null, escape(text));

export const plainValue = (value: CellValue): Exclude<CellValue, RichText> =>
  (typeof value === 'object' && 'blocks' in value ? plainText(value) : value);

// ---- fonts of runs ----

// The font of a run says all: what it is not has to be said too, because the cell may be that.
export const PLAIN: CharacterProps = {
  bold: false, italic: false, underline: 'none', strike: 'none', script: 'normal',
  color: { auto: true },
};

// Runs that say some of it, as those of an editor or another format do, are otherwise as the cell. Files have no way to
// say so, and with what they leave out Excel does as it likes: such a run gets the rest from the cell's font.
export function completeText(value: RichText, font: CellFont = {}): RichText {
  const keys = Object.keys(PLAIN) as (keyof CharacterProps)[],
    isPartial = (props: CharacterProps): boolean => Object.keys(props).length > 0 && keys.some((key) => props[key] === undefined);
  if (!runsOf(value).some(({ props }) => isPartial(props))) return value;
  const { scheme, family: _family, charset: _charset, accounting: _accounting, outline, ...rest } = font;
  const cell: CharacterProps = { ...PLAIN, ...rest, ...(rest.font && scheme && { font: { ...rest.font, role: scheme } }), ...(outline && { outline: true as const }) };
  const complete = (props: CharacterProps): CharacterProps => (isPartial(props) ? { ...cell, ...props } : props);
  return {
    ...value,
    blocks: value.blocks.map((block) =>
      !isParagraph(block)
        ? block
        : {
            ...block,
            ...(block.mark && { mark: complete(block.mark) }),
            content: block.content.map((run) => ({ ...run, props: complete(run.props) })),
          },
    ),
  };
}

// A run has the same properties as a cell's font. What characters elsewhere have no word for is in `extra`.
function readRunProps(element: XmlElement | undefined): CharacterProps {
  if (!element) return {};
  const { scheme, family, charset, accounting, outline, font: names, ...font } = readFont(element, 'x:rFont');
  const extra = keptChildren(element, [
    family !== undefined && 'x:family',
    charset !== undefined && 'x:charset',
    accounting && 'x:u',
  ]);
  return { ...PLAIN, ...font, ...(names && { font: { ...names, ...(scheme && { role: scheme }) } }), ...(outline && { outline: true as const }), ...(extra && { extra }) };
}

function writeRunProps(props: CharacterProps): XmlElement | undefined {
  // What is plain goes without saying, once there is a font
  const isStated = props.font !== undefined || props.size !== undefined;
  const { font, size, bold, italic, underline, strike, color, script, shadow, outline, extra }: CharacterProps = isStated
    ? Object.fromEntries(Object.entries(props).filter(([name, value]) => !equal(value, PLAIN[name as keyof CharacterProps])))
    : props;
  const { role, ...names } = font ?? {};
  const own: CellFont = {
    ...(font && { font: names }), ...(role && { scheme: role }),
    ...(size !== undefined && { size }),
    ...(bold !== undefined && { bold }),
    ...(italic !== undefined && { italic }),
    ...(underline && { underline }),
    ...(strike && { strike }),
    ...(color && { color }),
    ...(script && { script }),
    ...(shadow !== undefined && { shadow }),
    ...(outline && { outline: true }),
  };
  const element = writeFont(own, 'x:rPr', 'x:rFont', extra);
  return element.children.length ? element : undefined;
}
