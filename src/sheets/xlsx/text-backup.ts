// Excel repairs a workbook with more than 32,767 UTF-16 units in a cell.
// Keep the original separately. A changed cell always takes precedence.
import { child, elements, writeXml, type XmlElement } from '../../core/package/xml.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { readText, writeText } from './strings.ts';

const ID = '{BAE14C20-2380-40AF-A282-EF0471423DEE}', NS = 'urn:tenoffice:spreadsheet:text:1';
export const LONGEST_TEXT = 32_767;

export function visibleText(text: string): string {
  // Avoid leaving half a surrogate pair at the end of the shared string.
  const end = text.codePointAt(LONGEST_TEXT - 1)! > 0xffff ? LONGEST_TEXT - 1 : LONGEST_TEXT;
  return text.slice(0, end);
}

export function backupText(original: string | RichText): string {
  // Excel strips a redeclared default namespace here. It keeps the explicit x: prefix.
  const item = writeXml(writeText(original, 'x:si'), { declaration: false });
  return '<extLst><ext uri="' + ID + '"><original xmlns="' + NS + '">' + item + '</original></ext></extLst>';
}

export function recoverText(extensions: XmlElement, shown: string): string | RichText {
  if (shown.length < LONGEST_TEXT - 1 || shown.length > LONGEST_TEXT) return shown;
  const ext = elements(extensions, 'x:ext').find((item) => item.attributes.uri === ID);
  const original = child(ext, 'original');
  if (original?.attributes.xmlns !== NS) return shown;
  const value = readText(child(original, 'x:si')), text = typeof value === 'string' ? value : plainText(value);
  return text.length > LONGEST_TEXT && visibleText(text) === shown ? value : shown;
}
