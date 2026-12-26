// What Excel found in files that say the same in several formats: check.ps1 -As xlsx has saved each as a workbook of its own (features.xls
// as features.xls.xlsx), and here they are compared, with the one that began as .xlsx or with what was written.
//
//   ./dev light node --conditions=source tools/office/kept.ts <directory with our files> <directory with those that Excel saved>
//     [--formats xlsb,xls,ods] [--only part-of-name] [--examples 3]
//     [--written (compare with our .xlsx, and not with what Excel made of it)]
//     [--than <directory> (with what Excel made of our .xlsx by way of the format, check.ps1 -Via xls -As xlsx: what the format has no words for
//     is lost there too)]
//     [--own (what our reader finds in the files that Excel wrote itself: the second directory is one of check.ps1 -Via, with Excel's .xlsx of each)]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Color, type ColorContext, resolveColor } from '../../src/core/color.ts';
import { isRichText } from '../../src/core/text/text.ts';
import { resolveFormat } from '../../src/sheets/format.ts';
import * as sheets from '../../src/sheets/index.ts';
import type { CellFormat, Sheet, Workbook } from '../../src/sheets/index.ts';

type Facts = Map<string, string>;

// What says nothing, or is said by every program in its own way.
const SILENT = /^(?:extra|xml|id|family|scheme|charset|looks|priority|records|xmlns|box|language|revision|modified|created|lastAuthor|application|standIn|drawn|parts|locks|style3d|dpi|copies|otherViews|slicers|control|media|image|otherParts|body|cache|customList|bestFit|fullOnLoad)$/;
const USUAL: Readonly<Record<string, unknown>> = {
  bold: false, italic: false, underline: 'none', strike: 'none', shadow: false, outline: false, script: 'normal', vertical: 'bottom', horizontal: 'general', wrap: false, shrink: false, indent: 0, rotation: 0, readingOrder: 'context', justifyLastLine: false,
  locked: true, formulaHidden: false, quotePrefix: false, number: 'General', landscape: false, scale: 1, operator: 'between', order: 'downThenOver', state: 'visible', type: 'worksheet', header: true, zoom: 1, mode: 'normal', rtl: false, active: 'A1', selection: 'A1', topLeft: 'A1',
  diagonalUp: false, diagonalDown: false, summaryBelow: true, summaryRight: true, visible: false, resolved: false, printed: true, move: 'twoCell', dropdown: true, comments: 'none', errors: 'displayed', selected: false, orEqual: false, showValue: true, reverse: false, direction: 'context',
};

export function factsOf(workbook: Workbook): Facts {
  const facts: Facts = new Map(), context: ColorContext = { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) };
  const color = (value: Color): string => { const [r, g, b, a] = resolveColor(value, context); return `#${[r, g, b].map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}${a < 1 ? ` ${a.toFixed(2)}` : ''}`; };
  const say = (place: string, value: unknown): void => {
    if (value === undefined || value === null || value === '') return;
    if (typeof value === 'number') { facts.set(place, String(Number(value.toPrecision(6)))); return; }
    if (typeof value !== 'object') { facts.set(place, place.endsWith('.number') ? String(value).replaceAll(/\\(?=[-$ ()\/:€])/g, '') : String(value)); return; }
    if ('rgb' in value || 'theme' in value || 'indexed' in value || 'auto' in value || 'system' in value) { facts.set(place, color(value as Color)); return; }
    if (isRichText(value)) { say(place, value.blocks.flatMap((block, i) => [...(i ? [{ text: '\n' }] : []), ...('content' in block ? block.content.map((run) => ('text' in run ? { text: run.text, ...run.props } : run)) : [])])); return; }
    if (Array.isArray(value)) { value.forEach((item, i) => say(`${place}[${i}]`, item)); return; }
    for (const [key, item] of Object.entries(value)) if (!SILENT.test(key) && item !== USUAL[key] && !(typeof item === 'object' && item && 'style' in item && item.style === 'none')) say(`${place}.${key}`, item);
  };
  // The usual font is not worth a word, nor is black.
  const isUsual = (place: string, value: string): boolean => /\.color$/.test(place) ? value === '#000000' : /\.font\.latin$/.test(place) ? value === 'Calibri' : /(?:\.font|\])\.size$/.test(place) && value === '11';
  const look = (place: string, format: CellFormat | undefined): void => { const { style, ...rest } = resolveFormat(workbook, format); say(place, { ...rest, ...(style && style !== 'Normal' && { style }) }); };
  const { sheets: all, names, calculation, properties, tableStyles, activeSheet, protection } = workbook;
  say('book', { calculation, properties, tableStyles, activeSheet: activeSheet || undefined, protection: protection && { structure: protection.structure } });
  for (const { name, sheet, ...rest } of names) say(`name ${name}${sheet ? ` of ${all.find(({ id }) => id === sheet)?.name}` : ''}`, rest);
  for (const sheet of all) sheetFacts(sheet, `${sheet.name}!`, say, look);
  for (const [place, value] of facts) if (isUsual(place, value)) facts.delete(place);
  return facts;
}

