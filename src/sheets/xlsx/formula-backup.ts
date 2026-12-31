// A formula beyond Excel's 8192 characters (tdf#139974) can be too long
// even as a quoted argument to DUMMYFUNCTION. Excel 2021 carries a cell
// extension through a save. Only restore it if the visible formula is intact.
import { child, elements, escapeAttribute, escapeText, textContent, type XmlElement } from '../../core/package/xml.ts';
import { constantText } from '../formula/print.ts';
import { DUMMY, dummyArgument, readable } from '../formula/readable.ts';
import type { Scalar } from '../model.ts';
import { escape, unescape } from './fields.ts';

const ID = '{E21C7BEA-3B98-4AE3-A276-280FC141C14E}', NS = 'urn:tenoffice:spreadsheet:formula:1';
const EMPTY = DUMMY + '()';

// Excel removes the UDF prefix when saving. Keep the calculated answer
// available even after Excel recalculates and reports the unknown function.
function fallback(replacement: string, value: Scalar | undefined): string {
  if (value === undefined || typeof value === 'object' || (typeof value === 'number' && !Number.isFinite(value))) return replacement;
  // A NUL is allowed in a cached value but rejected in formula text. Retain
  // the visible text after Excel recalculates, and leave the cache intact.
  const visible = typeof value === 'string' ? value.replaceAll('\0', '') : value;
  if (typeof visible === 'string' && visible.length > 255) return replacement;
  const wrapped = 'IFERROR(' + replacement + ',' + constantText(visible) + ')';
  return wrapped.length <= 8192 ? wrapped : replacement;
}

export function backup(formula: string, replacement: string, value: Scalar | undefined): { shown: string; extension: string } {
  const shown = fallback(replacement, value);
  if (replacement !== EMPTY) return { shown, extension: '' }; // the quoted argument holds the original
  const expected = shown.replace('_xludf.', '');
  const payload = '<formula xmlns="' + NS + '" shown="' + escapeAttribute(escape(expected)) + '">' + escapeText(escape(formula)) + '</formula>';
  return { shown, extension: '<extLst><ext uri="' + ID + '">' + payload + '</ext></extLst>' };
}

// The marker contains only the visible formula. Edits in Excel invalidate it.
// No executable expression is taken from this extension on import.
export function forecastMarker(shown: string): string {
  const payload = '<calcForecast xmlns="' + NS + '" shown="' + escapeAttribute(escape(shown)) + '"/>';
  return '<extLst><ext uri="' + ID + '">' + payload + '</ext></extLst>';
}
export function savedForecast(extensions: XmlElement, shown: string): boolean {
  const ext = elements(extensions, 'x:ext').find((item) => item.attributes.uri === ID);
  const marker = child(ext, 'calcForecast');
  return marker?.attributes.xmlns === NS && unescape(marker.attributes.shown ?? '') === shown;
}

export function recover(extensions: XmlElement, shown: string): string | undefined {
  const ext = elements(extensions, 'x:ext').find((item) => item.attributes.uri === ID);
  const payload = child(ext, 'formula');
  if (payload?.attributes.xmlns !== NS || elements(payload).length) return;
  const expected = shown.replace('_xludf.', '');
  if (dummyArgument(shown) !== '' || unescape(payload.attributes.shown ?? '') !== expected) return;
  const source = unescape(textContent(payload));
  return source !== EMPTY && readable(source) === EMPTY ? source : undefined;
}
