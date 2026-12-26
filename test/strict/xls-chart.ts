// A chart of an Excel file: whether its records point at series, groups, axes and fonts that are there.
import type { Tell } from './art.ts';
import { u16 } from './values.ts';
import type { Globals } from './xls-globals.ts';
import type { Part, XlsRecord } from './xls.ts';

const EVERY = 0xffff;
// Between StartObject and EndObject these have to be in a record of a later version, so that older ones pass them over.
const TO_WRAP: ReadonlySet<string> = new Set([
  'Font', 'LineFormat', 'AreaFormat', 'SeriesText', 'DefaultText', 'Text', 'FontX', 'ObjectLink', 'Frame', 'Begin', 'End', 'PicF', 'Pos', 'AlRuns', 'BRAI', 'Fbi', 'GelFrame',
]);

export function checkChart({ records }: Part, globals: Globals, tell: Tell): void {
  const all = (name: string): XlsRecord[] => records.filter((one) => one.name === name), count = (name: string): number => all(name).length;
  const series = count('Series'), groups = all('ChartFormat').map(({ data }) => u16(data, 18)), own = count('Fbi') + count('Fbi2');
  let depth = 0, objects = 0;
  for (const { name, data, isWrapped = false } of records) {
    if (name === 'StartObject') objects++;
    if (name === 'EndObject' && --objects < 0) tell('An object in a chart ends that did not begin');
    if (TO_WRAP.has(name) && isWrapped !== objects > 0) tell(`A record of a chart should ${objects ? '' : 'not '}be in one of a later version`, name);
    if (name === 'Begin') depth++;
    if (name === 'End' && --depth < 0) tell('Something in a chart ends that did not begin');
    if (name === 'BRAI' && data.length !== 8 + u16(data, 6)) tell('The formula of a chart has another length than it says', `${data.length - 8} for ${u16(data, 6)}`);
    if (name === 'FontX' && u16(data) > globals.fonts + own) tell('A chart has a font that there is not', `${u16(data)} of ${globals.fonts}`);
    if (name === 'SeriesText' && data.length !== 4 + data[2]! * (data[3]! & 1 ? 2 : 1)) tell('A text of a chart has another length than it says', data.length);
    if (name === 'SerToCrt' && !groups.includes(u16(data))) tell('A series is in a group that there is not', `${u16(data)} of ${groups.length}`);
    if (name === 'SerParent' && (!u16(data) || u16(data) > series)) tell('A trend or an error bar is that of a series that there is not', `${u16(data)} of ${series}`);
    if (name === 'DataFormat' && u16(data, 2) !== 0xfffd && u16(data, 2) >= Math.max(1, series)) tell('A look is that of a series that there is not', `${u16(data, 2)} of ${series}`);
    if (name === 'DataFormat' && u16(data) !== EVERY && u16(data) >= 32000) tell('A look is that of a point that there cannot be', u16(data));
    if (name === 'AlRuns' && data.length !== 2 + u16(data) * 4) tell('The looks of a text of a chart are not as many as is said', data.length);
  }
  if (new Set(groups).size !== groups.length) tell('Two groups of a chart have the same number', groups.join());
  for (const { data } of all('AxesUsed')) if (u16(data) !== count('AxisParent')) tell('A chart has another number of pairs of axes than it says', `${count('AxisParent')} for ${u16(data)}`);
  if (series > 255 + count('SerParent')) tell('A chart has more than 255 series', series);
}
