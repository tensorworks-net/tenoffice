// Equations in the two languages files have them in: MathML, as OpenDocument and web pages do, and OMML, as Word has it
// and the documents here keep it. Both are trees of the same few things (fractions, roots, scripts, tables), but OMML
// says of a sum or a pair of brackets what it is about, which MathML leaves to the order of things.
import { entryOf } from '../../entries.ts';
import { maxOf } from '../../lists.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../package/xml.ts';
import { SPACES } from '../characters.ts';

type Nodes = readonly XmlElement[];

const ON = { 'm:val': '1' };
const wrap = (name: string, nodes: Nodes): XmlElement => xml(name, null, nodes);
const properties = (name: string, values: Readonly<Record<string, string | undefined>>): XmlElement | undefined => {
  const own = Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return own.length ? xml(name, null, own.map(([key, value]) => xml(`m:${key}`, { 'm:val': value }))) : undefined;
};

// Operators whose limits stand over and under them, or beside them for integrals, and which are about what follows.
const LARGE = '∑∏∐⋃⋂⋁⋀⨁⨂⨀⨆', INTEGRALS = '∫∬∭⨌∮∯∰∱∲∳';
const OPENING: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '⟨': '⟩', '〈': '〉', '⌈': '⌉', '⌊': '⌋', '|': '|', '‖': '‖', '∥': '∥', '⟦': '⟧' };
const CLOSING = new Set([...Object.values(OPENING), ')', ']', '}']);
// Marks over a letter, as MathML has them and as OMML does
const ACCENTS: Readonly<Record<string, string>> = {
  '^': '\u0302', '\u02c6': '\u0302', '~': '\u0303', '\u02dc': '\u0303', '\u00af': '\u0305', '\u02d9': '\u0307', '\u00b7': '\u0307', '\u00a8': '\u0308', '\u02c7': '\u030c', '\u00b4': '\u0301', '`': '\u0300', '\u02d8': '\u0306',
  '\u2192': '\u20d7', '\u20d7': '\u20d7', '\u20db': '\u20db', '\u02da': '\u030a', '\u2190': '\u20d6', '\u20db\u20db': '\u20db',
};
const LINES = new Set(['\u00af', '\u203e', '\u0305', '_', '\u0332', '\u005f']);
const BRACES = new Set(['⏞', '⏟', '︷', '︸', '⎴', '⎵', '⏜', '⏝']);

const VARIANTS: Readonly<Record<string, readonly [style: string | undefined, script?: string]>> = {
  normal: ['p'], bold: ['b'], italic: ['i'], 'bold-italic': ['bi'], 'double-struck': ['p', 'double-struck'], script: ['p', 'script'], 'bold-script': ['b', 'script'], fraktur: ['p', 'fraktur'], 'bold-fraktur': ['b', 'fraktur'],
  'sans-serif': ['p', 'sans-serif'], 'bold-sans-serif': ['b', 'sans-serif'], 'sans-serif-italic': ['i', 'sans-serif'], 'sans-serif-bold-italic': ['bi', 'sans-serif'], monospace: ['p', 'monospace'],
};

// ---- MathML to OMML ----

// A space about as wide as said, in ems or the units of formulas.
const WORD_SPACE = 0.25, NAMED_SPACES: Readonly<Record<string, number>> = { veryverythinmathspace: 1, verythinmathspace: 2, thinmathspace: 3, mediummathspace: 4, thickmathspace: 5, verythickmathspace: 6, veryverythickmathspace: 7 };
function spaceOf(width: string): string {
  const named = entryOf(NAMED_SPACES, width), ems = named === undefined ? Number.parseFloat(width) / (/ex$/.test(width) ? 2 : /(pt|px)$/.test(width) ? 12 : 1) : named / 18;
  if (!(ems > 0.02)) return '';
  if (Math.abs(ems - WORD_SPACE) < 0.01) return ' ';
  const nearest = SPACE_SIZES.reduce((best, space) => (Math.abs(entryOf(SPACES, space)! - ems) < Math.abs(entryOf(SPACES, best)! - ems) ? space : best));
  return nearest.repeat(nearest === '\u2003' ? Math.max(1, Math.min(20, Math.round(ems))) : 1);
}
const SPACE_SIZES = ['\u2003', '\u2002', '\u2004', '\u2005', '\u205f', '\u2009', '\u2006', '\u200a'];

