// The theme, which is in RTF as the package of Office's own theme files, in hexadecimal digits, and which of its colors
// text and background take. Word puts it at the end of a file, but it is needed from the start.
import { MediaReader, MediaWriter } from '../../core/drawing/ooxml/context.ts';
import { readColorMap, readTheme, writeColorMap, writeTheme } from '../../core/drawing/ooxml/theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import type { Media } from '../../core/document/document.ts';
import { Package } from '../../core/package/opc.ts';
import { parseXml, serialize } from '../../core/package/xml.ts';

const BACKSLASH = 0x5c, CLOSE = 0x7d;

// The data of {\*\themedata 504b03…}, wherever it is.
export function dataAfter(file: Uint8Array, word: string): Uint8Array<ArrayBuffer> | undefined {
  const codes = Array.from(word, (letter) => letter.charCodeAt(0)), [first, second] = codes as [number, number];
  for (let i = 0; i < file.length; i++) {
    if (file[i] !== BACKSLASH || file[i + 1] !== first || file[i + 2] !== second || file[i - 1] === BACKSLASH || !codes.every((code, k) => file[i + 1 + k] === code)) continue;
    const start = i + 1 + codes.length, end = file.indexOf(CLOSE, start), digits = new TextDecoder().decode(file.subarray(start, end < 0 ? file.length : end)).replace(/[^\da-f]+/gi, '');
    return Uint8Array.from({ length: digits.length >> 1 }, (_, at) => parseInt(digits.slice(at * 2, at * 2 + 2), 16));
  }
  return undefined;
}

const THEME_TYPE = 'application/vnd.openxmlformats-officedocument.theme+xml', MANAGER = '/theme/theme/themeManager.xml', THEME = '/theme/theme/theme1.xml';
const MANAGER_TYPE = 'application/vnd.openxmlformats-officedocument.themeManager+xml';

export function themeOf(data: Uint8Array): { readonly theme: Theme; readonly media: Readonly<Record<string, Media>> } | undefined {
  const file = Package.read(data), source = file.names.find((name) => file.type(name) === THEME_TYPE) ?? file.names.find((name) => /theme\/theme\d*\.xml$/i.test(name));
  const root = source === undefined ? undefined : file.xml(source);
  if (!root) return undefined;
  const media = new MediaReader(file);
  return { theme: readTheme(root, { package: file, source: source!, media }), media: media.media };
}

export function themeData(theme: Theme, media: Readonly<Record<string, Media>>): Uint8Array<ArrayBuffer> {
  const file = new Package();
  file.relate('', 'officeDocument', MANAGER);
  file.set(MANAGER, MANAGER_TYPE, '<a:themeManager xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>');
  file.relate(MANAGER, 'theme', THEME);
  file.set(THEME, THEME_TYPE, writeTheme(theme, { package: file, source: THEME, media: new MediaWriter(file, media, '/theme/media') }));
  return file.write();
}

// <a:clrMap bg1="lt1" …/>
export function colorMapOf(data: Uint8Array): ColorMap | undefined {
  const map = readColorMap(parseXml(data));
  return Object.keys(map).length ? map : undefined;
}
export const colorMapData = (map: ColorMap): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${serialize(writeColorMap(map, 'a:clrMap'))}`);
