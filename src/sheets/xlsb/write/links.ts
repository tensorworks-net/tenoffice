// What formulas refer to beyond their own sheet, as records of the workbook: a list of places in this and other workbooks,
// and the names. Functions that Excel 2007 did not have are among the names.
import { entryOf } from '../../../core/entries.ts';
import type { XmlElement } from '../../../core/package/xml.ts';
import { textContent } from '../../../core/package/xml.ts';
import { LinkRegistry, type LinkName } from '../../biff/links.ts';
import type { Tokens, WriteFormulaOptions } from '../../biff/formula/write.ts';
import type { Workbook } from '../../model.ts';
import { isYes, unescape } from '../../xlsx/fields.ts';
import { numbered, writeNames } from '../../xlsx/write.ts';
import { NONE, writeNullable, writeText } from '../fields.ts';
import { placeOf } from '../../biff/pivot-names.ts';
import { RECORD, type RecordWriter } from '../records.ts';

const HIDDEN = 1, FUNCTION = 2, VISUAL_BASIC = 4, PROCEDURE = 8, BUILTIN = 0x20, GROUP = 6, PUBLISHED = 0x8000;
const PARAMETER = 0x10000, FUTURE = 0x20000;
const NAME_ERROR = '#NAME?', LOST = Uint8Array.of(0x1c, 0x17), UNKNOWN = Uint8Array.of(0x1c, 0x1d), NOTHING = new Uint8Array(0);

export class LinkWriter {
  readonly registry: LinkRegistry;
  readonly #elements: readonly XmlElement[];                   // the first of the registry's names, as SpreadsheetML has them
  readonly #sheets: Workbook['sheets'];

  constructor(workbook: Workbook) {
    const { sheets, externals } = workbook, tables = numbered(sheets.flatMap(({ tables = [] }) => tables.map(({ id }) => id)));
    this.#sheets = sheets;
    this.#elements = writeNames(workbook);
    this.registry = new LinkRegistry({
      biff: 12, externals,
      sheets: sheets.map(({ id, name, tables: own = [] }) => ({
        id, name, tables: own.map((table) => ({ ...table, id: String(tables.get(table.id)) })),
      })),
      names: this.#elements.map(({ attributes: { name = '', localSheetId } }): LinkName => {
        const home = localSheetId === undefined ? undefined : sheets[Number(localSheetId)];
        return { name: unescape(name), ...(home && { sheet: home.id }) };
      }),
      special(name) {
        const field = placeOf(name);
        return field === undefined ? undefined : { field };
      },
    });
  }

  formula(text: string, sheet: number, options: WriteFormulaOptions): Tokens | undefined {
    return this.registry.formula(text, sheet, options);
  }

  // Records for the names. Their formulas are written now, for they may add to the lists.
  names(failed: (name: string) => void): (records: RecordWriter) => void {
    const { names } = this.registry, written: ((records: RecordWriter) => void)[] = [];
    for (let i = 0; i < names.length; i++) {
      const element = this.#elements[i];
      written.push(element ? this.#name(element, failed) : added(names[i]!));
    }
    return (records) => { for (const write of written) write(records); };
  }

  #name(element: XmlElement, failed: (name: string) => void): (records: RecordWriter) => void {
    const { attributes } = element;
    const {
      name = '', localSheetId, functionGroupId, shortcutKey, comment, customMenu, description, help, statusBar,
    } = attributes;
    const yes = (key: string, flag: number): number => (isYes(entryOf(attributes, key)) ? flag : 0), own = unescape(name);
    const text = unescape(textContent(element));
    const isMacro = isYes(attributes['function']) || isYes(attributes['vbProcedure']) || isYes(attributes['xlm']);
    const sheet = localSheetId === undefined ? undefined : Number(localSheetId);
    const tokens = isMacro && text === NAME_ERROR ? { tokens: NOTHING, extra: NOTHING }
      : this.formula(text, sheet ?? Math.max(0, this.#sheets.length ? 0 : -1), { as: 'R' });
    if (!tokens) failed(own);
    const flags = yes('hidden', HIDDEN) | yes('function', FUNCTION) | yes('vbProcedure', VISUAL_BASIC) | (isMacro ? PROCEDURE : 0)
      | (/^_xlnm\./i.test(own) ? BUILTIN : 0)
      | (isMacro ? (Number(functionGroupId ?? 0) & 0x1ff) << GROUP : 0) | yes('publishToServer', PUBLISHED)
      | yes('workbookParameter', PARAMETER);
    const texts = isMacro ? [customMenu, description, help, statusBar] : [];
    return (records) => records.record(RECORD.Name, (out) => {
      writeText(out.u32(flags).u8(isMacro ? (shortcutKey?.charCodeAt(0) ?? 0) & 0xff : 0).u32(sheet ?? NONE), own);
      const { tokens: content, extra } = tokens ?? { tokens: LOST, extra: NOTHING };
      out.u32(content.length).bytes(content).u32(extra.length).bytes(extra);
      for (const one of [comment, ...texts]) writeNullable(out, one === undefined ? undefined : unescape(one));
    });
  }

  // The places, by the workbooks they are in: first this one, then those with these relationships.
  places(records: RecordWriter, others: readonly string[]): void {
    const { targets } = this.registry;
    if (!targets.length && !others.length) return;
    records.record(RECORD.BeginExternals);
    records.record(RECORD.SupSelf);
    for (const id of others) records.record(RECORD.SupBookSrc, (out) => writeText(out, id));
    records.record(RECORD.ExternSheet, (out) => {
      out.u32(targets.length);
      for (const [book, first, last] of targets) out.u32(Number(book) || 0).u32(first >>> 0).u32(last >>> 0);
    });
    records.record(RECORD.EndExternals);
  }
}

// A function without a number, and what is not defined at all.
const added = ({ name, macro, isFuture }: LinkName) => (records: RecordWriter): void => records.record(RECORD.Name, (out) => {
  const flags = isFuture ? HIDDEN | FUNCTION | PROCEDURE | FUTURE : macro ? HIDDEN | FUNCTION | VISUAL_BASIC | PROCEDURE : HIDDEN;
  const tokens = macro && !isFuture ? NOTHING : UNKNOWN;
  writeText(out.u32(flags).u8(0).u32(NONE), name).u32(tokens.length).bytes(tokens).u32(0).u32(NONE);
  if (macro) out.u32(NONE).u32(NONE).u32(NONE).u32(NONE);
});