// The lines of a frame, as MathML names them, and the properties that have one there. Its sides are said by those that lack.
const SIDES = { top: 'hideTop', bottom: 'hideBot', left: 'hideLeft', right: 'hideRight' } as const;
const STRIKES = { horizontalstrike: 'strikeH', verticalstrike: 'strikeV', updiagonalstrike: 'strikeBLTR', downdiagonalstrike: 'strikeTLBR' } as const;

const nameOf = (element: XmlElement): string => element.name.slice(element.name.indexOf(':') + 1);
const textOf = (element: XmlElement | undefined): string => (element ? textContent(element).replace(/\s+/g, ' ').trim() : '');
const DEEPEST = 200;

export function fromMathML(math: XmlElement): XmlElement {
  return xml('m:oMath', null, joined(row([...elements(styled(math))], 0)));
}

// What is said of the letters of a style goes for all in it that do not say it themselves. LibreOffice writes bold so.
function styled(element: XmlElement, variant?: string, depth = 0): XmlElement {
  const own = element.attributes['mathvariant'] ?? variant;
  if (depth > DEEPEST) return element;
  const children = element.children.map((node) => (typeof node === 'object' && 'name' in node ? styled(node, own, depth + 1) : node));
  const isSame = children.every((node, i) => node === element.children[i]);
  return isSame && own === element.attributes['mathvariant'] ? element
    : { ...element, children, ...(own !== undefined && { attributes: { ...element.attributes, mathvariant: own } }) };
}

function run(text: string, variant?: string, plain = false): XmlElement[] {
  if (!text) return [];
  const [style, script] = entryOf(VARIANTS, variant ?? '') ?? [];
  const props = plain ? xml('m:rPr', null, xml('m:nor', ON)) : properties('m:rPr', { scr: script, sty: style });
  return [xml('m:r', null, props, xml('m:t', /^\s|\s$/.test(text) ? { 'xml:space': 'preserve' } : null, text))];
}

// Runs of the same kind that follow each other are one.
function joined(nodes: Nodes): XmlElement[] {
  const result: XmlElement[] = [];
  const kind = (element: XmlElement): string => JSON.stringify(child(element, 'm:rPr')?.children ?? []);
  for (const node of nodes) {
    const last = result.at(-1);
    if (node.name === 'm:r' && last?.name === 'm:r' && kind(node) === kind(last)) {
      const text = textContent(child(last, 'm:t')) + textContent(child(node, 'm:t'));
      result[result.length - 1] = xml('m:r', null, child(last, 'm:rPr'), xml('m:t', /^\s|\s$/.test(text) ? { 'xml:space': 'preserve' } : null, text));
    } else result.push(node);
  }
  return result;
}

const isOperator = (element: XmlElement | undefined, among: string): element is XmlElement => element !== undefined && nameOf(element) === 'mo' && textOf(element) !== '' && among.includes(textOf(element));

// An operator alone, or in a row or style that has nothing else.
function core(element: XmlElement | undefined): XmlElement | undefined {
  let inner = element;
  for (let depth = 0; inner && /^(mrow|mstyle|mpadded)$/.test(nameOf(inner)) && depth < 10; depth++) {
    const [first, second] = [...elements(inner)];
    if (second) return inner;
    inner = first;
  }
  return inner;
}

// The parts of a sum or integral: the operator, what is below and what is above it.
function largeOperator(element: XmlElement): { readonly chr: string; readonly sub?: XmlElement; readonly sup?: XmlElement; readonly beside: boolean } | undefined {
  const [base, second, third] = [...elements(element)], name = nameOf(element), operator = core(/^(munder|mover|munderover|msub|msup|msubsup)$/.test(name) ? base : element);
  if (!isOperator(operator, LARGE + INTEGRALS)) return undefined;
  const [sub, sup] = /^(mover|msup)$/.test(name) ? [undefined, second] : /^(munder|msub|munderover|msubsup)$/.test(name) ? [second, third] : [];
  return { chr: textOf(operator), ...(sub && { sub }), ...(sup && { sup }), beside: name.startsWith('ms') };
}

