// Themes made from a few colors, a font and one of our sets of formats. A theme of Visio has more than one of Office: four
// variants, each with seven colors and an order of formats, and formats for lines that connect beside those of shapes.
import { resolveColor, toHex, type Color, type Rgba } from '../../../core/color.ts';
import { entryOf } from '../../../core/entries.ts';
import { writeXml, xml, type XmlElement } from '../../../core/package/xml.ts';
import type { ThemePart } from '../../model.ts';

export interface ThemeDesign {
  readonly name: string;
  readonly number: number;                 // what cells call it. Visio's own are below 100
  readonly accents: readonly string[];     // six, 'RRGGBB'
  readonly dark: string;                   // of text, and what is as strong
  readonly light?: string;                 // default white
  readonly background?: string;            // of the page, default white
  readonly font: string;
  readonly formats: FormatSet;
}

// A color by the one that a shape has: 'p' that itself, 'p+80' with so much white in it, 'p-25' with so much of its light
// taken away; 'd' and 'l' are the dark and the light one of the theme. '' is none, and 'a>b' goes from one to the other.
type Row = readonly [fill: string, line: string, width: number, text: string, shadow?: number];
interface Formats { readonly rows: readonly Row[]; readonly wire: string; readonly rounding?: number; readonly orders: readonly [readonly number[], readonly number[]] }

const FORMATS = {
  flat: { wire: 'p-30', orders: [[2, 4, 3, 5], [4, 2, 5, 3]], rows: [
    ['l', 'p', 0.75, 'd'], ['p+88', 'p', 0.75, 'd'], ['p+70', 'p-25', 1, 'd'], ['p', 'p-25', 0.75, 'l'], ['p-25', 'p-50', 0.75, 'l'], ['p>p-30', 'p-50', 0.75, 'l', 2],
  ] },
  soft: { wire: 'p-15', rounding: 6, orders: [[4, 2, 5, 3], [2, 4, 3, 6]], rows: [
    ['l', 'p+40', 0.75, 'd', 1], ['p+85', 'p+30', 0.75, 'd'], ['l>p+75', 'p', 0.75, 'd', 1], ['p', '', 0.75, 'l', 1], ['p-20', '', 0.75, 'l', 2], ['p>p-25', '', 0.75, 'l', 3],
  ] },
  outline: { wire: 'p', orders: [[1, 5, 4, 2], [5, 1, 2, 6]], rows: [
    ['l', 'p', 1.5, 'd'], ['p+92', 'p', 1.5, 'd'], ['l', 'p', 2.25, 'd'], ['p+80', 'p-20', 1.5, 'd'], ['p', 'p-35', 1.5, 'l'], ['p-30', 'p', 2.25, 'l'],
  ] },
  bold: { wire: 'p-20', orders: [[4, 2, 5, 1], [2, 4, 1, 5]], rows: [
    ['p+85', '', 0.75, 'd'], ['p+65', '', 0.75, 'd'], ['p+85', 'p', 2.25, 'd'], ['p', '', 0.75, 'l'], ['p-25', '', 0.75, 'l'], ['p', 'p-45', 3, 'l'],
  ] },
  pale: { wire: 'p-50', rounding: 4, orders: [[4, 2, 1, 5], [2, 4, 5, 1]], rows: [
    ['l', 'p-20', 1, 'd'], ['p+55', 'p-15', 1, 'd'], ['p+30', '', 0.75, 'd'], ['p', 'p-35', 1, 'd'], ['p', '', 0.75, 'd', 2], ['p+45>p', 'p-35', 1, 'd', 1],
  ] },
  night: { wire: 'p', rounding: 4, orders: [[2, 4, 1, 5], [4, 2, 5, 3]], rows: [
    ['d', 'p', 1.25, 'l'], ['p-88', 'p', 1, 'l'], ['p-80', 'p+30', 0.75, 'l'], ['p', '', 0.75, 'd'], ['p+35', '', 0.75, 'd'], ['p+25>p', '', 0.75, 'd', 2],
  ] },
} as const satisfies Readonly<Record<string, Formats>>;
export type FormatSet = keyof typeof FORMATS;

