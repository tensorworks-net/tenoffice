// Writes what stands before the text: styles, lists, and what is known about the document.
import type { DocumentProperties } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { ListDefinition, ListLevel, RowProps, Style, StyleCondition, TableCondition, WordDocument } from '../model.ts';
import { definitionOf, resolveRun, styleSheet } from '../resolve/index.ts';
import { characterChange, characterToSay, completeResolved, completeRun, paragraphToSay, wholeParagraph } from './absolute.ts';
import { INFO_WORDS, typeOfValue } from './header.ts';
import { NO_LEVEL } from './lists.ts';
import type { Numbers } from './numbers.ts';
import { escapeName, escapeRtf, escapeVariable } from './output.ts';
import { conditionWord } from './styles.ts';
import { writeCharacter } from './character.ts';
import { writeParagraph } from './paragraph.ts';
import { writeRowProps, writeStyleCell } from './table-props.ts';
import { numberOfFormat } from './values.ts';
import { twipsOf } from './codec.ts';

// ---- styles ----

export interface Plain { readonly character: CharacterProps; readonly paragraph: ParagraphProps } // what \plain and \pard mean

const FLAGS = { hidden: 'ssemihidden', unhideWhenUsed: 'sunhideused', quick: 'sqformat', locked: 'slocked' } as const;
const NOWHERE = {};

export function writeStyles(numbers: Numbers, plain: Plain, all: boolean): string {
  const { document } = numbers, { styles } = document;
  if (all) for (const id in styles) numbers.style(id);
  // What the styles refer to may add to them, and to the lists.
  const ids = Object.keys(styles).filter((id) => numbers.styles.has(id));
  return ids.length ? `{\\stylesheet${ids.map((id) => writeStyle(id, entryOf(styles, id)!, numbers, plain)).join('\n')}}` : '';
}

function writeStyle(id: string, style: Style, numbers: Numbers, plain: Plain): string {
  const { type, name, aliases, basedOn, next, linked, priority } = style, { document } = numbers, { styles } = document, number = numbers.style(id)!;
  const flags = (Object.keys(FLAGS) as (keyof typeof FLAGS)[]).map((flag) => (style[flag] ? `\\${FLAGS[flag]}` : '')).join('');
  const other = (word: string, target: string | undefined): string => { const found = target === undefined ? undefined : numbers.style(target); return found === undefined ? '' : `\\${word}${found}`; };
  const end = `${other('sbasedon', basedOn)}${type === 'character' ? '' : other('snext', next ?? id)}${other('slink', linked)}${flags}${priority === undefined ? '' : `\\spriority${priority}`}`
    + ` ${escapeName([name.replace(/[;,]/g, ' '), ...(aliases ? [aliases.replaceAll(';', ' ')] : [])].join(','))};}`;
  switch (type) {
    case 'paragraph': {
      const { resolved, paragraph } = wholeParagraph(document, { style: id }, NOWHERE), { list } = resolved.props, ls = list ? numbers.list(list.id) : undefined;
      const from = basedOn !== undefined && entryOf(styles, basedOn)?.type === 'paragraph' ? wholeParagraph(document, { style: basedOn }, NOWHERE) : undefined, { defaults } = document;
      const { style: _, list: _1, ...own } = paragraphToSay(paragraph, plain.paragraph, from?.paragraph ?? completeResolved(defaults.paragraph));
      const total = completeRun(resolveRun(document, {}, resolved).props), said = characterToSay(total, plain.character, completeRun(from ? resolveRun(document, {}, from.resolved).props : defaults.character));
      // One that is based on nothing names its font even if it is that of \deff, as Word does: LibreOffice has the East Asian font from here.
      const character = from || !total.font ? said : { ...said, font: total.font };
      return `{\\s${number}${writeParagraph(own, numbers)}${ls === undefined ? '' : `\\ls${ls}\\ilvl${list!.level}`}${writeCharacter(character, numbers)}${end}`;
    }
    case 'character': return `{\\*\\cs${number}\\additive${writeCharacter(styleSheet(document).character(id), numbers)}${end}`;
    case 'list': return `{\\*\\ds${number}${end}`;
    case 'table': {
      const { conditions = {}, ...whole } = tableStyle(document, id), parts = (Object.keys(conditions) as TableCondition[]).filter((part) => conditionWord(part));
      return [`{\\*\\ts${number}\\tsrowd${tableWords(whole, numbers, true)}${end}`, ...parts.map((part) => `{\\*\\ts${number}\\${conditionWord(part)}${tableWords(conditions[part]!, numbers, false)}${end}`)].join('\n');
    }
  }
}