function row(children: Nodes, depth: number): XmlElement[] {
  if (depth > DEEPEST) return run(children.map(textOf).join(''));
  const result: XmlElement[] = [];
  for (let i = 0; i < children.length; i++) {
    const element = children[i]!, large = largeOperator(element);
    if (large) {
      // It is about all that follows it in its row, up to a relation.
      const { chr, sub, sup, beside } = large, end = children.findIndex((one, j) => j > i && isOperator(one, '=<>≤≥≠≈≡+−-')), rest = children.slice(i + 1, end < 0 ? undefined : end);
      result.push(xml('m:nary', null, properties('m:naryPr', { chr, limLoc: beside ? 'subSup' : 'undOvr', subHide: sub ? undefined : '1', supHide: sup ? undefined : '1' }),
        wrap('m:sub', sub ? one(sub, depth) : []), wrap('m:sup', sup ? one(sup, depth) : []), wrap('m:e', joined(row(rest, depth + 1)))));
      i += rest.length;
      continue;
    }
    // Brackets that grow with what they enclose
    const text = nameOf(element) === 'mo' ? textOf(element) : '', fenced = Object.hasOwn(OPENING, text) && element.attributes['stretchy'] !== 'false' && element.attributes['form'] !== 'postfix';
    if (fenced) {
      const end = matching(children, i);
      if (end > 0) {
        const chr = textOf(children[end]!);
        result.push(xml('m:d', null, text === '(' && chr === ')' ? undefined : properties('m:dPr', { begChr: text, endChr: chr }), wrap('m:e', joined(row(children.slice(i + 1, end), depth + 1)))));
        i = end;
        continue;
      }
    }
    if (text === '\u2061') {
      const name = result.pop(), rest = children.slice(i + 1, i + 2);
      if (name) result.push(xml('m:func', null, wrap('m:fName', [name]), wrap('m:e', joined(row(rest, depth + 1)))));
      i += rest.length;
      continue;
    }
    result.push(...convert(element, depth + 1));
  }
  return result;
}

function matching(children: Nodes, from: number): number {
  let depth = 0;
  for (let i = from; i < children.length; i++) {
    const element = children[i]!;
    if (nameOf(element) !== 'mo' || element.attributes['stretchy'] === 'false') continue;
    const text = textOf(element), form = element.attributes['form'];
    if (Object.hasOwn(OPENING, text) && form !== 'postfix' && !(CLOSING.has(text) && i > from && form !== 'prefix')) depth++;
    else if ((CLOSING.has(text) || form === 'postfix') && --depth === 0) return i;
  }
  return -1;
}

const one = (element: XmlElement | undefined, depth: number): XmlElement[] => (element ? joined(row(nameOf(element) === 'mrow' ? [...elements(element)] : [element], depth + 1)) : []);
const part = (name: string, element: XmlElement | undefined, depth: number): XmlElement => wrap(name, one(element, depth));

