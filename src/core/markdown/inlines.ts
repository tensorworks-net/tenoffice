// What is in a line of Markdown, as HTML: emphasis, links, pictures, code, by the CommonMark specification 0.31, with
// GitHub's strikethrough, plain addresses as links, and notes.
import { decodeEntities } from '../html/tokens.ts';
import { CLOSE_TAG, OPEN_TAG, type Reference } from './blocks.ts';

export interface InlineOptions {
  readonly github: boolean;
  readonly math: boolean;
  readonly references: ReadonlyMap<string, Reference>;
  note(name: string): string | undefined;  // the HTML that calls a note, if there is one of that name
}

// A piece of the line. Marks of emphasis lose letters as they find each other, and get tags instead.
interface Part {
  text: string;                            // as it is to be read, not HTML yet
  html?: string;                           // instead of it
  before: string;                          // tags that end here, before the text
  after: string;                           // tags that begin here
  address?: boolean;                       // a link that is only one because it looks like an address
  readonly isMark?: true;                  // text after it does not become part of it
}
interface Mark {
  readonly letter: string;
  readonly part: Part;
  readonly length: number;                 // as it was written
  readonly opens: boolean;
  readonly closes: boolean;
}
interface Bracket {
  readonly part: number;                   // its place among them
  readonly at: number;                     // behind it, in the text
  readonly marks: number;                  // how many marks there were before
  readonly isImage: boolean;
  isActive: boolean;                       // links are in no links
}