// With what it has from the styles it is based on.
function tableStyle({ styles }: WordDocument, id: string): Pick<Style, 'character' | 'paragraph' | 'table' | 'row' | 'cell' | 'conditions'> {
  const chain: Style[] = [];
  for (let next: string | undefined = id; next !== undefined && entryOf(styles, next) && !chain.includes(entryOf(styles, next)!); next = entryOf(styles, next)!.basedOn) chain.unshift(entryOf(styles, next)!);
  const merged: Record<string, Record<string, unknown>> = {}, conditions: Record<string, StyleCondition> = {};
  for (const style of chain) {
    for (const part of ['character', 'paragraph', 'table', 'row', 'cell'] as const) if (style[part]) merged[part] = { ...merged[part], ...style[part] };
    for (const [part, condition] of Object.entries(style.conditions ?? {})) setEntry(conditions, part, condition);
  }
  const { whole, ...others } = conditions;
  for (const [part, props] of Object.entries(whole ?? {})) setEntry(merged, part, { ...entryOf(merged, part), ...props });
  return { ...merged, conditions: others };
}

function tableWords({ character = {}, paragraph = {}, table = {}, row = {}, cell = {} }: StyleCondition, numbers: Numbers, whole: boolean): string {
  const { style: _, layout: _1, look: _2, borders, shading, width: _3, ...rest } = table, { align, ...own } = row as RowProps;
  const cells = { ...(borders && { borders }), ...(shading && { shading }), ...cell, ...(borders && cell.borders && { borders: { ...borders, ...cell.borders } }) };
  const words = whole || Object.keys(rest).length || Object.keys(own).length || align ? writeRowProps(row, rest, numbers).replace(/\\trautofit1/, '') : '';
  return `${words}${writeStyleCell(cells, numbers)}${writeParagraph(paragraph, numbers)}${writeCharacter(character, numbers)}`;
}

// ---- lists ----

const ALIGN = ['start', 'center', 'end'], FOLLOW = ['tab', 'space', 'nothing'], LEVELS = 9;

export function writeLists(numbers: Numbers, all: boolean): { readonly tables: string; readonly pictures: readonly string[] } {
  const { document } = numbers, pictures: string[] = [];
  if (all) for (const id in document.lists) numbers.list(id);
  if (!numbers.lists.size && !(all && Object.keys(document.listDefinitions).length)) return { tables: '', pictures };
  const used = new Map<string, number>(), taken = new Set<number>(), named = [...numbers.lists.keys()].map((id) => entryOf(document.lists, id)!.definition);
  for (const definition of all ? Object.keys(document.listDefinitions) : new Set([...named, ...named.map((id) => definedBy(document, id) ?? id)])) {
    if (used.has(definition) || !entryOf(document.listDefinitions, definition)) continue;
    let code = parseInt(entryOf(document.listDefinitions, definition)!.code ?? '', 16) | 0;
    while (!code || taken.has(code)) code = (code || 1000) + 1;
    taken.add(code);
    used.set(definition, code);
  }
  const order = Object.keys(document.listDefinitions).filter((id) => used.has(id));
  const lists = order.map((id) => writeDefinition(entryOf(document.listDefinitions, id)!, used, id, numbers, pictures));
  const overrides = [...numbers.lists].flatMap(([id, number]) => {
    const { definition, overrides: own = {} } = entryOf(document.lists, id)!, code = used.get(definition), entries = Object.entries(own).filter(([level]) => Number(level) < LEVELS), last = Math.max(-1, ...entries.map(([level]) => Number(level)));
    if (code === undefined) return [];
    const levels = Array.from({ length: last + 1 }, (_, i) => {
      const { start, level } = own[i] ?? {};
      return `{\\lfolevel${start === undefined ? '' : `\\listoverridestartat${level ? '' : `\\levelstartat${start}`}`}${level ? `\\listoverrideformat${writeLevel(start === undefined ? level : { ...level, start }, numbers, pictures)}` : ''}}`;
    });
    return [`{\\listoverride\\listid${code}\\listoverridecount${levels.length}${levels.join('')}\\ls${number}}`];
  });
  return { tables: `{\\*\\listtable${lists.join('\n')}}\n{\\*\\listoverridetable${overrides.join('\n')}}`, pictures };
}

// The definition with the levels, for one that leaves them to a list style.
function definedBy(document: WordDocument, id: string): string | undefined {
  const { numberingStyle, levels } = entryOf(document.listDefinitions, id) ?? {};
  if (numberingStyle === undefined || levels?.length) return undefined;
  const list = Object.keys(document.lists).find((key) => entryOf(document.lists, key)!.definition === id);
  if (list === undefined) return undefined;
  const found = definitionOf(document, list), other = found && Object.keys(document.listDefinitions).find((key) => entryOf(document.listDefinitions, key) === found);
  return other === id ? undefined : other;
}

