// Formulas. RTF has the elements of OMML as words with an m before their names: {\mf{\mnum{\mr a}}{\mden{\mr b}}}. Properties
// have their value as text, or as a number behind the word.
import { entryOf } from '../../core/entries.ts';
import { serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { MathEmbed } from '../model.ts';
import type { RawCharacter } from './character.ts';
import { capture, type Destination } from './destination.ts';
import { lookOf } from './math-look.ts';
import type { Lookup, Reader } from './reader.ts';

const names = (list: string): ReadonlySet<string> => new Set(list.split(' '));
const CONTAINERS = names('acc bar box borderBox d eqArr f func groupChr limLow limUpp m nary phant rad sPre sSub sSubSup sSup deg den e fName lim num sub sup mr accPr barPr boxPr '
  + 'borderBoxPr dPr eqArrPr fPr funcPr groupChrPr limLowPr limUppPr mPr naryPr phantPr radPr sPrePr sSubPr sSubSupPr sSupPr argPr mcs mc mcPr');
// Those with text of their own, which is put into runs.
const ARGUMENTS = names('deg den e fName lim num sub sup');
const VALUES = names('chr pos type begChr endChr sepChr grow shp baseJc vertJc limLoc subHide supHide degHide alnScr hideTop hideBot hideLeft hideRight strikeH strikeV strikeBLTR strikeTLBR '
  + 'opEmu noBreak diff aln maxDist objDist plcHide count mcJc show transp zeroAsc zeroDesc zeroWid');
const NUMBERS = names('rSp rSpRule cGp cGpRule cSp argSz brk');
const SCRIPTS = ['roman', 'script', 'fraktur', 'double-struck', 'sans-serif', 'monospace'], STYLES = ['p', 'b', 'i', 'bi'];

type Node = XmlElement & { readonly children: XmlElement['children'][number][] };
const node = (name: string): Node => ({ name: `m:${name}`, attributes: {}, children: [] });

const DEEPEST = 200; // elements within each other, of which a fraction has two; what is deeper is only in damaged files

// The words of a group's own look, which only matter for the bytes of its text.
function element(reader: Reader, target: Node, property: Lookup, around: RawCharacter, depth = 0): Destination {
  const short = target.name.slice(2);
  return {
    word(word, value) {
      if (!word.startsWith('m')) return property(reader, word, value);
      const name = word.slice(1);
      if (name === 'r') reader.enter(mathRun(reader, target, property, around));
      else if (CONTAINERS.has(name)) {
        const inner = depth < DEEPEST ? node(name) : target;
        if (inner !== target) target.children.push(inner);
        reader.enter(element(reader, inner, property, around, depth + 1));
      } else if (VALUES.has(name)) {
        const inner = xml(`m:${name}`);
        target.children.push(inner);
        let text = '';
        reader.enter({ word: () => false, text: (part) => { text += part; }, close: () => { (inner.attributes as Record<string, string>)['m:val'] = text.trim() || (value === undefined ? '1' : String(value)); } });
      } else if (NUMBERS.has(name)) target.children.push(xml(`m:${name}`, { 'm:val': value ?? 1 }));
      else return name === 'ctrlPr' ? (reader.enter({ word: () => false }), true) : false;
      return true;
    },
    text(text) {
      if (ARGUMENTS.has(short) || short === 'oMath') target.children.push(xml('m:r', null, mathText(text)));
    },
  };
}
const mathText = (text: string): XmlElement => xml('m:t', { 'xml:space': /^\s|\s$/.test(text) ? 'preserve' : undefined }, text);

function mathRun(reader: Reader, target: Node, property: Lookup, around: RawCharacter): Destination {
  const properties: XmlElement[] = [];
  let text = '', look: XmlElement | undefined;
  return {
    word(word, given) {
      const value = given ?? 0;
      switch (word) {
        case 'mscr': if (value) properties.push(xml('m:scr', { 'm:val': SCRIPTS[value] ?? 'roman' })); return true;
        case 'msty': properties.push(xml('m:sty', { 'm:val': STYLES[value] ?? 'i' })); return true;
        case 'mnor': properties.push(xml('m:nor')); return true;
        case 'mlit': properties.push(xml('m:lit')); return true;
        case 'maln': properties.push(xml('m:aln')); return true;
        case 'mbrk': properties.push(xml('m:brk', value ? { 'm:alnAt': value } : null)); return true;
        case 'line': text += '\n'; return true;
        default: return property(reader, word, given);
      }
    },
    text(part) {
      look ??= lookOf(reader.look, around, reader);
      text += part;
    },
    close() {
      const lines = text.split('\n').flatMap((line, i) => [...(i ? [xml('w:br')] : []), ...(line ? [mathText(line)] : [])]);
      if (lines.length) target.children.push(xml('m:r', null, properties.length > 0 && xml('m:rPr', null, properties), look, lines));
    },
  };
}

const JUSTIFY: Readonly<Record<string, NonNullable<MathEmbed['display']>>> = { left: 'left', right: 'right', center: 'center', centerGroup: 'centerGroup' };
const BY_NUMBER = [undefined, 'centerGroup', 'center', 'left', 'right'] as const;

export function math(reader: Reader, property: Lookup): Destination {
  const root = node('oMath'), { story } = reader.group, at = reader.look;
  return {
    ...element(reader, root, property, at),
    close() {
      if (!root.children.length) return;
      const { formulasAt: display } = reader;
      story.embed({ type: 'math', omml: serialize(root), ...(display && { display }) } as MathEmbed, at);
    },
  };
}

// One or more formulas on lines of their own.
export function mathParagraph(reader: Reader): Destination {
  reader.formulasAt = 'centerGroup';
  return {
    word(word, value) {
      if (word === 'moMathParaPr') return true;
      if (word !== 'mjc') return false;
      const say = (display: MathEmbed['display']): void => { if (display) reader.formulasAt = display; };
      if (value !== undefined) say(BY_NUMBER[value]);
      else reader.enter(capture((text) => say(entryOf(JUSTIFY, text.trim()))));
      return true;
    },
    close: () => { reader.formulasAt = undefined; },
  };
}

// ---- the document's settings ----

const BREAKS = ['before', 'after', 'repeat'], MINUS = ['--', '-+', '+-'], LIMITS = ['subSup', 'undOvr'];
type Setting = readonly [name: string, read: (value: number, reader: Reader) => string | undefined, write: (value: string, font: (name: string) => number) => number | undefined];
const listed = (values: readonly string[]) => [(value: number) => values[value], (value: string) => { const found = values.indexOf(value); return found < 0 ? undefined : found; }] as const;
const plain = [String, (value: string) => (Number.isFinite(Number(value)) ? Number(value) : undefined)] as const;
const onOff = [(value: number) => (value ? '1' : '0'), (value: string) => (/^(0|off|false)$/.test(value) ? 0 : 1)] as const;
const SETTINGS: Readonly<Record<string, Setting>> = {
  mmathFont: ['mathFont', (value, reader) => reader.font(value)?.name, (value, font) => font(value)],
  mbrkBin: ['brkBin', ...listed(BREAKS)], mbrkBinSub: ['brkBinSub', ...listed(MINUS)], msmallFrac: ['smallFrac', ...onOff], mdispDef: ['dispDef', ...onOff],
  mlMargin: ['lMargin', ...plain], mrMargin: ['rMargin', ...plain], mdefJc: ['defJc', (value) => BY_NUMBER[value], (value) => { const found = BY_NUMBER.indexOf(value as 'left'); return found > 0 ? found : undefined; }],
  mpreSp: ['preSp', ...plain], mpostSp: ['postSp', ...plain], minterSp: ['interSp', ...plain], mintraSp: ['intraSp', ...plain], mwrapIndent: ['wrapIndent', ...plain], mwrapRight: ['wrapRight', ...onOff],
  mintLim: ['intLim', ...listed(LIMITS)], mnaryLim: ['naryLim', ...listed(LIMITS)],
};

export function mathSettings(reader: Reader): Destination {
  const found: XmlElement[] = [];
  return {
    word(word, value = 0) {
      const setting = entryOf(SETTINGS, word), text = setting?.[1](value, reader);
      if (setting && text !== undefined) found.push(xml(`m:${setting[0]}`, { 'm:val': text }));
      return setting !== undefined;
    },
    close: () => { if (found.length) reader.document.math = serialize(xml('m:mathPr', null, found)); },
  };
}
export { ARGUMENTS, BY_NUMBER, SCRIPTS, SETTINGS as MATH_SETTINGS, STYLES };