const PUNCTUATION = /[!-/:-@[-`{-~]/, UNICODE_PUNCTUATION = /[\p{P}\p{S}]/u;
const ENTITY = /&(?:#[xX][\da-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z\d]*);/y;
const TAG = new RegExp(`${OPEN_TAG}|${CLOSE_TAG}|<!-->|<!--->|<!--[^]*?-->|<\\?[^]*?\\?>|<![a-zA-Z][^>]*>|<!\\[CDATA\\[[^]*?\\]\\]>`, 'y');
const ADDRESS = /<(?:([a-zA-Z][a-zA-Z\d+.-]{1,31}:[^\s<>\0-\x1f]*)|([\w.!#$%&'*+/=?^`{|}~-]+@[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?(?:\.[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?)*))>/y;
const PLAIN_ADDRESS = /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<]+/y, DOMAIN = /^(?:[a-z]+:\/\/)?(?:[\w-]+\.)*[\w-]+(?:\.[a-zA-Z\d-]+)+|^[a-z]+:\/\/localhost/i, MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?![\w-])/y;
const SPECIAL = /[\\`*_[\]!&<\n~:w@hf$]/g;

export const escapeText = (text: string): string => text.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
// Percent signs for all that an address may not have in it, but for those that are there already.
export const escapeUrl = (url: string): string => escapeText(url.replace(/%(?![\da-fA-F]{2})|[^\w;/?:@&=+$,\-.!~*'()#%]/gu, (c) => { try { return encodeURIComponent(c); } catch { return '%EF%BF%BD'; } }));
export const unescape = (text: string): string => text.replace(/\\([!-/:-@[-`{-~])|&(?:#[xX][\da-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z\d]*);/g, (found, letter: string | undefined) => letter ?? decodeEntity(found));
const decodeEntity = (entity: string): string => (/^&#(?:0+|x0+);$/i.test(entity) ? '\ufffd' : decodeEntities(entity));

// A formula in LaTeX, for MathJax and its like to show.
export const formula = (latex: string, isDisplay: boolean): string => `<span class="math ${isDisplay ? 'display' : 'inline'}">${isDisplay ? '\\[' : '\\('}${escapeText(latex.trim())}${isDisplay ? '\\]' : '\\)'}</span>`;

// What two spellings of a name have in common.
export const nameOf = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();

export function parseInlines(text: string, options: InlineOptions): string {
  return new InlineParser(text, options).parse().map(({ before, html, text, after }) => before + (html ?? escapeText(text)) + after).join('');
}

class InlineParser {
  readonly #text: string;
  readonly #options: InlineOptions;
  readonly #parts: Part[] = [];
  readonly #marks: Mark[] = [];
  readonly #brackets: Bracket[] = [];
  #at = 0;
  #ticks: Map<number, number> | undefined; // where the last run of so many backticks is
  readonly #never = new Set<string>();     // ends that are not in the rest of the text
  #formulaEnd = -1;

  constructor(text: string, options: InlineOptions) {
    [this.#text, this.#options] = [text, options];
  }

  parse(): readonly Part[] {
    const text = this.#text;
    while (this.#at < text.length) {
      SPECIAL.lastIndex = this.#at;
      const next = SPECIAL.exec(text)?.index ?? text.length;
      let end = next;
      if (text[next] === '\n') while (end > this.#at && text[end - 1] === ' ') end--;
      if (end > this.#at) this.#add(text.slice(this.#at, end));
      this.#at = next;
      if (next < text.length && !this.#special(text[next]!)) { this.#add(text[next]!); this.#at++; }
    }
    this.#emphasize(0);
    return this.#parts;
  }

  // Text goes to the text before.
  #add(text: string): void {
    const last = this.#parts.at(-1);
    if (last && last.html === undefined && !last.isMark) last.text += text;
    else this.#parts.push({ text, before: '', after: '' });
  }
  #html(html: string, text = ''): Part { const part: Part = { text, html, before: '', after: '' }; this.#parts.push(part); return part; }

  // Whether it was more than a letter.
  #special(letter: string): boolean {
    const text = this.#text, { github } = this.#options;
    switch (letter) {
      case '\n': return this.#lineEnd();
      case '\\': {
        const next = text[this.#at + 1];
        if (next === '\n') { this.#html('<br />\n', '\n'); this.#at += 2; this.#skipSpaces(); return true; }
        if (next === undefined || !PUNCTUATION.test(next)) return false;
        this.#add(next);
        this.#at += 2;
        return true;
      }
      case '`': return this.#code();
      case '*': case '_': this.#run(letter); return true;
      case '~': if (github) this.#run(letter); return github;
      case '[': return this.#bracket(false);
      case '!': return text[this.#at + 1] === '[' && this.#bracket(true);
      case ']': return this.#closeBracket();
      case '&': {
        ENTITY.lastIndex = this.#at;
        const entity = ENTITY.exec(text)?.[0], decoded = entity === undefined ? undefined : decodeEntity(entity);
        if (entity === undefined || decoded === entity) return false;
        this.#add(decoded!);
        this.#at += entity.length;
        return true;
      }
      case '<': return this.#angle();
      case '$': return this.#options.math && this.#formula();
      default: return github && this.#address(letter);
    }
  }
  #skipSpaces(): void { while (this.#text[this.#at] === ' ' || this.#text[this.#at] === '\t') this.#at++; }

  // Two spaces before it make a line break of it.
  #lineEnd(): boolean {
    if (this.#at >= 2 && this.#text.startsWith('  ', this.#at - 2)) this.#html('<br />\n', '\n');
    else this.#add('\n');
    this.#at++;
    this.#skipSpaces();
    return true;
  }

  // ---- code, tags and addresses ----

  #code(): boolean {
    const text = this.#text, ticks = /`+/y;
    ticks.lastIndex = this.#at;
    const { length } = ticks.exec(text)![0], from = this.#at + length;
    if (!this.#ticks) { this.#ticks = new Map(); for (const { 0: run, index } of text.matchAll(/`+/g)) this.#ticks.set(run.length, index); }
    if ((this.#ticks.get(length) ?? -1) < from) { this.#add('`'.repeat(length)); this.#at = from; return true; }
    const run = /`+/g;
    run.lastIndex = from;
    for (let end = run.exec(text); end; end = run.exec(text)) {
      if (end[0].length !== length) continue;
      const inner = text.slice(from, end.index).replace(/\n/g, ' '), code = /^ +[^ ].* $/.test(inner) ? inner.slice(1, -1) : inner;
      this.#html(`<code>${escapeText(code)}</code>`, code);
      this.#at = end.index + length;
      return true;
    }
    return false;
  }

  // '$x$', with the marks right beside the formula and not in a word, so that prices are none, '$`x`$', and '$$x$$'.
  #formula(): boolean {
    const text = this.#text, from = this.#at, isDisplay = text[from + 1] === '$', isQuoted = !isDisplay && text[from + 1] === '`', mark = isDisplay ? '$$' : isQuoted ? '`$' : '$', start = from + (isDisplay || isQuoted ? 2 : 1);
    if (!isDisplay && !isQuoted && (/^(?:\s|$)/.test(text.slice(start, start + 1)) || /[\p{L}\p{N}$]/u.test(text[from - 1] ?? ''))) return false;
    if (this.#never.has(mark)) return false;
    const end = isDisplay || isQuoted ? text.indexOf(mark, start + 1) : this.#endOfFormula(start + 1);
    if (end < 0) { this.#never.add(mark); return false; }
    if (mark === '$' && end - start > MOST_FORMULA) return false;
    const latex = text.slice(start, end);
    if (!latex.trim()) return false;
    this.#html(formula(latex, isDisplay), latex);
    this.#at = end + mark.length;
    return true;
  }

  // The next '$' that can end a formula. It is the same for all that begin before it, and looked for once.
  #endOfFormula(from: number): number {
    const text = this.#text;
    if (this.#formulaEnd < from) {
      this.#formulaEnd = text.indexOf('$', from);
      while (this.#formulaEnd >= 0 && (/[\s\\]/.test(text[this.#formulaEnd - 1]!) || /[\p{L}\p{N}$]/u.test(text[this.#formulaEnd + 1] ?? ''))) {
        this.#formulaEnd = text.indexOf('$', this.#formulaEnd + 1);
      }
    }
    return this.#formulaEnd;
  }

  #angle(): boolean {
    const text = this.#text, from = this.#at;
    ADDRESS.lastIndex = TAG.lastIndex = from;
    const address = ADDRESS.exec(text);
    if (address) {
      const [whole, url, mail] = address, shown = url ?? mail!;
      this.#html(`<a href="${escapeUrl(url ?? `mailto:${mail}`)}">${escapeText(shown)}</a>`, shown);
      this.#at += whole.length;
      return true;
    }
    // Looking for an end that is not there takes time only once.
    const end = text.startsWith('<!--', from) ? '-->' : text.startsWith('<?', from) ? '?>' : text.startsWith('<![CDATA[', from) ? ']]>' : undefined;
    if (end !== undefined) {
      if (this.#never.has(end)) return false;
      if (text.indexOf(end, from) < 0) { this.#never.add(end); return false; }
    }
    const tag = TAG.exec(text)?.[0];
    if (!tag) return false;
    this.#html(this.#options.github ? harmless(tag) : tag);
    this.#at += tag.length;
    return true;
  }

  // GitHub: what looks like an address is a link, without what ends a sentence.
  #address(letter: string): boolean {
    const text = this.#text, before = text[this.#at - 1];
    if (letter === '@') return this.#mail();
    if (this.#brackets.length > 0 || letter === ':' || (before !== undefined && !/[\s*_~(]/.test(before))) return false;
    PLAIN_ADDRESS.lastIndex = this.#at;
    let found = PLAIN_ADDRESS.exec(text)?.[0];
    if (!found || !DOMAIN.test(found)) return false;
    const { 0: domain } = DOMAIN.exec(found)!;
    if (/_[^.]*(?:\.[^.]*)?$/.test(domain)) return false;
    for (;;) {
      const shorter: string = found.replace(/&[a-zA-Z\d]{1,99};$|(?<![?!.,:*_~'"])[?!.,:*_~'"]+$/, '');
      const next: string = shorter.endsWith(')') && count(shorter, ')') > count(shorter, '(') ? shorter.slice(0, -1) : shorter;
      if (next === found) break;
      found = next;
    }
    this.#link(found, /^www/i.test(found) ? `http://${found}` : found);
    this.#at += found.length;
    return true;
  }
  #mail(): boolean {
    let from = this.#at;
    while (from > 0 && /[\w.+-]/.test(this.#text[from - 1]!)) from--;
    MAIL.lastIndex = from;
    const name = this.#text.slice(from, this.#at), mail = name && MAIL.exec(this.#text)?.[0];
    if (!mail || /[-_]$/.test(mail)) return false;
    // The name has been read as text already, and its underscores as marks.
    let left = name.length, first = this.#parts.length;
    while (left > 0) { const part = this.#parts[--first]; if (!part || part.html !== undefined) return false; left -= part.text.length; }
    const [part, ...others] = this.#parts.splice(first), kept = part!.text.slice(0, -left || undefined);
    while (others.some((other) => other === this.#marks.at(-1)?.part) || (left === 0 && this.#marks.at(-1)?.part === part)) this.#marks.pop();
    if (left) this.#parts.push({ ...part!, text: kept });
    this.#link(mail, `mailto:${mail}`);
    this.#at += mail.length - name.length;
    return true;
  }
  #link(text: string, url: string): void { this.#html(`<a href="${escapeUrl(url)}">${escapeText(text)}</a>`, text).address = true; }

  // ---- links and pictures ----

  #bracket(isImage: boolean): boolean {
    if (!isImage && this.#options.github && this.#text[this.#at + 1] === '^') {
      const [whole, name] = /^\[\^([^\s\]]+)\]/.exec(this.#text.slice(this.#at, this.#at + 1000)) ?? [], html = name === undefined ? undefined : this.#options.note(name);
      if (html !== undefined) { this.#html(html); this.#at += whole!.length; return true; }
    }
    const text = isImage ? '![' : '[';
    this.#at += text.length;
    this.#brackets.push({ part: this.#parts.length, at: this.#at, marks: this.#marks.length, isImage, isActive: true });
    this.#parts.push({ text, before: '', after: '', isMark: true });
    return true;
  }

  #closeBracket(): boolean {
    const opener = this.#brackets.pop();
    if (!opener) return false;
    const target = opener.isActive ? this.#inlineTarget(this.#at + 1) ?? this.#reference(opener) : undefined;
    if (!target) return false;
    const { url, title, end } = target, said = title === undefined ? '' : ` title="${escapeText(title)}"`;
    this.#emphasize(opener.marks);
    if (opener.isImage) {
      const alt = this.#parts.splice(opener.part).slice(1).map(({ text }) => text).join('');
      this.#html(`<img src="${escapeUrl(url)}" alt="${escapeText(alt)}"${said} />`, alt);
    } else {
      const part = this.#parts[opener.part]!;
      Object.assign(part, { text: '', html: `<a href="${escapeUrl(url)}"${said}>` });
      for (const inner of this.#parts.slice(opener.part)) if (inner.address) delete inner.html;
      this.#html('</a>');
      for (let i = this.#brackets.length - 1; i >= 0; i--) {
        const bracket = this.#brackets[i]!;
        if (bracket.isImage) continue;
        if (!bracket.isActive) break;      // and so are those before
        bracket.isActive = false;
      }
    }
    this.#at = end;
    return true;
  }

  // '(url "title")'
  #inlineTarget(at: number): (Reference & { readonly end: number }) | undefined {
    const text = this.#text;
    if (text[at] !== '(') return undefined;
    const space = /\s*/y, skip = (from: number): number => { space.lastIndex = from; space.exec(text); return space.lastIndex; };
    const from = skip(at + 1), url = readTarget(text, from), next = url ? skip(url.end) : from, title = url && next > url.end ? readTitle(text, next) : undefined, end = title ? skip(title.end) : next;
    return text[end] === ')' ? { url: url?.value ?? '', ...(title && { title: title.value }), end: end + 1 } : undefined;
  }

  // '[name]' behind it, or the text itself is the name.
  #reference({ at }: Bracket): (Reference & { readonly end: number }) | undefined {
    const { references } = this.#options;
    if (!references.size) return undefined;
    const label = readLabel(this.#text, this.#at + 1), own = this.#at - at > 999 ? '' : this.#text.slice(at, this.#at);
    const name = label && label.value ? label.value : /(?:^|[^\\])(?:\\\\)*[[\]]/.test(own) ? '' : own, found = name.trim() ? references.get(nameOf(name)) : undefined;
    return found && { ...found, end: label?.end ?? this.#at + 1 };
  }

  // ---- emphasis ----

  #run(letter: string): void {
    const text = this.#text, from = this.#at;
    while (text[this.#at] === letter) this.#at++;
    const length = this.#at - from, before = from ? String.fromCodePoint(text.codePointAt(from - 1 - Number(/[\udc00-\udfff]/.test(text[from - 1]!) && from > 1))!) : ' ', after = this.#at < text.length ? String.fromCodePoint(text.codePointAt(this.#at)!) : ' ';
    const isSpace = (c: string): boolean => /\s/.test(c), isSign = (c: string): boolean => UNICODE_PUNCTUATION.test(c);
    const opensLeft = !isSpace(after) && (!isSign(after) || isSpace(before) || isSign(before)), closesRight = !isSpace(before) && (!isSign(before) || isSpace(after) || isSign(after));
    const part: Part = { text: letter.repeat(length), before: '', after: '', isMark: true };
    this.#parts.push(part);
    if (letter === '~' && length > 2) return;
    this.#marks.push({
      letter, part, length, opens: letter === '_' ? opensLeft && (!closesRight || isSign(before)) : opensLeft, closes: letter === '_' ? closesRight && (!opensLeft || isSign(after)) : closesRight,
    });
  }

  // Pairs the marks from this one on, and forgets them.
  #emphasize(bottom: number): void {
    const marks = this.#marks.splice(bottom), open: Mark[] = [], lowest = new Map<string, number>(); // below which there is nothing to find
    for (const mark of marks) {
      const { letter, part, length, closes, opens } = mark, key = `${letter}${opens}${length % 3}`;
      while (closes && part.text) {
        let i = open.length - 1;
        const floor = lowest.get(key) ?? 0;
        for (; i >= floor; i--) {
          const other = open[i]!;
          if (other.letter !== letter) continue;
          if (letter === '~' ? other.part.text.length === part.text.length : !((opens || other.closes) && (length + other.length) % 3 === 0 && (length % 3 || other.length % 3))) break;
        }
        if (i < floor) { lowest.set(key, open.length); break; }
        const other = open[i]!, count = letter === '~' ? part.text.length : part.text.length >= 2 && other.part.text.length >= 2 ? 2 : 1, tag = letter === '~' ? 'del' : count === 2 ? 'strong' : 'em';
        other.part.text = other.part.text.slice(count);
        part.text = part.text.slice(count);
        other.part.after = `<${tag}>${other.part.after}`;
        part.before += `</${tag}>`;
        open.length = other.part.text ? i + 1 : i;
        for (const [name, from] of lowest) if (from > open.length) lowest.set(name, open.length);
      }
      if (opens && part.text) open.push(mark);
    }
  }
}
const MOST_FORMULA = 2000;                 // letters

// Elements that would make text of all that follows, or that nobody wants from a text, GitHub shows as text.
export const harmless = (html: string): string => html.replace(/<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?:[\s/>]|$))/gi, '&lt;');
const count = (text: string, letter: string): number => text.split(letter).length - 1;

// ---- the pieces of links ----

interface Read { readonly value: string; readonly end: number }

export function readTarget(text: string, from: number): Read | undefined {
  if (text[from] === '<') {
    const bracketed = /<((?:\\[^\n]|[^\\<>\n])*)>/y;
    bracketed.lastIndex = from;
    const found = bracketed.exec(text);
    return found ? { value: unescape(found[1]!), end: from + found[0].length } : undefined;
  }
  const plain = /[^\\()\0-\x20\x7f]*/y;    // a picture is megabytes of it
  let depth = 0, at = from;
  for (; at < text.length; at++) {
    plain.lastIndex = at;
    plain.test(text);
    at = plain.lastIndex;
    const letter = text[at];
    if (letter === '\\') { if (PUNCTUATION.test(text[at + 1] ?? '')) at++; } else if (letter === '(') { if (++depth > 32) return undefined; } else if (letter !== ')' || !depth--) break;
  }
  return depth > 0 || at === from ? undefined : { value: unescape(text.slice(from, at)), end: at };
}

export function readTitle(text: string, from: number): Read | undefined {
  const quoted = /"((?:\\[^]|[^\\"])*)"|'((?:\\[^]|[^\\'])*)'|\(((?:\\[^]|[^\\()])*)\)/y;
  quoted.lastIndex = from;
  const found = quoted.exec(text), value = found && (found[1] ?? found[2] ?? found[3])!;
  return found && value !== null && !/\n[ \t]*\n/.test(value) ? { value: unescape(value), end: from + found[0].length } : undefined;
}

export function readLabel(text: string, from: number): Read | undefined {
  const label = /\[((?:\\[^]|[^\\[\]]){0,999})\]/y;
  label.lastIndex = from;
  const found = label.exec(text);
  return found ? { value: found[1]!, end: from + found[0].length } : undefined;
}
