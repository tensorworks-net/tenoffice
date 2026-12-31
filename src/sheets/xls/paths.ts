// Addresses of other workbooks as BIFF has them: folders are divided by character 3, and what it begins with has a
// character of its own (VirtualPath). In the model they are as in xlsx: 'Other.xls', '../Other.xls',
// 'file:///C:\Data\Other.xls'.
import type { ExternalBook } from '../model.ts';

export interface OtherBook {
  readonly target: string;
  readonly base?: ExternalBook['base'];
  readonly sheet?: string;                 // before Excel 97 the sheet is with the address: 'C:\[Other.xls]Sheet1'
}

const ENCODED = 1, FOLDER = 3;
const VOLUME = 1, ROOT = 2, UP = 4, ADDRESS = 5, STARTUP = 6;
const FOLDERS = ['xlStartup', 'xlAlternateStartup', 'xlLibrary'] as const;

export function readPath(text: string): OtherBook {
  let at = 0, path = '', isLocal = false, base: ExternalBook['base'];
  if (text.charCodeAt(0) === ENCODED) {
    const kind = text.charCodeAt(1);
    if (kind === ADDRESS) return splitSheet(text.slice(3));
    if (kind === VOLUME) {
      path = text[2] === '@' ? '\\\\' : `${text[2]}:\\`;
      isLocal = true;
      at = 3;
    } else {
      base = FOLDERS[kind - STARTUP];
      at = kind === ROOT || base ? 2 : 1;
    }
    if (kind === ROOT) path = '\\';
  }
  for (; at < text.length; at++) {
    const code = text.charCodeAt(at);
    path += code === FOLDER ? '\\' : code === UP ? '..\\' : code < 0x20 ? '' : text[at];
  }
  const { target, sheet } = splitSheet(path);
  // Some producers mark a bare host as UNC, without a share (tdf#171084).
  const hostOnly = target.startsWith('\\\\') && target.length > 2 && !target.includes('\\', 2);
  const address = hostOnly ? 'file://' + target.slice(2)
    : isLocal || target.startsWith('\\') ? `file:///${target}` : target.replaceAll('\\', '/');
  return { target: address.replace(/[ %#]/g, encodeURIComponent), ...(base && { base }), ...(sheet !== undefined && { sheet }) };
}

function splitSheet(path: string): OtherBook {
  const m = /^(.*)\[([^[\]]*)\](.*)$/s.exec(path);
  return m ? { target: m[1]! + m[2]!, sheet: m[3]! } : { target: path };
}

// The same the other way, for Excel 97 and later.
export function writePath(target: string, sheet?: string, base?: ExternalBook['base']): string {
  if (/^(?:https?|ftp):/i.test(target)) return `\x01\x05${String.fromCharCode(Math.min(target.length, 255))}${target}`;
  let path = target.replace(/%(?:20|25|23)/g, decodeURIComponent).replace(/^file:\/{2,3}(?=[A-Za-z]:|\\|\/\/)/i, '')
    .replace(/^file:/i, '').replaceAll('/', '\\');
  let start = '\x01';
  const volume = /^([A-Za-z]):\\/.exec(path);
  const folder = base ? FOLDERS.indexOf(base) : -1;
  if (folder >= 0) start += String.fromCharCode(STARTUP + folder);
  else if (volume) {
    start += `\x01${volume[1]}`;
    path = path.slice(3);
  } else if (path.startsWith('\\\\')) {
    start += '\x01@';
    path = path.replace(/^\\+/, '');
  } else if (path.startsWith('\\')) {
    start += '\x02';
    path = path.slice(1);
  }
  if (sheet !== undefined) path = path.replace(/[^\\]*$/, (name) => `[${name}]${sheet}`);
  return start
    + path.replace(/(^|\\)(?:\.\.\\)+/g,
      (ups) => (ups.startsWith('\\') ? '\x03' : '') + '\x04'.repeat(ups.split('..').length - 1))
      .replaceAll('\\', '\x03');
}

// Whether a link is to another program (DDE, OLE): 'Excel' and what it should open, divided by character 3.
export const programLink = (text: string): readonly [program: string, topic: string] | undefined => {
  const at = text.indexOf('\x03');
  return at > 0 && text.charCodeAt(0) >= 0x20 ? [text.slice(0, at), text.slice(at + 1)] : undefined;
};
