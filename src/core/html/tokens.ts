// HTML's text cut into tags, text and comments, the way browsers do it (§13.2.5 of the standard): nothing is an error.
import { setEntry } from '../entries.ts';
import { entity, oldEntity } from './entities.ts';

export interface HtmlHandler {
  // Says whether what follows is to be read as text up to the tag that ends it.
  open(name: string, attributes: Record<string, string>, selfClosing: boolean): 'raw' | 'escapable' | undefined;
  close(name: string): void;
  text(text: string): void;
  comment?(text: string): void;
  doctype?(text: string): void;
  readonly foreign?: boolean;              // in SVG or MathML, where names keep their case and there are CDATA sections
}

// A name, then what comes before the next one: = and a value in quotes or without, or nothing.
const ATTRIBUTE = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)?))?/y;
const TAG_NAME = /[a-z][^\s/>]*/iy;

export function scanHtml(source: string, handler: HtmlHandler): void {
  source = source.replace(/\r\n?/g, '\n').replaceAll('\0', '');
  const length = source.length;
  let at = 0;
  while (at < length) {
    let open = source.indexOf('<', at);
    // A < that begins no tag is text.
    while (open >= 0 && !/[a-z/!?]/i.test(source.charAt(open + 1))) open = source.indexOf('<', open + 1);
    if (open < 0) open = length;
    if (open > at) handler.text(decodeEntities(source.slice(at, open)));
    if (open >= length) return;

    const next = source[open + 1]!;
    if (next === '!' || next === '?') {
      at = markup(source, open, handler);
      continue;
    }
    const closing = next === '/';
    TAG_NAME.lastIndex = open + (closing ? 2 : 1);
    const written = TAG_NAME.exec(source)?.[0], name = handler.foreign ? written : written?.toLowerCase();
    if (!name) { // </3 is a comment, </> nothing at all, and </ at the very end text
      const end = source.indexOf('>', open);
      if (end < 0 && open + 2 >= length) handler.text('</');
      at = end < 0 ? length : end + 1;
      continue;
    }
    at = TAG_NAME.lastIndex;
    const attributes: Record<string, string> = {}, caseMatters = handler.foreign || name === 'svg';
    for (;;) {
      ATTRIBUTE.lastIndex = at;
      const match = ATTRIBUTE.exec(source);
      if (!match) break;
      at = ATTRIBUTE.lastIndex;
      const [, key, double, single, bare] = match, attribute = caseMatters ? key! : key!.toLowerCase();
      if (!(Object.hasOwn(attributes, attribute))) setEntry(attributes, attribute, decodeEntities(double ?? single ?? bare ?? '', true));
      const after = source[at];
      if ((after === '"' || after === "'") && source.slice(match.index, at).trimEnd().endsWith('=')) return; // a quote that never closes: what follows is lost, as in browsers
    }
    const end = source.indexOf('>', at);
    if (end < 0) return;
    const selfClosing = source[end - 1] === '/' && end > at;
    at = end + 1;
    if (closing) {
      handler.close(name);
      continue;
    }
    const kind = handler.open(name, attributes, selfClosing);
    if (!kind) continue;
    const ending = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
    ending.lastIndex = at;
    const stop = ending.exec(source)?.index ?? length;
    const text = source.slice(at, stop);
    if (text) handler.text(kind === 'escapable' ? decodeEntities(text) : text);
    at = stop;
  }
}

function markup(source: string, open: number, handler: HtmlHandler): number {
  if (source.startsWith('<!--', open)) {
    const empty = /^-?>/.exec(source.slice(open + 4, open + 6));
    if (empty) return open + 4 + empty[0].length;
    const end = /--!?>/g;
    end.lastIndex = open + 4;
    const match = end.exec(source);
    handler.comment?.(source.slice(open + 4, match?.index ?? source.length));
    return match ? end.lastIndex : source.length;
  }
  if (handler.foreign && source.startsWith('<![CDATA[', open)) {
    const end = source.indexOf(']]>', open);
    handler.text(source.slice(open + 9, end < 0 ? source.length : end));
    return end < 0 ? source.length : end + 3;
  }
  const end = source.indexOf('>', open), text = source.slice(open + 2, end < 0 ? source.length : end);
  if (/^doctype/i.test(text)) handler.doctype?.(text.slice(7).trim());
  else handler.comment?.(text);
  return end < 0 ? source.length : end + 1;
}

// ---- characters by name and number ----

const REFERENCE = /&(?:#(?:x([0-9a-f]+)|(\d+));?|([a-z][a-z0-9]*)(;?))/gi;

// In an attribute, a name without a semicolon before a letter, a digit or = is not one: ?a=1&copy=2
export function decodeEntities(text: string, inAttribute = false): string {
  if (!text.includes('&')) return text;
  return text.replace(REFERENCE, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined, semicolon: string, offset: number) => {
    if (name === undefined) return characterOf(hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal!, 10));
    if (semicolon) {
      const found = entity(name);
      if (found) return found;
    }
    if (inAttribute && (semicolon || !oldEntity(name) || text[offset + whole.length] === '=')) return whole;
    // The longest beginning that is one of the old names, which go without a semicolon.
    for (let length = Math.min(name.length, 6); length > 1; length--) {
      const found = oldEntity(name.slice(0, length));
      if (found) return found + whole.slice(1 + length);
    }
    return whole;
  });
}

// Numbers from 128 to 159 mean Windows' characters, whatever Unicode says.
const WINDOWS = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

function characterOf(code: number): string {
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return '\ufffd';
  return code >= 128 && code < 160 ? WINDOWS[code - 128]! : String.fromCodePoint(code);
}