function convert(element: XmlElement, depth: number): XmlElement[] {
  const name = nameOf(element), { attributes } = element, inner = [...elements(element)], [a, b, c] = inner;
  switch (name) {
    case 'mi': return run(textOf(element), attributes['mathvariant'] ?? ([...textOf(element)].length > 1 ? 'normal' : undefined));
    case 'mn': case 'mo': return run(textOf(element) === '\u2062' ? '' : textOf(element), attributes['mathvariant']);
    case 'mtext': case 'ms': return run(textContent(element).replace(/\s+/g, ' '), undefined, true);
    case 'mspace': return run(spaceOf(attributes['width'] ?? ''));
    case 'mfrac': return [xml('m:f', null, properties('m:fPr', { type: attributes['bevelled'] === 'true' ? 'skw' : /^0(\D|$)/.test(attributes['linethickness'] ?? '') ? 'noBar' : undefined }), part('m:num', a, depth), part('m:den', b, depth))];
    case 'msqrt': return [xml('m:rad', null, properties('m:radPr', { degHide: '1' }), wrap('m:deg', []), wrap('m:e', joined(row(inner, depth + 1))))];
    case 'mroot': return [xml('m:rad', null, part('m:deg', b, depth), part('m:e', a, depth))];
    case 'msup': return [xml('m:sSup', null, part('m:e', a, depth), part('m:sup', b, depth))];
    case 'msub': return [xml('m:sSub', null, part('m:e', a, depth), part('m:sub', b, depth))];
    case 'msubsup': return [xml('m:sSubSup', null, part('m:e', a, depth), part('m:sub', b, depth), part('m:sup', c, depth))];
    case 'mover': return [over(a, b, true, depth)];
    case 'munder': return [over(a, b, false, depth)];
    case 'munderover': return [xml('m:limUpp', null, wrap('m:e', [over(a, b, false, depth)]), part('m:lim', c, depth))];
    case 'mmultiscripts': return scripts(inner, depth);
    case 'mtable': return [table(inner, (attributes['columnalign'] ?? '').split(/\s+/), depth)];
    case 'mfenced': {
      const { open = '(', close = ')', separators = ',' } = attributes;
      return [xml('m:d', null, properties('m:dPr', { begChr: open === '(' ? undefined : open, sepChr: inner.length > 1 ? separators.trim()[0] ?? '' : undefined, endChr: close === ')' ? undefined : close }), inner.map((of) => part('m:e', of, depth)))];
    }
    case 'menclose': return [xml('m:borderBox', null, frame(attributes['notation'] ?? 'box'), wrap('m:e', joined(row(inner, depth + 1))))];
    case 'mphantom': return [xml('m:phant', null, xml('m:phantPr', null, xml('m:show', { 'm:val': '0' })), wrap('m:e', joined(row(inner, depth + 1))))];
    case 'semantics': return a ? convert(a, depth) : [];
    case 'annotation': case 'annotation-xml': case 'none': case 'mprescripts': return [];
    case 'maction': return a ? convert(a, depth) : [];
    default: return row(inner, depth);
  }
}

function frame(notation: string): XmlElement | undefined {
  const words = new Set(notation.split(/\s+/)), all = words.has('box') || words.has('roundedbox') || words.has('circle');
  const sides = Object.entries(SIDES).filter(([word]) => !all && !words.has(word)), strikes = Object.entries(STRIKES).filter(([word]) => words.has(word));
  return properties('m:borderBoxPr', Object.fromEntries([...sides, ...strikes].map(([, name]) => [name, '1'])));
}

function over(base: XmlElement | undefined, mark: XmlElement | undefined, above: boolean, depth: number): XmlElement {
  const operator = core(mark), chr = operator && nameOf(operator) === 'mo' ? textOf(operator) : '', e = part('m:e', base, depth);
  if (LINES.has(chr)) return xml('m:bar', null, properties('m:barPr', { pos: above ? 'top' : 'bot' }), e);
  if (BRACES.has(chr)) return xml('m:groupChr', null, properties('m:groupChrPr', { chr, pos: above ? 'top' : 'bot', vertJc: above ? 'bot' : 'top' }), e);
  if (above && entryOf(ACCENTS, chr)) return xml('m:acc', null, properties('m:accPr', { chr: entryOf(ACCENTS, chr) }), e);
  return xml(above ? 'm:limUpp' : 'm:limLow', null, e, part('m:lim', mark, depth));
}

function scripts(inner: Nodes, depth: number): XmlElement[] {
  const [base, ...others] = inner, at = others.findIndex((element) => nameOf(element) === 'mprescripts'), after = at < 0 ? others : others.slice(0, at), before = at < 0 ? [] : others.slice(at + 1);
  let result = one(base, depth);
  for (let i = 0; i < after.length; i += 2) result = [xml('m:sSubSup', null, wrap('m:e', result), part('m:sub', after[i], depth), part('m:sup', after[i + 1], depth))];
  for (let i = 0; i < before.length; i += 2) result = [xml('m:sPre', null, part('m:sub', before[i], depth), part('m:sup', before[i + 1], depth), wrap('m:e', result))];
  return result;
}

