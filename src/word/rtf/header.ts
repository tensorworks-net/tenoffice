// The tables of fonts, colors and authors, and what is known about the document.
import type { Color, ThemeColorName } from '../../core/color.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { readEots } from '../../core/fonts/eot.ts';
import { FontError } from '../../core/fonts/sfnt.ts';
import type { FontInfo } from '../model.ts';
import type { Mutable } from './codec.ts';
import type { Slot } from './context.ts';
import { codepageOf, isTwoByte } from './charsets.ts';
import { capture, captureData, type Destination } from './destination.ts';
import type { Reader } from './reader.ts';
import { AUTO, CHARACTERS } from './values.ts';

// ---- fonts ----

const FAMILIES: Readonly<Record<string, FontInfo['family']>> = { fnil: undefined, froman: 'roman', fswiss: 'swiss', fmodern: 'modern', fscript: 'script', fdecor: 'decorative', ftech: undefined, fbidi: undefined };
const PITCHES: readonly FontInfo['pitch'][] = ['default', 'fixed', 'variable'];
// For which characters it is a font of the theme, and whether for headings.
const ROLES: Readonly<Record<string, string>> = {
  flomajor: '+mj-lt', fhimajor: '+mj-lt', fdbmajor: '+mj-ea', fbimajor: '+mj-cs', flominor: '+mn-lt', fhiminor: '+mn-lt', fdbminor: '+mn-ea', fbiminor: '+mn-cs',
};

// The words for writing them. A role is written by what it is used for: \hich has names of its own.
export const FAMILY_WORDS: Readonly<Record<NonNullable<FontInfo['family']>, string>> = { auto: 'fnil', roman: 'froman', swiss: 'fswiss', modern: 'fmodern', script: 'fscript', decorative: 'fdecor' };
export const roleWord = (role: string, slot: Slot): string =>
  Object.keys(ROLES).find((word) => entryOf(ROLES, word) === role && (slot !== 'other' || word.startsWith('fhi'))) ?? Object.keys(ROLES).find((word) => entryOf(ROLES, word) === role) ?? 'flominor';

// Each font is a group, but in small files they may stand one after the other without.
export function fontTable(reader: Reader): Destination {
  let number: number | undefined, name = '', charset: number | undefined, codepage: number | undefined, role: string | undefined, info: Mutable<FontInfo> = {}, file: Uint8Array | undefined;
  const done = (): void => {
    // Word adds the script to fonts of which there were several: 'Arial CYR', 'Times New Roman (Hebrew)'.
    const clean = name.replace(/[\0-\x1f]+/g, ' ').trim().replace(/(?<!\s)\s+(\((Hebrew|Arabic|Baltic|Vietnamese|Thai)\)|(CE|Cyr|CYR|Greek|Tur|TUR|Baltic|Western))$/, '');
    if (number !== undefined && (clean || charset !== undefined)) {
      const page = codepage ?? codepageOf(charset, clean, reader.codepage);
      reader.fonts.set(number, { name: clean || 'Times New Roman', codepage: page, ...(role && reader.theme && { role }) });
      if (clean && (!role || file) && Object.keys(info).length && !(Object.hasOwn(reader.fontInfo, clean))) setEntry(reader.fontInfo, clean, { ...info, ...(file && facesIn(file, clean, reader)) });
    }
    [number, name, charset, codepage, role, info, file] = [undefined, '', undefined, undefined, undefined, {}, undefined];
  };
  return {
    // Word on an East Asian system writes the names of all fonts in the system's code page.
    codepage: () => {
      const own = codepageOf(charset, '', reader.codepage);
      return codepage ?? (isTwoByte(reader.codepage) && !isTwoByte(own) ? reader.codepage : own);
    },
    text(text) {
      const parts = text.split(';');
      parts.forEach((part, i) => {
        name += part;
        if (i < parts.length - 1) done();
      });
    },
    word(word, value) {
      switch (word) {
        case 'f': if (number !== undefined) done(); number = value ?? 0; break;
        case 'fcharset': charset = value; if (value !== undefined && value > 1) info.charset = value.toString(16).toUpperCase().padStart(2, '0'); break;
        case 'cpg': codepage = value; break;
        case 'fprq': info.pitch = PITCHES[value ?? 0] ?? 'default'; break;
        case 'falt': reader.enter(capture((text) => { if (text) info.alternative = text; })); break;
        case 'panose': reader.enter(capture((text) => { if (/^[0-9a-f]{20}$/i.test(text)) info.panose = text.toUpperCase(); })); break;
        case 'fontemb': reader.enter({ ...captureData((data) => { if (data.length) file = data; }), word: (inner) => inner === 'ftruetype' || inner === 'ftnil' }); break;
        case 'fname': return false;
        default:
          if (Object.hasOwn(ROLES, word)) role = entryOf(ROLES, word);
          else if (Object.hasOwn(FAMILIES, word)) { if (entryOf(FAMILIES, word)) info.family = entryOf(FAMILIES, word)!; }
          else return false;
      }
      return true;
    },
    close: done,
  };
}

