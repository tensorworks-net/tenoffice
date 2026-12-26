// The style (cs:chartStyle) and the colors (cs:colorStyle) of a chart that has none of its own. PowerPoint calls a file corrupted in
// which one of the kinds since 2016 comes without both of them, whole. They say what our painter does by itself.
import type { Media } from '../../document/document.ts';
import { writeXml, xml, type XmlElement } from '../../package/xml.ts';
import { writeColorSheet } from './color-sheet.ts';

interface Entry {
  readonly text?: number;                  // the size of letters, in points
  readonly line?: number;                  // how gray a thin line is, from 0 to 1
  readonly follows?: 'fill' | 'line';      // has the color of the series
}

const ENTRIES: Readonly<Record<string, Entry>> = {
  axisTitle: { text: 10 }, categoryAxis: { text: 9, line: 0.15 }, chartArea: {}, dataLabel: { text: 9 }, dataLabelCallout: { text: 9, line: 0.25 }, dataPoint: { follows: 'fill' },
  dataPoint3D: { follows: 'fill' }, dataPointLine: { follows: 'line' }, dataPointMarker: { follows: 'fill' }, dataPointWireframe: { follows: 'line' }, dataTable: { text: 9, line: 0.15 }, downBar: { line: 0.65 },
  dropLine: { line: 0.35 }, errorBar: { line: 0.65 }, floor: {}, gridlineMajor: { line: 0.15 }, gridlineMinor: { line: 0.05 }, hiLoLine: { line: 0.75 }, leaderLine: { line: 0.35 }, legend: { text: 9 }, plotArea: {},
  plotArea3D: {}, seriesAxis: { text: 9, line: 0.15 }, seriesLine: { line: 0.35 }, title: { text: 14 }, trendline: { follows: 'line' }, trendlineLabel: { text: 9 }, upBar: { line: 0.65 }, valueAxis: { text: 9 }, wall: {},
};

const gray = (part?: number): XmlElement => xml('a:schemeClr', { val: 'tx1' }, ...(part === undefined ? [] : [xml('a:lumMod', { val: Math.round(part * 1e5) }), xml('a:lumOff', { val: Math.round((1 - part) * 1e5) })]));
const fill = (color: XmlElement): XmlElement => xml('a:solidFill', null, color);

function writeEntry(name: string, { text, line, follows }: Entry): XmlElement {
  const own = (as: Entry['follows']) => follows === as && xml('cs:styleClr', { val: 'auto' }), series = xml('a:schemeClr', { val: 'phClr' });
  const look = follows === 'fill' ? fill(series) : follows === 'line' ? xml('a:ln', { w: 28575, cap: 'rnd' }, fill(series), xml('a:round')) : line !== undefined && xml('a:ln', { w: 9525, cap: 'flat' }, fill(gray(line)), xml('a:round'));
  return xml(`cs:${name}`, null,
    xml('cs:lnRef', { idx: 0 }, own('line')), xml('cs:fillRef', { idx: 0 }, own('fill')), xml('cs:effectRef', { idx: 0 }), xml('cs:fontRef', { idx: 'minor' }, gray(text === undefined ? undefined : 0.65)),
    look && xml('cs:spPr', null, look), text !== undefined && xml('cs:defRPr', { sz: text * 100 }));
}

const MARKERS = xml('cs:dataPointMarkerLayout', { symbol: 'circle', size: 5 });
const writeStyle = (): Media => ({
  type: 'application/vnd.ms-office.chartstyle+xml',
  data: new TextEncoder().encode(writeXml(xml('cs:chartStyle', { id: 395 }, Object.entries(ENTRIES).flatMap(([name, entry]) => [writeEntry(name, entry), ...(name === 'dataPointMarker' ? [MARKERS] : [])])))),
});
const writeColors = (): Media => writeColorSheet({
  colors: (['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const).map((theme) => ({ theme })), variations: [[], [['lumMod', 0.6]], [['lumMod', 0.8], ['lumOff', 0.2]]],
});

let made: { readonly style: Media; readonly colors: Media } | undefined;
export const usualParts = (): NonNullable<typeof made> => (made ??= { style: writeStyle(), colors: writeColors() });