function sheetFacts(sheet: Sheet, at: string, say: (place: string, value: unknown) => void, look: (place: string, format: CellFormat | undefined) => void): void {
  const { grid, name, id: _, conditions = [], validations = [], comments = [], links = [], tables = [], drawings = [], pivots = [], merges = [], ...rest } = sheet;
  say(`${at}`, rest);
  say(`${at}merges`, [...merges].sort().join(' '));
  for (const { at: first, count, info: { format, width, ...info } } of grid.columnInfos) for (let i = first; i < Math.min(first + count, 30); i++) { const place = `${at}column ${sheets.columnName(i)}`; say(place, { ...info, ...(width !== undefined && { width: Math.round(width * 10) / 10 }) }); if (format) look(`${place}.format`, format); }
  for (const { at: first, count, info: { format, height, ...info } } of grid.rowInfos) for (let i = first; i < Math.min(first + count, 1000); i++) { const place = `${at}row ${i + 1}`; say(place, { ...info, ...(info.custom && { height }) }); if (format) look(`${place}.format`, format); }
  for (const [row, column, { format, value, ...cell }] of grid.cells()) { const place = `${at}${sheets.cellName(row, column)}`; say(place, cell); say(`${place}.value`, typeof value === 'object' && 'error' in value ? value.error : value); if (format || value !== undefined) look(`${place}.format`, format); }
  const sorted = <T>(items: readonly T[], key: (item: T) => string): T[] => [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  sorted(conditions, ({ priority }) => String(priority).padStart(5)).forEach(({ format, ...condition }, i) => { say(`${at}condition ${i}`, condition); say(`${at}condition ${i}.format`, format); });
  sorted(validations, ({ ranges }) => ranges).forEach((validation, i) => say(`${at}validation ${i}`, validation));
  for (const { cell, ...comment } of comments) say(`${at}comment ${cell}${comment.parent ? ' answer' : ''}`, comment);
  for (const { range, ...link } of links) say(`${at}link ${range}`, link);
  for (const { name: table, ...more } of tables) say(`${at}table ${table}`, more);
  drawings.forEach(({ drawing, ...more }, i) => say(`${at}drawing ${i}`, { ...drawing, ...more }));
  for (const { name: pivot, ...more } of pivots) say(`${at}pivot ${pivot}`, more);
}

export interface Difference { readonly place: string; readonly was?: string; readonly is?: string }
export const differencesOf = (before: Facts, after: Facts): Difference[] => [...new Set([...before.keys(), ...after.keys()])].flatMap((place) => {
  const was = before.get(place), is = after.get(place);
  return was === is ? [] : [{ place, ...(was !== undefined && { was }), ...(is !== undefined && { is }) }];
});

if (import.meta.main) {
  const { values, positionals: [ours, saved] } = parseArgs({ allowPositionals: true, options: { formats: { type: 'string', default: 'xlsb,xls,ods' }, only: { type: 'string', default: '' }, own: { type: 'boolean', default: false }, written: { type: 'boolean', default: false }, than: { type: 'string', default: '' }, examples: { type: 'string', default: '3' } } });
  if (!ours || !saved) throw new Error('node tools/office/kept.ts <ours> <saved by Excel>');
  const read = async (path: string): Promise<Facts> => factsOf(await sheets.read(new Uint8Array(readFileSync(path))));
  const names = readdirSync(ours).filter((name) => name.endsWith('.xlsx') && name.includes(values.only)).map((name) => name.slice(0, -5)).sort();
  for (const format of values.formats.split(',')) {
    const found = new Map<string, string[]>();                 // by what differs, without the numbers of cells: where
    const all: { readonly name: string; readonly differences: readonly Difference[] }[] = [], often = new Map<string, number>();
    const keyOf = ({ place, was, is }: Difference): string => JSON.stringify([place.replace(/^[^!]*!/, ''), was, is]);
    for (const name of names) {
      const [model, copy] = values.own ? [join(saved, 'saved', `${name}.xlsx.xlsx`), join(saved, `${name}.xlsx.${format}`)]
        : [values.written ? join(ours, `${name}.xlsx`) : join(values.than || saved, `${name}.xlsx.xlsx`), join(saved, `${name}.${format}.xlsx`)];
      if (!existsSync(model) || !existsSync(copy)) { console.log(`${name}.${format} is not there`); continue; }
      const differences = differencesOf(await read(model), await read(copy));
      all.push({ name, differences });
      for (const key of new Set(differences.map(keyOf))) often.set(key, (often.get(key) ?? 0) + 1);
    }
    // What differs in most of them has nothing to do with what they are about.
    const isEverywhere = (difference: Difference): boolean => often.get(keyOf(difference))! > all.length / 4;
    let good = 0;
    for (const { name, differences } of all) {
      const own = differences.filter((one) => !isEverywhere(one));
      if (!own.length) good++;
      for (const { place, was, is } of own) {
        const kind = `${name.replace(/-.*/, '')} ${place.replace(/^[^!]*!/, '').replace(/^(column|row|comment|link|table|pivot) (?:'[^']*'|\S+)/, '$1').replace(/^[A-Z]+\d+/, 'cell').replaceAll(/\d+/g, '#')}`;
        const list = found.get(kind) ?? [];
        found.set(kind, list);
        list.push(`${name} ${place}: ${was?.slice(0, 90) ?? '-'} → ${is?.slice(0, 90) ?? '-'}`);
      }
    }
    console.log(`\n=== ${format}: ${good} of ${all.length} the same`);
    for (const [key, count] of often) if (count > all.length / 4) console.log(`everywhere: ${key}`);
    for (const [kind, list] of [...found].sort(([, a], [, b]) => b.length - a.length)) console.log(`${list.length} × ${kind}\n    ${list.slice(0, Number(values.examples)).map((line) => line.replaceAll('\n', '⏎')).join('\n    ')}`);
  }
}
