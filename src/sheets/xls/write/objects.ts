// What an object on a sheet is for Excel (Obj): the other direction of read/objects.ts. Its parts come in a fixed order.
import { entryOf } from '../../../core/entries.ts';
import type { XmlElement } from '../../../core/package/xml.ts';
import { bytesOf, type Writer } from '../../../core/ole/biff/bytes.ts';
import { isLatin } from '../../../core/ole/biff/text.ts';
import { KIND } from '../read/objects.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';

export interface ObjectParts {
  readonly kind: number;
  readonly id: number;
  readonly printed?: boolean;
  readonly macro?: Uint8Array;             // tokens
  readonly picture?: PictureParts;
  readonly control?: ControlParts;
  readonly filterButton?: boolean;
}
export interface PictureParts {
  readonly metafile?: boolean;
  readonly embedded?: { readonly program: string; readonly storage: number; readonly icon?: boolean };
}
export interface ControlParts {
  readonly settings: XmlElement['attributes']; // of x14:formControlPr
  readonly link?: Uint8Array;
  readonly range?: Uint8Array;
  readonly items: number;                  // how many cells `range` has
}

const LOCKED = 1, PRINTED = 0x10, AUXILIARY = 0x100, FILLED = 0x2000, LINED = 0x4000;
const LIST_SIZE = 0x1fee, FILTER_LIST = 3, OTHER_LIST = 0;   // what a list says of itself. Excel opens no file with a number that it does not know
const EMBEDDED = 2, OF_CONTROL = 3;
const CHECKED: readonly (string | undefined)[] = [undefined, 'Checked', 'Mixed'];
const EDITED: readonly (string | undefined)[] = [undefined, 'integer', 'number', 'reference', 'formula'];
const SELECTED: readonly (string | undefined)[] = [undefined, 'multi', 'extended'];
const DROPS: readonly (string | undefined)[] = ['combo', 'comboedit', 'simple'];

const SCROLLS: ReadonlySet<number> = new Set([KIND.spinner, KIND.scrollBar, KIND.list, KIND.dropDown]);
const CHECKS: ReadonlySet<number> = new Set([KIND.checkBox, KIND.radio]);
const LISTS: ReadonlySet<number> = new Set([KIND.list, KIND.dropDown]), LINES: ReadonlySet<number> = new Set([KIND.note]);
const PLAIN: ReadonlySet<number> = new Set([KIND.checkBox, KIND.radio, KIND.label]);

export function writeObject(
  records: RecordWriter, { kind, id, printed = true, macro, picture, control, filterButton }: ObjectParts,
): void {
  const { settings = {}, link, range, items = 0 } = control ?? {};
  const isOn = (name: string): number => (/^(?:1|true|t)$/i.test(entryOf(settings, name) ?? '') ? 1 : 0);
  const number = (name: string, usual = 0): number => {
    const value = Number(entryOf(settings, name) ?? usual);
    return Number.isFinite(value) ? Math.max(-0x8000, Math.min(0x7fff, Math.round(value))) & 0xffff : usual;
  };
  const index = (list: readonly (string | undefined)[], name: string): number => Math.max(0, list.indexOf(entryOf(settings, name)));
  records.record(RECORD.Obj, (out) => {
    const part = (type: number, write?: (part: Writer) => void): void => {
      const content = bytesOf((inner) => write?.(inner));
      out.u16(type).u16(content.length).bytes(content);
    };
    const looks = filterButton ? AUXILIARY | FILLED : PLAIN.has(kind) ? 0 : LINES.has(kind) ? LINED : FILLED | LINED;
    part(0x15, (part) => part.u16(kind).u16(id).u16(LOCKED | (printed && !filterButton ? PRINTED : 0) | looks).zeros(12));
    if (kind === KIND.group) part(6, (part) => part.u16(0));
    if (picture) {
      part(7, (part) => part.u16(picture.embedded || picture.metafile ? 2 : 9));
      part(8, (part) => part.u16(picture.embedded ? (picture.embedded.icon ? 8 : 0) : 1));
    }
    if (CHECKS.has(kind)) part(0x0a, (part) => part.zeros(12));
    if (kind === KIND.radio) part(0x0b, (part) => part.zeros(6));
    if (SCROLLS.has(kind)) part(0x0c, (part) => {
      part.u32(0).u16(number('val')).u16(number('min')).u16(number('max', 100)).u16(number('inc', 1)).u16(number('page', 10))
        .u16(isOn('horiz')).u16(number('dx', 16)).u16(1 | (isOn('noThreeD') << 3));
    });
    if (kind === KIND.note) part(0x0d, (part) => part.zeros(22));
    if (macro) part(4, (part) => writeTokens(part, macro));
    if (picture?.embedded) part(9, (part) => writeEmbedded(part, picture.embedded!));
    if (link && (CHECKS.has(kind) || SCROLLS.has(kind))) part(CHECKS.has(kind) ? 0x14 : 0x0e, (part) => writeTokens(part, link));
    if (CHECKS.has(kind)) part(0x12, (part) => part.u16(index(CHECKED, 'checked')).u16(0).u16(0).u16(isOn('noThreeD')));
    if (kind === KIND.radio) part(0x11, (part) => part.u16(0).u16(isOn('firstButton')));
    if (kind === KIND.edit) {
      part(0x10, (part) => part.u16(index(EDITED, 'editVal')).u16(isOn('multiLine')).u16(isOn('verticalBar')).u16(0));
    }
    if (kind === KIND.groupBox) part(0x0f, (part) => part.u16(0).u16(0).u16(isOn('noThreeD')));
    if (!LISTS.has(kind)) return void out.u32(0);

    // The last part of a list does not say how long it is, and nothing comes behind it
    const selection = index(SELECTED, 'seltype');
    out.u16(0x13).u16(LIST_SIZE).bytes(range ? sized(range) : [0, 0]).u16(items).u16(Math.min(items, number('sel')));
    out.u8((filterButton ? 1 : 0) | (isOn('noThreeD') << 3) | (selection << 4)).u8(filterButton ? FILTER_LIST : OTHER_LIST)
      .u16(0);
    if (kind === KIND.dropDown) {
      out.u16(filterButton ? 2 : index(DROPS, 'dropStyle')).u16(number('dropLines', filterButton ? 20 : 8)).u16(filterButton
        ? 0x57 : 0).u32(0);
    }
    const chosen = new Set((settings.multiSel ?? '').split(/[\s,]+/).map(Number));
    if (selection) for (let i = 1; i <= items; i++) out.u8(chosen.has(i) ? 1 : 0);
  });
}

// An ObjFmla without its size, which is even.
const writeTokens = (out: Writer, tokens: Uint8Array): Writer =>
  out.u16(tokens.length).u32(0).bytes(tokens).zeros(tokens.length & 1);
export const sized = (tokens: Uint8Array): Uint8Array => {
  const content = bytesOf((out) => writeTokens(out, tokens));
  return bytesOf((out) => out.u16(content.length).bytes(content));
};

// Instead of a formula: that there is a storage, by which program, and its number.
function writeEmbedded(out: Writer, { program, storage }: NonNullable<PictureParts['embedded']>): void {
  const name = program.slice(0, 255), content = bytesOf((inner) => {
    inner.u16(5).u32(0).u8(EMBEDDED).u32(0).u8(OF_CONTROL).u8(name.length).u8(0);
    if (!name) return;
    if (isLatin(name)) inner.u8(0).latin(name);
    else inner.u8(1).utf16(name);
  });
  out.u16(content.length + (content.length & 1)).bytes(content).zeros(content.length & 1).u32(storage);
}