const NAMES: Readonly<Record<string, string>> = { p: 'phClr', d: 'dk1', l: 'lt1' };
function colorOf(written: string): Color {
  const by = Number(written.slice(1)) / 100, theme = entryOf(NAMES, written[0]!) as 'phClr';
  return { theme, ...(by && { changes: [[by > 0 ? 'tint' : 'shade', 1 - Math.abs(by)]] as const }) };
}
const per = (part: number): string => String(Math.round(part * 100_000));
function colorXml(written: string): XmlElement {
  const color = colorOf(written) as { readonly theme: string; readonly changes?: Color['changes'] };
  return xml('a:schemeClr', { val: color.theme }, (color.changes ?? []).map(([name, value]) => xml(`a:${name}`, { val: per(value) })));
}
const rgbXml = (rgb: string): XmlElement => xml('a:srgbClr', { val: rgb });
const shadeOf = (rgb: string, by: number): string => toHex(resolveColor({ rgb, changes: [[by > 0 ? 'tint' : 'shade', 1 - Math.abs(by)]] }));

function fillXml(written: string): XmlElement {
  if (!written) return xml('a:noFill');
  const [from = '', to] = written.split('>');
  if (to === undefined) return xml('a:solidFill', null, colorXml(from));
  return xml('a:gradFill', { flip: 'none', rotWithShape: 1 }, xml('a:gsLst', null, xml('a:gs', { pos: 0 }, colorXml(from)), xml('a:gs', { pos: 100_000 }, colorXml(to))), xml('a:lin', { ang: 5_400_000, scaled: 0 }), xml('a:tileRect'));
}
const lineXml = (written: string, width: number, cap: 'rnd' | 'flat' = 'flat'): XmlElement => xml('a:ln', { w: Math.round(width * 12_700), cap, cmpd: 'sng' }, fillXml(written), xml('a:prstDash', { val: 'solid' }));
const shadowXml = (size = 0): XmlElement => xml('a:effectStyle', null, xml('a:effectLst', null, size > 0 && xml('a:outerShdw', { blurRad: size * 25_400, dist: size * 12_700, dir: 5_400_000, algn: 't', rotWithShape: 0 }, xml('a:srgbClr', { val: '000000' }, xml('a:alpha', { val: per(0.16 + size * 0.04) })))));
const BEHIND = xml('a:bgFillStyleLst', null, [0, 1, 2].map(() => fillXml('p')));
const lists = (rows: readonly Row[], cap?: 'rnd'): XmlElement[] => [
  xml('a:fillStyleLst', null, rows.map(([fill]) => fillXml(fill))), xml('a:lnStyleLst', null, rows.map(([, line, width]) => lineXml(line, width, cap))), xml('a:effectStyleLst', null, rows.map(([, , , , size]) => shadowXml(size))), BEHIND,
];

const NO_ID = '{00000000-0000-0000-0000-000000000000}';
const extension = (uri: string, element: XmlElement): XmlElement => xml('a:ext', { uri: `{${uri}}` }, element);
const lineLook = (rounding: number, pattern: number, end = 0): XmlElement => xml('vist:lineStyle', null, xml('vist:lineEx', { rndg: Math.round(rounding * 12_700), start: 0, startSize: 2, end, endSize: 2, pattern }));
const letters = (written: string): XmlElement => xml('vist:fontProps', { style: 0 }, xml('vist:color', null, colorXml(written)));

// The seven colors of a variant: the one that it is about, lighter, darker and pale, and three others beside it.
export function variantColors({ accents }: Pick<ThemeDesign, 'accents'>, lead: number): string[] {
  const own = accents[lead]!;
  return [own, shadeOf(own, 0.35), shadeOf(own, -0.25), shadeOf(own, 0.75), ...[1, 2, 3].map((by) => accents[(lead + by) % accents.length]!)];
}
export const LEADS: readonly number[] = [0, 0, 1, 3]; // which accent each variant is about

