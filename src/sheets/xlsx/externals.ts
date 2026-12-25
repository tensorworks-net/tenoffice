// Other workbooks that formulas refer to ([1]Sheet1!A1), with the values those cells had when they were last seen.
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { ErrorCode, ExternalBook, Scalar } from '../model.ts';
import { parseCell } from '../refs.ts';
import { keepText, leftover, mergeExtra } from './extra.ts';
import { escape, escapeInline, isYes, unescape } from './fields.ts';
import { readFormula, writeFormula } from './formula.ts';

// `reference` is what the relationship of the book leads to, and `keep` makes XML ready to be kept.
export function readExternal(root: XmlElement, reference: (id: string | undefined) => { readonly target?: string; readonly isUsual: boolean }, keep: (element: XmlElement) => XmlElement): ExternalBook {
  const book = child(root, 'x:externalBook'), dde = child(root, 'x:ddeLink'), ole = child(root, 'x:oleLink');
  if (!book) {
    const { target } = reference(attribute(ole, 'r:id')), address = dde ? `${attribute(dde, 'ddeService') ?? ''}|${attribute(dde, 'ddeTopic') ?? ''}` : target;
    return { ...(address && { target: address }), sheets: [], kind: dde ? 'dde' : 'ole', ...keepText(keep(root)) };
  }
  const { target, isUsual } = reference(attribute(book, 'r:id')), data = new Map([...elements(child(book, 'x:sheetDataSet'), 'x:sheetData')].map((sheet) => [Number(attribute(sheet, 'sheetId')), sheet]));
  const names = [...elements(child(book, 'x:definedNames'), 'x:definedName')].map(({ attributes: { name = '', refersTo } }) =>
    ({ name: unescape(name), ...(refersTo && { formula: readFormula(unescape(refersTo)) }) }));
  const rest = leftover(keep(root), { children: { 'x:externalBook': { attributes: isUsual ? ['r:id'] : [], children: { 'x:sheetNames': true, 'x:definedNames': true, 'x:sheetDataSet': true } } } });
  return {
    ...(target && { target }),
    sheets: [...elements(child(book, 'x:sheetNames'), 'x:sheetName')].map((sheet, i) => ({ name: unescape(attribute(sheet, 'val') ?? ''), cells: readCells(data.get(i)) })),
    ...(names.length && { names }), ...keepText(rest),
  };
}

function readCells(sheet: XmlElement | undefined): Record<string, Scalar> {
  const cells: Record<string, Scalar> = {};
  for (const row of elements(sheet, 'x:row')) {
    for (const cell of elements(row, 'x:cell')) {
      const { r = '', t } = cell.attributes, value = child(cell, 'x:v');
      if (!value) continue;
      const text = textContent(value);
      cells[r] = t === 'str' ? unescape(text) : t === 'b' ? isYes(text) : t === 'e' ? { error: text as ErrorCode } : Number(text);
    }
  }
  return cells;
}

// `relate` gives the id of the relationship to the book.
export function writeExternal({ target, sheets, names, extra, kind }: ExternalBook, relate: (target: string) => string, restore: (extra: string) => XmlElement | undefined): XmlElement | undefined {
  const kept = extra === undefined ? undefined : restore(extra);
  if (kind === 'dde' || kind === 'ole') return child(kept, 'x:externalLink');
  const id = attribute(child(kept, 'x:externalLink', 'x:externalBook'), 'r:id') || relate(target ?? '');
  const sets = sheets.map(({ cells }, sheetId) => {
    const rows = new Map<number, XmlElement[]>();
    for (const [name, value] of Object.entries(cells)) {
      const row = parseCell(name)?.row ?? 0, type = typeof value === 'number' ? undefined : typeof value === 'string' ? 'str' : typeof value === 'boolean' ? 'b' : 'e';
      const cell = xml('x:cell', { r: name, t: type }, xml('x:v', null, typeof value === 'object' ? value.error : typeof value === 'boolean' ? String(Number(value)) : escape(String(value))));
      if (!rows.get(row)?.push(cell)) rows.set(row, [cell]);
    }
    return xml('x:sheetData', { sheetId }, [...rows].sort(([a], [b]) => a - b).map(([row, list]) => xml('x:row', { r: row + 1 }, list)));
  });
  return mergeExtra(xml('x:externalLink', null, xml('x:externalBook', { 'r:id': id },
    sheets.length > 0 && xml('x:sheetNames', null, sheets.map(({ name }) => xml('x:sheetName', { val: escapeInline(name) }))),
    names && xml('x:definedNames', null, names.map(({ name, formula }) => xml('x:definedName', { name: escapeInline(name), refersTo: formula === undefined ? undefined : `=${escapeInline(writeFormula(formula))}` }))),
    sets.length > 0 && xml('x:sheetDataSet', null, sets))), kept);
}