function table(rows: Nodes, aligns: readonly string[], depth: number): XmlElement {
  const cells = rows.map((of) => [...elements(of)].slice(nameOf(of) === 'mlabeledtr' ? 1 : 0)), count = maxOf(cells.map(({ length }) => length), 1);
  const content = (cell: XmlElement | undefined): XmlElement => wrap('m:e', cell ? joined(row([...elements(cell)], depth + 1)) : []);
  if (count === 1) return xml('m:eqArr', null, cells.map(([cell]) => content(cell)));
  // Columns that meet two by two are equations that are lined up: in OMML that is said with an &.
  const align = (i: number): string => aligns[Math.min(i, aligns.length - 1)] || 'center';
  if (Array.from({ length: count }, (_, i) => align(i) === (i % 2 ? 'left' : 'right')).every(Boolean)) {
    return xml('m:eqArr', null, cells.map((of) => wrap('m:e', joined(of.flatMap((cell, i) => [...(i ? run('&') : []), ...elements(content(cell))])))));
  }
  const groups: { readonly align: string; count: number }[] = [];
  for (let i = 0; i < count; i++) if (groups.at(-1)?.align === align(i)) groups.at(-1)!.count++; else groups.push({ align: align(i), count: 1 });
  return xml('m:m', null, xml('m:mPr', null, xml('m:mcs', null, groups.map((group) => xml('m:mc', null, xml('m:mcPr', null, xml('m:count', { 'm:val': group.count }), xml('m:mcJc', { 'm:val': group.align })))))),
    cells.map((of) => xml('m:mr', null, Array.from({ length: count }, (_, i) => content(of[i])))));
}

// ---- OMML to MathML ----

const math = (name: string, attributes: Readonly<Record<string, string | undefined>> | null, ...children: (XmlElement | string | Nodes | undefined)[]): XmlElement => xml(`math:${name}`, attributes, ...children);
const value = (props: XmlElement | undefined, name: string): string | undefined => {
  const element = child(props, `m:${name}`);
  return element ? element.attributes['m:val'] ?? '' : undefined;
};
const isOn = (props: XmlElement | undefined, name: string): boolean => {
  const found = value(props, name);
  return found !== undefined && !/^(0|off|false)$/.test(found);
};

// `omml` is an m:oMath, or an m:oMathPara around some.
export function toMathML(omml: XmlElement): XmlElement {
  return math('math', { display: omml.name === 'm:oMathPara' ? 'block' : undefined }, math('semantics', null, math('mrow', null, rowOf(omml, 0))));
}

function rowOf(parent: XmlElement | undefined, depth: number): XmlElement[] {
  return depth > DEEPEST ? [] : [...elements(parent)].flatMap((element) => (element.name.endsWith('Pr') ? [] : back(element, depth + 1)));
}
// One element, as arguments have to be.
const oneOf = (inner: XmlElement[]): XmlElement => (inner.length === 1 ? inner[0]! : math('mrow', null, inner));
const whole = (parent: XmlElement | undefined, depth: number): XmlElement => oneOf(rowOf(parent, depth));

const BACK_ACCENTS: Readonly<Record<string, string>> = { '\u0302': '^', '\u0303': '~', '\u0305': '\u00af', '\u0307': '\u02d9', '\u0308': '\u00a8', '\u030c': '\u02c7', '\u0301': '\u00b4', '\u0300': '`', '\u0306': '\u02d8', '\u20d7': '\u2192', '\u20d6': '\u2190', '\u030a': '\u02da' };