function writeDefinition({ type, name, styleLink, restartAfterBreak, levels: own }: ListDefinition, codes: ReadonlyMap<string, number>, id: string, numbers: Numbers, pictures: string[]): string {
  const { document } = numbers, code = codes.get(id)!, other = definedBy(document, id), levels = other === undefined ? own : entryOf(document.listDefinitions, other)!.levels, count = type === 'single' ? 1 : LEVELS;
  const all = Array.from({ length: count }, (_, i) => levels[i] ?? NO_LEVEL);
  return `{\\list\\listtemplateid${code}${type === 'single' ? '\\listsimple1' : type === 'hybrid' ? '\\listhybrid' : ''}${restartAfterBreak ? '\\listrestarthdn1' : ''}${all.map((level) => writeLevel(level, numbers, pictures)).join('')}`
    + `{\\listname ${escapeName(name ?? '')};}${other === undefined ? '' : `\\liststyleid${codes.get(other)}`}${styleLink === undefined ? '' : `{\\*\\liststylename ${escapeName(entryOf(document.styles, styleLink)?.name ?? styleLink)};}`}\\listid${code}}`;
}

// {\leveltext\'02\'00.;}{\levelnumbers\'01;}: the length of the text, where a small number stands for each level's, and where these are.
function writeLevel({ start = 0, format, text, align = 'start', follow = 'tab', room, restart, legal, style, picture, tentative, paragraph = {}, character = {} }: ListLevel, numbers: Numbers, pictures: string[]): string {
  const number = numberOfFormat(format), jc = Math.max(0, ALIGN.indexOf(align)), places: number[] = [], parts: string[] = [], hex = (value: number): string => `\\'${value.toString(16).padStart(2, '0')}`;
  let length = 0;
  for (const part of text.split(/(%[1-9])/)) {
    if (/^%[1-9]$/.test(part)) {
      places.push(++length);
      parts.push(hex(Number(part[1]) - 1));
    } else {
      length += part.length;
      parts.push(escapeName(part));
    }
  }
  const named = style === undefined ? undefined : numbers.style(style), { font } = character;
  // Symbols in a level's text need their font as that of the text.
  const look = writeCharacter(font?.symbol === undefined ? character : { ...character, font: { symbol: font.symbol } }, numbers);
  if (picture !== undefined && !pictures.includes(picture)) pictures.push(picture);
  return `{\\listlevel\\levelnfc${number}\\levelnfcn${number}\\leveljc${jc}\\leveljcn${jc}\\levelfollow${Math.max(0, FOLLOW.indexOf(follow))}\\levelstartat${start}${tentative ? '\\lvltentative' : ''}`
    + `${picture === undefined ? '' : `\\levelpicture${pictures.indexOf(picture)}`}${legal ? '\\levellegal1' : ''}${restart === 0 ? '\\levelnorestart1' : ''}${room ? '\\levelold1' : ''}\\levelspace${twipsOf(room?.distance ?? 0)}\\levelindent${twipsOf(room?.width ?? 0)}`
    + `{\\leveltext${hex(Math.min(255, length))}${parts.join('')};}{\\levelnumbers${places.map(hex).join('')};}${look}${named === undefined ? '' : `\\s${named}`}${writeParagraph(paragraph, numbers)}}`;
}

// ---- about the document ----

const time = (date: string): string => {
  const [, yr, mo, dy, hr = '0', min = '0', sec = '0'] = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(date) ?? [];
  return yr ? `\\yr${Number(yr)}\\mo${Number(mo)}\\dy${Number(dy)}\\hr${Number(hr)}\\min${Number(min)}${Number(sec) ? `\\sec${Number(sec)}` : ''}` : '';
};

export function writeInfo(properties: DocumentProperties, variables: Readonly<Record<string, string>> = {}): string {
  const texts = Object.entries(INFO_WORDS.TEXTS).flatMap(([word, key]) => (properties[key] ? [`{${['manager', 'company', 'category'].includes(word) ? '\\*' : ''}\\${word} ${escapeRtf(properties[key])}}`] : []));
  const times = Object.entries(INFO_WORDS.TIMES).flatMap(([word, key]) => { const at = properties[key] && time(properties[key]); return at ? [`{\\${word}${at}}`] : []; });
  const info = [...texts, ...times, ...(properties.revision ? [`{\\version${properties.revision}}`] : [])].join('');
  const custom = Object.entries(properties.custom ?? {}).map(([name, value]) =>
    `{\\propname ${escapeRtf(name)}}\\proptype${typeOfValue(value)}{\\staticval ${escapeRtf(typeof value === 'boolean' ? String(Number(value)) : String(value))}}`).join('');
  const data = Object.entries(variables).map(([name, value]) => `{\\*\\docvar{${escapeVariable(name)}}{${escapeVariable(value)}}}`).join('');
  return `${info && `{\\info${info}}\n`}${custom && `{\\*\\userprops${custom}}\n`}${properties.template ? `{\\*\\template ${escapeRtf(properties.template)}}` : ''}${data}`;
}
