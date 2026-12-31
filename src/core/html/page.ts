// A page as it comes: an HTML file, the clipboard's HTML, or an MHT archive, which is a mail message with the page and
// its pictures as attachments (RFC 2557).
import { fromBase64 } from '../base64.ts';
import { append } from '../lists.ts';
import { byMark, decode, decodeFile } from '../package/encoding.ts';
import { hasBoxes, withBoxes } from './boxes.ts';
import { parsePage, type HtmlElement } from './parse.ts';

export interface Resource {
  readonly type: string;                   // 'image/png'
  readonly data: Uint8Array;
}

export interface HtmlPage {
  readonly root: HtmlElement;
  readonly quirks: boolean;                // shown the old way, see QUIRKS in style.ts
  readonly resource: (url: string) => Resource | undefined; // what came with it: `data:` and `cid:` addresses, parts of an archive
  readonly subpage?: (url: string) => HtmlPage | undefined; // another page in this archive, with its own charset and location
}

// `conditions` are those of Word's conditional comments, `<!--[if supportFields]>…<![endif]-->`, whose contents are wanted.
// `skip` omits the contents of open ones, such as Excel's extra row of widths in `<![if supportMisalignedColumns]>`.
export function openPage(source: string | Uint8Array, conditions: readonly string[] = [], skip: readonly string[] = []): HtmlPage {
  const byName = new Map<string, Part>();
  const open = (text: string, base?: string): HtmlPage => {
    if (conditions.length) text = withConditions(text, conditions, true);
    if (skip.length) text = withConditions(text, skip, false);
    return pageOf(text, byName, base, open);
  };
  if (typeof source === 'string') return open(source);
  const head = String.fromCharCode(...source.subarray(0, 2000));
  if (isMessage(head)) {
    const parts = readMessage(source);
    const page = parts.find(({ type }) => type === 'text/html') ?? parts.find(({ type }) => type.startsWith('text/'));
    if (page) {
      for (const part of parts) {
        if (part.id) byName.set(`cid:${part.id.toLowerCase()}`, part);
        if (part.location) byName.set(absolute(part.location), part);
      }
      return open(decodeHtml(page.data, page.charset), page.location && absolute(page.location));
    }
  }
  return open(decodeHtml(source));
}

function withConditions(text: string, conditions: readonly string[], include: boolean): string {
  const opening = new RegExp(`<!${include ? '--' : ''}\\[if (?:${conditions.join('|')})\\]>`, 'gi'),
    closing = include ? '<![endif]-->' : '<![endif]>';
  let result = '', from = 0;
  for (let found = opening.exec(text); found; found = opening.exec(text)) {
    const start = opening.lastIndex, end = text.indexOf(closing, start);
    if (end < 0) break;
    result += text.slice(from, found.index) + (include ? text.slice(start, end) : '');
    from = opening.lastIndex = end + closing.length;
  }
  return result + text.slice(from);
}

// A mail or an archive begins with headers, one of which says so. A line with a space before it goes on with the last.
function isMessage(head: string): boolean {
  for (const line of head.trimStart().split('\n')) {
    if (/^(?:mime-version|content-type):/i.test(line)) return true;
    if (!/^(?:[\w-]+:|[ \t])/.test(line)) return false;
  }
  return false;
}

function pageOf(text: string, byName: ReadonlyMap<string, Part>, base: string | undefined, open: (text: string, base?: string) => HtmlPage): HtmlPage {
  // The clipboard of Windows puts some lines before the page that say where it begins.
  const { root, quirks } = parsePage(/^Version:\d/.test(text) ? text.slice(Math.max(0, text.indexOf('<'))) : text);
  // URLs are keys in this archive only. Never visit even an absolute address.
  const find = (url: string): Part | undefined => byName.get(absolute(url, base)) ?? byName.get(absolute(url));
  return {
    root: hasBoxes(text) ? withBoxes(root) : root,
    // A piece on the clipboard has no doctype either, whatever the page had that it was taken from.
    quirks: quirks && /<(?:html|head|body)\b/i.test(text) && !text.includes('<!--StartFragment'),
    resource(url) {
      if (/^data:/i.test(url)) return readDataUrl(url);
      return byName.size ? find(url) : undefined;
    },
    ...(byName.size && {
      subpage(url: string) {
        const part = find(url);
        return part?.type === 'text/html' ? open(decodeHtml(part.data, part.charset), part.location ? absolute(part.location) : base) : undefined;
      },
    }),
  };
}

