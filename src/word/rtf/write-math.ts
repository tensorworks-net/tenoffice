// Writes formulas: the elements of OMML as groups, the values of properties as text.
import { elements, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { MathEmbed } from '../model.ts';
import type { WriteContext } from './context.ts';
import { ARGUMENTS, BY_NUMBER, MATH_SETTINGS, SCRIPTS, STYLES } from './math.ts';
import { writeLook } from './math-look.ts';
import { escapeRtf, type Output } from './output.ts';

const localName = (element: XmlElement): string => element.name.replace(/^.*:/, ''), valueOf = (element: XmlElement): string | undefined => element.attributes['m:val'];
const NUMBERS: ReadonlySet<string> = new Set(['rSp', 'rSpRule', 'cGp', 'cGpRule', 'cSp', 'argSz', 'brk']);

export function writeMath({ omml, display }: MathEmbed, out: Output, context: WriteContext): void {
  let root: XmlElement;
  try {
    root = parseXml(omml);
  } catch {
    return;                                // not ours to mend
  }
  // Word takes a formula on a line of its own for one in the text if it finds the word for this and not the number.
  out.add(display ? `{\\mmath{\\*\\moMathPara{\\moMathParaPr\\mjc${BY_NUMBER.indexOf(display)}}` : '{\\mmath');
  out.add('{\\*\\moMath');
  for (const child of elements(root)) writeElement(child, out, context);
  out.add(display ? '}}}' : '}}');
}

function writeElement(element: XmlElement, out: Output, context: WriteContext): void {
  const name = localName(element), value = valueOf(element), children = [...elements(element)];
  if (name === 'r') writeRun(element, out, context);
  else if (name === 'ctrlPr' || !element.name.startsWith('m:')) return;
  else if (NUMBERS.has(name)) out.add(`\\m${name}${value ?? 1}`);
  else if (!children.length && !ARGUMENTS.has(name) && (value !== undefined || !name.endsWith('Pr'))) out.add(`{\\m${name} ${escapeRtf(value ?? '1')}}`);
  else {
    out.add(`{\\m${name}`);
    for (const child of children) writeElement(child, out, context);
    out.add('}');
  }
}

function writeRun(run: XmlElement, out: Output, context: WriteContext): void {
  let words = '';
  for (const child of elements(run)) {
    if (localName(child) !== 'rPr' || !child.name.startsWith('m:')) continue;
    for (const property of elements(child)) {
      const value = valueOf(property);
      switch (localName(property)) {
        case 'scr': words += `\\mscr${Math.max(0, SCRIPTS.indexOf(value ?? ''))}`; break;
        case 'sty': words += `\\msty${Math.max(0, STYLES.indexOf(value ?? 'i'))}`; break;
        case 'nor': words += '\\mnor'; break;
        case 'lit': words += '\\mlit'; break;
        case 'aln': words += '\\maln'; break;
        case 'brk': words += `\\mbrk${property.attributes['m:alnAt'] ?? 0}`;
      }
    }
  }
  let text = '';
  for (const child of elements(run)) text += localName(child) === 't' ? escapeRtf(textContent(child)) : localName(child) === 'br' ? '\\line ' : localName(child) === 'tab' ? '\\tab ' : '';
  out.add(`{\\mr${words}${writeLook(run, context)} ${text}}`);
}

export function writeMathSettings(math: string, context: WriteContext): string {
  let words = '';
  for (const element of elements(parseXml(math))) {
    const name = localName(element), [word, setting] = Object.entries(MATH_SETTINGS).find(([, [found]]) => found === name) ?? [];
    const value = setting?.[2](valueOf(element) ?? '1', (font) => context.font(font));
    if (value !== undefined) words += `\\${word}${value}`;
  }
  return words && `{\\*\\mmathPr${words}}`;
}