function back(element: XmlElement, depth: number): XmlElement[] {
  const of = (name: string): XmlElement | undefined => child(element, `m:${name}`), e = (): XmlElement => whole(of('e'), depth), at = (name: string): XmlElement => whole(of(name), depth);
  const props = child(element, `${element.name}Pr`), operator = (chr: string, form?: string): XmlElement => math('mo', form ? { fence: 'true', form, stretchy: 'true' } : { stretchy: 'false' }, chr);
  switch (element.name) {
    case 'm:r': return tokens(textContent(xml('x', null, [...elements(element, 'm:t')])), of('rPr'));
    case 'm:f': {
      const type = value(props, 'type');
      if (type === 'lin') return [at('num'), operator('/'), at('den')];
      return [math('mfrac', { linethickness: type === 'noBar' ? '0' : undefined, bevelled: type === 'skw' ? 'true' : undefined }, at('num'), at('den'))];
    }
    case 'm:rad': {
      const degree = isOn(props, 'degHide') ? [] : rowOf(of('deg'), depth); // once: each level asks for all below it
      return degree.length ? [math('mroot', null, e(), oneOf(degree))] : [math('msqrt', null, e())];
    }
    case 'm:sSup': return [math('msup', null, e(), at('sup'))];
    case 'm:sSub': return [math('msub', null, e(), at('sub'))];
    case 'm:sSubSup': return [math('msubsup', null, e(), at('sub'), at('sup'))];
    case 'm:sPre': return [math('mmultiscripts', null, e(), math('mprescripts', null), at('sub'), at('sup'))];
    case 'm:nary': {
      const chr = value(props, 'chr') || '∫', beside = value(props, 'limLoc') === 'subSup' || (value(props, 'limLoc') === undefined && INTEGRALS.includes(chr));
      const sub = isOn(props, 'subHide') ? undefined : at('sub'), sup = isOn(props, 'supHide') ? undefined : at('sup'), sign = operator(chr);
      const name = sub && sup ? (beside ? 'msubsup' : 'munderover') : sub ? (beside ? 'msub' : 'munder') : beside ? 'msup' : 'mover';
      return [math('mrow', null, sub || sup ? math(name, null, sign, sub, sup) : sign, e())];
    }
    case 'm:d': {
      const open = value(props, 'begChr') ?? '(', close = value(props, 'endChr') ?? ')', between = value(props, 'sepChr') ?? '|', parts = [...elements(element, 'm:e')];
      return [math('mrow', null, open ? operator(open, 'prefix') : undefined, math('mrow', null, parts.flatMap((inner, i) => [...(i && between ? [operator(between)] : []), ...rowOf(inner, depth)])), close ? operator(close, 'postfix') : undefined)];
    }
    case 'm:m': return [math('mtable', { columnalign: columnsOf(props) }, [...elements(element, 'm:mr')].map((line) => math('mtr', null, [...elements(line, 'm:e')].map((cell) => math('mtd', null, whole(cell, depth))))))];
    case 'm:eqArr': {
      const lines = [...elements(element, 'm:e')].map((line) => cutAtMarks([...elements(line)].filter(({ name }) => !name.endsWith('Pr')))), count = maxOf(lines.map(({ length }) => length), 1);
      const columnalign = count > 1 ? Array.from({ length: count }, (_, i) => (i % 2 ? 'left' : 'right')).join(' ') : undefined;
      return [math('mtable', { columnalign }, lines.map((cells) => math('mtr', null, cells.map((cell) => math('mtd', null, whole(wrap('m:e', cell), depth))))))];
    }
    case 'm:func': return [math('mrow', null, at('fName'), e())];
    case 'm:acc': {
      const chr = value(props, 'chr') || '\u0302';
      return [math('mover', { accent: 'true' }, e(), operator(entryOf(BACK_ACCENTS, chr) ?? chr))];
    }
    case 'm:bar': return value(props, 'pos') === 'top' ? [math('mover', { accent: 'true' }, e(), math('mo', { stretchy: 'true' }, '\u00af'))] : [math('munder', null, e(), math('mo', { stretchy: 'true' }, '\u0332'))];
    case 'm:groupChr': {
      const above = value(props, 'pos') === 'top';
      return [math(above ? 'mover' : 'munder', null, e(), math('mo', { stretchy: 'true' }, value(props, 'chr') || (above ? '⏞' : '⏟')))];
    }
    case 'm:limLow': return [math('munder', null, e(), at('lim'))];
    case 'm:limUpp': {
      // Something below and something above are one element there.
      const [inner] = [...elements(of('e'))];
      if (inner?.name === 'm:limLow') return [math('munderover', null, whole(child(inner, 'm:e'), depth), whole(child(inner, 'm:lim'), depth), at('lim'))];
      return [math('mover', null, e(), at('lim'))];
    }
    case 'm:borderBox': {
      const sides = Object.entries(SIDES).filter(([, name]) => !isOn(props, name)).map(([word]) => word), strikes = Object.entries(STRIKES).filter(([, name]) => isOn(props, name)).map(([word]) => word);
      return [math('menclose', { notation: [...(sides.length === 4 ? ['box'] : sides), ...strikes].join(' ') }, e())];
    }
    case 'm:phant': return isOn(props, 'show') || value(props, 'show') === undefined ? rowOf(of('e'), depth) : [math('mphantom', null, e())];
    case 'm:box': return rowOf(of('e'), depth);
    case 'm:oMath': return rowOf(element, depth);
    default: return element.name.startsWith('m:') || /^w:(ins|del|sdt|sdtContent|hyperlink|smartTag)$/.test(element.name) ? rowOf(element, depth) : [];
  }
}