const plain = (url: string): string => { try { return decodeURI(url); } catch { return url; } };
const absolute = (url: string, base = 'archive:/'): string => { try { return plain(new URL(url, base).href).toLowerCase(); } catch { return plain(url).toLowerCase(); } };

// By its mark, what the archive says, its own `meta`, or what it looks like.
function decodeHtml(data: Uint8Array, charset?: string): string {
  const marked = byMark(data);
  if (marked) return decode(data, marked);
  const head = String.fromCharCode(...data.subarray(0, 4096));
  const declared = charset ?? /<meta[^<>]*charset\s*=\s*["']?([\w:.-]+)/i.exec(head)?.[1] ?? /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)/i.exec(head)?.[1];
  // UTF-16 cannot be declared in ASCII, and what is called Latin-1 is Windows'; TextDecoder knows the latter.
  return declared && !/^utf-?(?:16|8)|^unicode/i.test(declared) ? decode(data, declared) : decodeFile(data).text;
}

export function readDataUrl(url: string): Resource | undefined {
  const comma = url.indexOf(',');
  if (comma < 0) return undefined;
  const [type = '', ...options] = url.slice(5, comma).split(';').map((part) => part.trim().toLowerCase());
  const body = plainBytes(url.slice(comma + 1));
  return { type: type || 'text/plain', data: options.includes('base64') ? fromBase64(new TextDecoder().decode(body)) : body };
}

function plainBytes(text: string): Uint8Array {
  if (!text.includes('%')) return new TextEncoder().encode(text);
  const bytes: number[] = [];
  for (const [piece, hex] of text.matchAll(/%([0-9a-f]{2})|[^%]+|%/gi)) {
    if (hex) bytes.push(Number.parseInt(hex, 16));
    else append(bytes, new TextEncoder().encode(piece));
  }
  return Uint8Array.from(bytes);
}

// ---- messages ----

interface Part extends Resource {
  readonly charset?: string;
  readonly location?: string;
  readonly id?: string;
}

function readMessage(data: Uint8Array): Part[] {
  let text = '';
  for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return [...readParts(text, 0)];
}

function* readParts(text: string, depth: number): Generator<Part> {
  const start = text.trimStart(), blank = /\r?\n[ \t]*\r?\n/.exec(start);
  const headers = headersOf(blank ? start.slice(0, blank.index) : start), body = blank ? start.slice(blank.index + blank[0].length) : '';
  const type = headers.get('content-type') ?? 'text/plain';
  const kind = type.split(';', 1)[0]!.trim().toLowerCase(), boundary = parameter(type, 'boundary');
  if (kind.startsWith('multipart/') && boundary) {
    if (depth < 8) for (const piece of piecesOf(body, boundary)) yield* readParts(piece, depth + 1);
    return;
  }
  const charset = parameter(type, 'charset'), location = headers.get('content-location'), id = headers.get('content-id')?.replace(/^<|>$/g, '');
  yield {
    type: kind,
    data: decodeBody(body, headers.get('content-transfer-encoding')?.trim().toLowerCase()),
    ...(charset && { charset }), ...(location && { location: plain(location.replace(/\s+/g, '')) }), ...(id && { id }),
  };
}

const headersOf = (text: string): Map<string, string> =>
  new Map(text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).flatMap((line) => {
    const colon = line.indexOf(':');
    return colon > 0 ? [[line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const] : [];
  }));

const parameter = (header: string, name: string): string | undefined => {
  const match = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(header);
  return match?.[1] ?? match?.[2];
};

function* piecesOf(body: string, boundary: string): Generator<string> {
  const mark = `--${boundary}`;
  for (let at = body.indexOf(mark); at >= 0; ) {
    const from = body.indexOf('\n', at), end = body.indexOf(mark, at + mark.length);
    if (body.startsWith('--', at + mark.length) || from < 0) return;
    yield body.slice(from + 1, end < 0 ? body.length : end).replace(/\r?\n$/, '');
    at = end;
  }
}

function decodeBody(body: string, encoding: string | undefined): Uint8Array {
  if (encoding === 'base64') return fromBase64(body.replace(/[^a-z0-9+/]/gi, ''));
  const text = encoding === 'quoted-printable'
    ? body.replace(/=[ \t]*\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    : body;
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}
