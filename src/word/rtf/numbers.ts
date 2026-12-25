// The tables of a file that is being written: fonts, colors, authors, and the numbers of styles and lists. An entry gets its
// number when something first refers to it, so the tables are written last and put before the text.
import { resolveColor, toHex, type Color, type ColorContext } from '../../core/color.ts';
import type { WordDocument } from '../model.ts';
import { styleSheet, themeFont } from '../resolve/index.ts';
import { charsetOfFont } from './charsets.ts';
import type { Slot, WriteContext } from './context.ts';
import { FAMILY_WORDS, roleWord, themeWord } from './header.ts';
import { escapeRtf } from './output.ts';
import { isAuto } from './values.ts';

const NONE = 222, FIRST_STYLE = 15;        // before it are those that every document has
const USUAL = { paragraph: 0, character: 10, table: 11, list: 12 } as const;
const SYMBOL = '\x02';                     // before the name of a font whose letters are symbols
const PITCH = { default: 0, fixed: 1, variable: 2 } as const;

export class Numbers implements WriteContext {
  readonly document: WordDocument;
  readonly styles = new Set<string>();     // that something refers to
  readonly lists = new Map<string, number>();
  usesTheme = false;
  readonly themed: boolean;
  readonly #context: ColorContext;
  readonly #colors = new Map<string, number>();
  readonly #fonts = new Map<string, number>();
  readonly #authors = new Map<string, number>([['Unknown', 0]]);
  readonly #styles = new Map<string, number>();

  // Without `themed`, colors and fonts of the theme are written as what they are.
  constructor(document: WordDocument, themed: boolean) {
    this.document = document;
    this.themed = themed;
    this.#context = styleSheet(document).colors;
    let next = FIRST_STYLE;
    for (const [id, { type, default: isDefault }] of Object.entries(document.styles)) {
      const usual = USUAL[type];
      this.#styles.set(id, isDefault && ![...this.#styles.values()].includes(usual) ? usual : next === NONE ? (next += 2) - 1 : next++);
    }
  }

  color(color: Color | undefined): number {
    if (!color || isAuto(color)) return 0;
    const name = 'theme' in color ? themeWord(color.theme) : undefined, changes = color.changes ?? [], [change, value = 1] = changes[0] ?? [];
    let entry = '';
    if (this.themed && name && (changes.length === 0 || (changes.length === 1 && (change === 'themeTint' || change === 'themeShade')))) {
      const level = Math.round(value * 255);
      entry = `\\${name}\\ctint${change === 'themeTint' ? level : 255}\\cshade${change === 'themeShade' ? level : 255}`;
      this.usesTheme = true;
    }
    const [red, green, blue] = resolveColor(color, this.#context);
    return numberOf(this.#colors, `${entry}\\red${Math.round(red)}\\green${Math.round(green)}\\blue${Math.round(blue)};`, 1);
  }

  // As a drawing has it: 0xBBGGRR.
  colorNumber = (color: Color): number => {
    const hex = parseInt(toHex(resolveColor(color, this.#context)), 16);
    return ((hex & 0xff) << 16) | (hex & 0xff00) | (hex >> 16);
  };
  get colors(): ColorContext { return this.#context; }

  font(name: string, slot: Slot = 'latin'): number {
    const isRole = name.startsWith('+');
    if (!isRole || this.themed) {
      if (isRole) this.usesTheme = true;
      return numberOf(this.#fonts, isRole ? `${name} ${slot}` : slot === 'symbol' ? SYMBOL + name : name, 0);
    }
    return numberOf(this.#fonts, themeFont(name, this.document) ?? 'Times New Roman', 0);
  }

  // Its number, and those of what it is based on are needed too.
  style(id: string): number | undefined {
    const number = this.#styles.get(id);
    if (number === undefined || this.styles.has(id)) return number;
    this.styles.add(id);
    const { basedOn, next, linked } = this.document.styles[id]!;
    for (const other of [basedOn, next, linked]) if (other !== undefined) this.style(other);
    return number;
  }

  // The same number again if it can be one of RTF's.
  list(id: string): number | undefined {
    if (!this.document.lists[id]) return undefined;
    let number = this.lists.get(id);
    if (number === undefined) {
      const taken = new Set(this.lists.values()), own = /^[1-9]\d{0,3}$/.test(id) ? Number(id) : 0;
      for (number = own || 1; taken.has(number) || (number !== own && this.document.lists[number]); number++);
      this.lists.set(id, number);
    }
    return number;
  }

  author(name: string | undefined): number { return name ? numberOf(this.#authors, name, 0) : 0; }

  // ---- the tables ----

  fontTable(): string {
    if (!this.#fonts.size) this.font('Times New Roman');
    const entries = [...this.#fonts].map(([key, number]) => {
      const [role = '', slot = ''] = key.startsWith('+') ? key.split(' ') : [], isSymbol = key.startsWith(SYMBOL), name = role ? themeFont(role, this.document) ?? 'Times New Roman' : isSymbol ? key.slice(1) : key;
      const { family, pitch, panose, alternative, charset } = this.document.fonts?.[name] ?? {}, own = charset === undefined ? NaN : parseInt(charset, 16);
      return `{${role ? `\\${roleWord(role, slot as Slot)}` : ''}\\f${number}\\${FAMILY_WORDS[family ?? 'auto']}\\fcharset${isSymbol ? 2 : own > 1 ? own : charsetOfFont(name)}${pitch ? `\\fprq${PITCH[pitch]}` : ''}`
        + `${panose ? `{\\*\\panose ${panose}}` : ' '}${escapeRtf(name.replaceAll(';', ','))}${alternative ? `{\\*\\falt ${escapeRtf(alternative)}}` : ''};}`;
    });
    return `{\\fonttbl${entries.join('\n')}}`;
  }
  colorTable(): string { return `{\\colortbl;${[...this.#colors.keys()].join('')}}`; }
  authorTable(): string { return this.#authors.size > 1 ? `{\\*\\revtbl${[...this.#authors.keys()].map((name) => `{${escapeRtf(name)};}`).join('')}}` : ''; }
}

function numberOf(table: Map<string, number>, key: string, first: number): number {
  let number = table.get(key);
  if (number === undefined) table.set(key, (number = table.size + first));
  return number;
}