export function themePart({ name, number, accents, dark, light = 'FFFFFF', background = 'FFFFFF', font, formats }: ThemeDesign, id: string): ThemePart {
  const { rows, wire, orders, rounding = 0 } = FORMATS[formats] as Formats, enumerated = xml('vist:schemeID', { schemeEnum: number, schemeGUID: NO_ID });
  const wires = [1, 1, 1.75, 1, 1, 1].map((width): Row => ['p', wire, width, rows[0]![3]]), face = (kind: string): XmlElement => xml(kind, null, xml('a:latin', { typeface: font }), xml('a:ea', { typeface: '' }), xml('a:cs', { typeface: '' }));
  const colors: readonly (readonly [string, string])[] = [['dk1', dark], ['lt1', light], ['dk2', shadeOf(dark, 0.25)], ['lt2', shadeOf(accents[0]!, 0.88)], ...accents.map((rgb, i) => [`accent${i + 1}`, rgb] as const), ['hlink', accents[0]!], ['folHlink', accents[3]!]];
  const theme = xml('a:theme', { name }, xml('a:themeElements', null,
    xml('a:clrScheme', { name }, colors.map(([slot, rgb]) => xml(`a:${slot}`, null, rgbXml(rgb))), xml('a:extLst', null,
      extension('2703A3B3-D2E1-43D9-8057-6E9D74E0F44A', enumerated), extension('093E89EA-6996-430E-BFF9-83A9FAAAAB73', xml('vist:bkgnd', null, rgbXml(background))),
      extension('DDD2D869-C2EF-471E-B8FA-914AFA308C9F', xml('vist:variationClrSchemeLst', null, LEADS.map((lead) => xml('vist:variationClrScheme', null, variantColors({ accents }, lead).map((rgb, i) => xml(`vist:varColor${i + 1}`, null, rgbXml(rgb))))))))),
    xml('a:fontScheme', { name }, face('a:majorFont'), face('a:minorFont'), xml('a:extLst', null, extension('B3C0788F-89CC-4CDB-A57D-0664CFDA821B', enumerated))),
    xml('a:fmtScheme', { name }, lists(rows)),
    xml('a:extLst', null,
      extension('1342405F-259F-4C95-8CDF-A9DCE2D418A2', xml('vist:fmtConnectorScheme', { name }, lists(wires, 'rnd'))),
      extension('D75FF423-9257-4291-A4FE-1B2448832E17', xml('vist:themeScheme', null, enumerated)), extension('27CD58D4-7086-4B73-B2AB-7AEBE2148A8C', xml('vist:fmtSchemeEx', null, enumerated)),
      extension('C6430689-8E98-42EC-ADBF-087148533A3F', xml('vist:fmtConnectorSchemeEx', null, enumerated)), extension('56243398-1771-4C39-BF73-A5702A9C147F', xml('vist:fillStyles', null, rows.map(() => xml('vist:fillProps', { pattern: 1 })))),
      extension('6CAB99AB-0A78-4BAB-B597-526D62367CB4', xml('vist:lineStyles', null,
        xml('vist:fmtConnectorSchemeLineStyles', null, lineLook(0, 1), wires.map((_, i) => lineLook(0, 1, i ? 4 : 0))), xml('vist:fmtSchemeLineStyles', null, lineLook(0, 1), rows.map(([, line]) => lineLook(rounding, line ? 1 : 0))))),
      extension('EBE24D50-EC5C-4D6F-A1A3-C5F0A18B936A', xml('vist:fontStylesGroup', null, xml('vist:connectorFontStyles', null, wires.map(([, , , text]) => letters(text))), xml('vist:fontStyles', null, rows.map(([, , , text]) => letters(text))))),
      extension('494CE47F-D151-47DC-95E8-85652EA8A67E', xml('vist:variationStyleSchemeLst', null, LEADS.map((_, i) => xml('vist:variationStyleScheme', { embellishment: 1 + i % 2 },
        orders[i % 2]!.map((format) => xml('vist:varStyle', { fillIdx: format, lineIdx: format, effectIdx: format, fontIdx: format })))))))),
    xml('a:objectDefaults'), xml('a:extraClrSchemeLst'));
  return { id, xml: writeXml(theme) };
}
