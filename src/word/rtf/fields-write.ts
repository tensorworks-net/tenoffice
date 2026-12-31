// The codes of fields that stand for something else in our model: links, phonetic guides, forms.
import { namespaces } from '../../core/package/namespaces.ts';
import { elements, parseXml } from '../../core/package/xml.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { Embed } from '../../core/text/text.ts';
import { RUBY_ALIGN } from '../fields/ruby.ts';
import type { FormField, InlineDrawing, Ruby } from '../model.ts';
import { FORM_EXTRA, FORM_INPUTS, FORM_TYPES } from './fields.ts';
import { escapeRtf } from './output.ts';

const quoted = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`;

// The link of a picture in the line is that of its text.
export const linkOn = (embed: Embed | undefined): Hyperlink | undefined => (embed?.type === 'drawing' && !(embed as InlineDrawing).anchor ? (embed as InlineDrawing).drawing.link : undefined);

export const linkCode = ({ url, anchor, tooltip, target }: Hyperlink): string =>
  `HYPERLINK${url === undefined ? '' : ` ${quoted(url)}`}${anchor ? ` \\l ${quoted(anchor)}` : ''}${tooltip ? ` \\o ${quoted(tooltip)}` : ''}${target ? ` \\t ${quoted(target)}` : ''}`;

// EQ \* jc2 \* hps10 \o\ad(\s\up 9(ruby),base): what stands before, between and after the two texts.
export function rubyCode({ align = 'center', raise = 9, size = 5 }: Ruby): { readonly before: string; readonly between: string; readonly after: string } {
  const side = align === 'left' ? '\\al' : align === 'right' ? '\\ar' : align.startsWith('distribute') ? '\\ad' : '\\ac';
  return { before: `EQ \\* jc${Math.max(0, RUBY_ALIGN.indexOf(align))} \\* hps${Math.round(size * 2)} \\o${side}(\\s\\up ${Math.round(raise)}(`, between: '),', after: ')' };
}

// The parts of a code that has fields in it: \x13 code \x14 result \x15.
const MARKS = { '\x13': 'start', '\x14': 'result', '\x15': 'end' } as const;
export type CodePart = { readonly type: 'text'; readonly text: string } | { readonly type: 'start' | 'result' | 'end' };
export function splitInstruction(instruction: string): readonly CodePart[] {
  let depth = 0;
  const parts = instruction.split(/([\x13-\x15])/).flatMap((part): CodePart[] => {
    const type = MARKS[part as keyof typeof MARKS];
    if (!type) return part ? [{ type: 'text', text: part }] : [];
    if (type === 'start') depth++;
    else if (!depth) return [];
    else if (type === 'end') depth--;
    return [{ type }];
  });
  return [...parts, ...Array.from({ length: depth }, (): CodePart => ({ type: 'end' }))];
}

const UNKNOWN = 25;
export function writeFormField({ type, name, enabled = true, checked, default: start, entries = [], selected, input, maxLength, format, size, extra }: FormField): string {
  const result = type === 'checkbox' ? (checked === undefined ? UNKNOWN : Number(checked)) : type === 'dropdown' ? selected ?? UNKNOWN : undefined;
  const first = type === 'checkbox' ? Number(start === true) : type === 'dropdown' ? Number(start ?? 0) : undefined;
  const text = (word: string, value: string | undefined): string => (value ? `{\\*\\${word} ${escapeRtf(value)}}` : '');
  const more = extra ? [...elements(parseXml(`<w:x xmlns:w="${namespaces.w}">${extra}</w:x>`))] : [];
  const recalculates = more.some((element) => element.name === 'w:calcOnExit' && !/^(0|false|off)$/.test(element.attributes['w:val'] ?? '1'));
  const has = (element: string): boolean => more.some(({ name }) => name === `w:${element}`);
  return `{\\*\\formfield{\\fftype${FORM_TYPES.indexOf(type)}${result === undefined ? '' : `\\ffres${result}`}${enabled ? '' : '\\ffprot1'}${input ? `\\fftypetxt${FORM_INPUTS.indexOf(input)}` : ''}`
    + `${recalculates ? '\\ffrecalc1' : ''}${maxLength ? `\\ffmaxlen${maxLength}` : ''}${size ? `\\ffsize1\\ffhps${Math.round(size * 2)}` : ''}${first === undefined ? '' : `\\ffdefres${first}`}${entries.length ? '\\ffhaslistbox1' : ''}${has('helpText') ? '\\ffownhelp1' : ''}${has('statusText') ? '\\ffownstat1' : ''}`
    + `${text('ffname', name)}${type === 'text' ? text('ffdeftext', start === undefined ? undefined : String(start)) : ''}${text('ffformat', format)}`
    + `${Object.entries(FORM_EXTRA).map(([word, element]) => text(word, more.find((found) => found.name === `w:${element}`)?.attributes['w:val'])).join('')}${entries.map((entry) => `{\\*\\ffl ${escapeRtf(entry)}}`).join('')}}}`;
}