// The font itself, with its other faces behind it.
function facesIn(file: Uint8Array, name: string, reader: Reader): Pick<FontInfo, 'embedded'> {
  const embedded: Mutable<NonNullable<FontInfo['embedded']>> = {};
  try {
    for (const { bold, italic, data } of readEots(file)) embedded[bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular'] = reader.pictures.put({ type: 'font/ttf', data }, 'font');
  } catch (error) {
    if (!(error instanceof FontError || error instanceof RangeError)) throw error;
    reader.warn(`The font ${name} in the file is damaged`);
  }
  return Object.keys(embedded).length ? { embedded } : {};
}

// ---- colors ----

const THEME_COLORS: Readonly<Record<string, ThemeColorName>> = {
  cmaindarkone: 'dk1', cmainlightone: 'lt1', cmaindarktwo: 'dk2', cmainlighttwo: 'lt2', caccentone: 'accent1', caccenttwo: 'accent2', caccentthree: 'accent3',
  caccentfour: 'accent4', caccentfive: 'accent5', caccentsix: 'accent6', chyperlink: 'hlink', cfollowedhyperlink: 'folHlink', cbackgroundone: 'bg1', ctextone: 'tx1',
  cbackgroundtwo: 'bg2', ctexttwo: 'tx2',
};
export const themeWord = (name: string): string | undefined => Object.keys(THEME_COLORS).find((word) => entryOf(THEME_COLORS, word) === name);

export function colorTable(reader: Reader, add = (color: Color): void => { reader.colors.push(color); }): Destination {
  let rgb: number | undefined, theme: ThemeColorName | undefined, tint = 255, shade = 255;
  const component = (value: number | undefined, shift: number): void => { rgb = (rgb ?? 0) | ((Math.min(255, Math.max(0, value ?? 0)) & 255) << shift); };
  const color = (): Color => {
    if (theme && reader.theme) return { theme, ...(tint < 255 ? { changes: [['themeTint', tint / 255]] } : shade < 255 ? { changes: [['themeShade', shade / 255]] } : {}) };
    return rgb === undefined ? AUTO : { rgb: rgb.toString(16).toUpperCase().padStart(6, '0') };
  };
  return {
    text(text) {
      for (const letter of text) {
        if (letter !== ';') continue;
        add(color());
        [rgb, theme, tint, shade] = [undefined, undefined, 255, 255];
      }
    },
    word(word, value) {
      switch (word) {
        case 'red': component(value, 16); break;
        case 'green': component(value, 8); break;
        case 'blue': component(value, 0); break;
        case 'ctint': tint = value ?? 255; break;
        case 'cshade': shade = value ?? 255; break;
        default:
          if (!(Object.hasOwn(THEME_COLORS, word))) return false;
          theme = entryOf(THEME_COLORS, word);
      }
      return true;
    },
  };
}

// ---- authors of changes ----

export const authorTable = (reader: Reader): Destination => ({ word: () => false, open: () => capture((text) => { reader.authors.push(text.replace(/;$/, '')); }) });

// ---- properties of the document ----

type TextKey = 'title' | 'subject' | 'author' | 'manager' | 'company' | 'lastAuthor' | 'category' | 'keywords' | 'description';
const TEXTS: Readonly<Record<string, TextKey>> = {
  title: 'title', subject: 'subject', author: 'author', manager: 'manager', company: 'company', operator: 'lastAuthor', category: 'category', keywords: 'keywords', doccomm: 'description',
};
const TIMES = { creatim: 'created', revtim: 'modified', printim: 'printed' } as const;
export const INFO_WORDS = { TEXTS, TIMES };

export function info(reader: Reader, properties: Mutable<DocumentProperties>): Destination {
  return {
    word(word, value) {
      const text = entryOf(TEXTS, word), time = TIMES[word as keyof typeof TIMES];
      if (text) reader.enter(capture((content) => { if (content) properties[text] = content; }));
      else if (time) reader.enter(timeOf((date) => { if (date) properties[time] = date; }));
      else if (word === 'version') { if (value) properties.revision = value; } else return false;
      return true;
    },
  };
}

// \yr2008\mo3\dy20: local time, but there is no telling whose.
export function timeOf(done: (date: string | undefined) => void): Destination {
  const parts: Record<string, number> = {};
  return {
    word(word, value) {
      if (!['yr', 'mo', 'dy', 'hr', 'min', 'sec'].includes(word)) return false;
      setEntry(parts, word, value ?? 0);
      return true;
    },
    close() {
      const { yr = 0, mo = 0, dy = 0, hr = 0, min = 0, sec = 0 } = parts, two = (value: number): string => String(value).padStart(2, '0');
      const valid = yr > 0 && mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && hr < 24 && min < 60 && sec < 60;
      done(valid ? `${String(yr).padStart(4, '0')}-${two(mo)}-${two(dy)}T${two(hr)}:${two(min)}:${two(sec)}Z` : undefined);
    },
  };
}

// Properties of the user's own, each with a name, a type and a value.
export function userProperties(reader: Reader, custom: Record<string, string | number | boolean>): Destination {
  let name = '', type = 30;
  return {
    word(word, value) {
      if (word === 'propname') reader.enter(capture((text) => { name = text; }));
      else if (word === 'proptype') type = value ?? type;
      else if (word === 'staticval') reader.enter(capture((text) => { if (name) setEntry(custom, name, valueOf(text, type)); }));
      else return false;
      return true;
    },
  };
}
const INTEGER = 3, REAL = 5, BOOLEAN = 11;
export const typeOfValue = (value: string | number | boolean): number => (typeof value === 'boolean' ? BOOLEAN : typeof value === 'number' ? (Number.isInteger(value) ? INTEGER : REAL) : 30);
function valueOf(text: string, type: number): string | number | boolean {
  if (type === BOOLEAN) return text === '1' || /^(true|yes)$/i.test(text);
  const number = Number(text);
  return (type === INTEGER || type === REAL) && text !== '' && Number.isFinite(number) ? number : text;
}

// {\*\docvar {name}{value}}
export function variable(reader: Reader, variables: Record<string, string>): Destination {
  const parts: string[] = [];
  return {
    word: () => false,
    open: () => ({
      ...capture((text) => { parts.push(text); }),
      word(name) {
        const value = name === 'par' ? '\r\n' : name === 'line' ? '\v' : entryOf(CHARACTERS, name);
        if (value === undefined) return false;
        reader.characters(value);
        return true;
      },
    }),
    close: () => { if (parts[0]) setEntry(variables, parts[0], parts[1] ?? ''); },
  };
}