// The alignment of columns, if one of them is not in the middle.
function columnsOf(props: XmlElement | undefined): string | undefined {
  const aligns = [...elements(child(props, 'm:mcs'), 'm:mc')].flatMap((column) => {
    const own = child(column, 'm:mcPr'), count = Number(value(own, 'count') ?? 1) || 1;
    return Array.from({ length: Math.min(count, 64) }, () => value(own, 'mcJc') || 'center');
  });
  return aligns.some((align) => align !== 'center') ? aligns.join(' ') : undefined;
}

// A line of equations in pieces, from one & to the next.
function cutAtMarks(line: Nodes): XmlElement[][] {
  const pieces: XmlElement[][] = [[]];
  for (const element of line) {
    const text = element.name === 'm:r' ? textContent(child(element, 'm:t')) : '';
    if (!text.includes('&') || isOn(child(element, 'm:rPr'), 'nor')) {
      pieces.at(-1)!.push(element);
      continue;
    }
    text.split('&').forEach((piece, i) => {
      if (i) pieces.push([]);
      if (piece) pieces.at(-1)!.push(xml('m:r', null, child(element, 'm:rPr'), xml('m:t', null, piece)));
    });
  }
  return pieces;
}

// Text as letters, numbers and operators
function tokens(text: string, props: XmlElement | undefined): XmlElement[] {
  if (!text) return [];
  if (isOn(props, 'nor')) return [math('mtext', null, text)];
  const style = value(props, 'sty'), script = value(props, 'scr');
  const variant = Object.keys(VARIANTS).find((name) => entryOf(VARIANTS, name)![0] === (style ?? (script && script !== 'roman' ? 'p' : 'i')) && entryOf(VARIANTS, name)![1] === (script === 'roman' ? undefined : script));
  const own = variant === 'italic' && style === undefined ? undefined : variant; // letters are italic, but some say it
  const pattern = style === 'p' ? /\p{N}+(?:[.,]\p{N}+)*|\p{L}\p{M}*(?:\p{L}\p{M}*)*|\s+|[^\s]/gu : /\p{N}+(?:[.,]\p{N}+)*|\p{L}\p{M}*|\s+|[^\s]/gu;
  return (text.match(pattern) ?? []).flatMap((token) => {
    if (/^\s/.test(token)) return Array.from(token, (space) => math('mspace', { width: `${Math.round((entryOf(SPACES, space) ?? WORD_SPACE) * 1000) / 1000}em` }));
    if (/^\p{N}/u.test(token)) return [math('mn', { mathvariant: own === 'normal' ? undefined : own }, token)];
    if (/^\p{L}/u.test(token)) return [math('mi', { mathvariant: own === 'normal' && [...token].length > 1 ? undefined : own }, token)];
    return [math('mo', { stretchy: /[()[\]{}|⟨⟩‖]/.test(token) ? 'false' : undefined, mathvariant: own === 'normal' || script ? undefined : own }, token)];
  });
}
