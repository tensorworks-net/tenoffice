// What an object on a sheet is for Excel (the Obj record): a chart, a note, something embedded, a form control with its
// settings, or just a shape. Its parts follow each other, each with a number and a size.
import { serialize, xml } from '../../../core/package/xml.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { readCharacters } from '../../../core/ole/biff/text.ts';

export const KIND = {
  group: 0, line: 1, rectangle: 2, oval: 3, arc: 4, chart: 5, text: 6, button: 7, picture: 8, polygon: 9, checkBox: 0x0b,
  radio: 0x0c, edit: 0x0d, label: 0x0e, dialog: 0x0f,
  spinner: 0x10, scrollBar: 0x11, list: 0x12, groupBox: 0x13, dropDown: 0x14, note: 0x19, art: 0x1e,
} as const;
// As a form control's settings call it in SpreadsheetML.
export const CONTROLS: Readonly<Record<number, string>> = {
  [KIND.button]: 'Button', [KIND.checkBox]: 'CheckBox', [KIND.radio]: 'Radio', [KIND.edit]: 'EditBox', [KIND.label]: 'Label',
  [KIND.dialog]: 'Dialog', [KIND.spinner]: 'Spin',
  [KIND.scrollBar]: 'Scroll', [KIND.list]: 'List', [KIND.groupBox]: 'GBox', [KIND.dropDown]: 'Drop',
};

export interface EmbeddedPicture {
  readonly program?: string;
  readonly link?: string;                  // a formula: the cells it shows, or a name from another program
  readonly position?: number;              // names the storage, or is where the control's data begins
  readonly size?: number;                  // of a control's data
  readonly icon?: boolean;
  readonly isControl?: boolean;
}

export interface SheetObject {
  readonly kind: number;
  readonly id: number;
  readonly printed: boolean;
  readonly locked: boolean;
  readonly isAuxiliary: boolean;           // put there by Excel, such as the buttons of filters
  readonly macro?: string;
  readonly picture?: EmbeddedPicture;
  readonly control?: string;               // XML
}

// Gives the text of a formula of so many bytes, which the reader is on.
export type ReadFormula = (reader: Reader, size: number) => string;

const COMMON = 0x15, END = 0, MACRO = 4, PICTURE_FLAGS = 8, PICTURE = 9, SCROLL = 0x0c, LINK = 0x0e, GROUP_BOX = 0x0f;
const EDIT = 0x10, RADIO = 0x11, CHECK = 0x12, LIST = 0x13, CHECK_LINK = 0x14;
const EMBEDDED = 2;                        // the token that begins the formula of what is in the file
const CHECKED = [undefined, 'Checked', 'Mixed'], SELECTION = [undefined, 'multi', 'extended'];
const DROP_STYLES = [undefined, 'comboedit', 'simple'];

export function readObject(reader: Reader, formula: ReadFormula): SheetObject {
  reader.skip(4);
  const kind = reader.u16(), id = reader.u16(), flags = reader.u16();
  const settings: Record<string, string | number | boolean | undefined> = {};
  let macro: string | undefined, picture: EmbeddedPicture | undefined, pictureFlags = 0;
  reader.skip(12);
  try {
    while (reader.left >= 4) {
      const type = reader.u16(), size = reader.u16();
      if (type === END) break;
      if (type === LIST) {
        readList(reader, kind, settings, formula);
        break;
      }
      const part = reader.sub(Math.min(size, reader.left));
      if (type === MACRO) macro = readObjectFormula(part, formula);
      else if (type === PICTURE_FLAGS) pictureFlags = part.u16();
      else if (type === PICTURE) picture = readPicture(part, pictureFlags, formula);
      else if (type === LINK || type === CHECK_LINK) settings.fmlaLink = readObjectFormula(part, formula);
      else if (type === CHECK) {
        Object.assign(settings, { checked: CHECKED[part.u16()], noThreeD: (part.skip(4).u16() & 1) !== 0 || undefined });
      } 
      else if (type === RADIO) settings.firstButton = part.skip(2).u16() !== 0 || undefined;
      else if (type === GROUP_BOX) settings.noThreeD = (part.skip(4).u16() & 1) !== 0 || undefined;
      else if (type === EDIT) {
        Object.assign(settings, {
          editVal: EDIT_KINDS[part.u16()], multiLine: part.u16() !== 0 || undefined, verticalBar: part.u16() !== 0 || undefined,
        });
      } 
      else if (type === SCROLL
        && (kind === KIND.spinner || kind === KIND.scrollBar || kind === KIND.dropDown || kind === KIND.list)) {
        const [val, min, max, inc, page, horiz, dx] = Array.from({ length: 7 }, (_, i) => (i ? part.i16() : part.skip(4).i16()));
        const hasRange = kind === KIND.spinner || kind === KIND.scrollBar;
        Object.assign(settings, { dx },
          hasRange && {
            val, min: min || undefined, max, inc: inc === 1 ? undefined : inc, page, horiz: horiz ? true : undefined,
          }, part.u16() & 8 && { noThreeD: true });
      }
    }
  } catch (error) {                        // what was read before is still good
    if (!(error instanceof RangeError)) throw error;
  }
  const name = CONTROLS[kind];
  return {
    kind, id, printed: (flags & 0x10) !== 0, locked: (flags & 1) !== 0, isAuxiliary: (flags & 0x100) !== 0,
    ...(macro && { macro }), ...(picture && { picture }),
    ...(name && { control: serialize(xml('x14:formControlPr', { objectType: name, ...settings, lockText: true })) }),
  };
}
const EDIT_KINDS = [undefined, 'integer', 'number', 'reference', 'formula'];

// An ObjFmla, behind its size: how long the tokens are, four bytes, and the tokens. For the formula of what is embedded the
// name of the program is behind them.
export function readObjectFormula(reader: Reader, formula: ReadFormula): string | undefined {
  const tokens = reader.left >= 6 ? reader.u16() & 0x7fff : 0;
  return tokens ? formula(reader.skip(4), tokens) || undefined : undefined;
}

function readPicture(reader: Reader, flags: number, formula: ReadFormula): EmbeddedPicture | undefined {
  const size = reader.u16(), inner = reader.sub(size);
  const looks = { ...(flags & 8 && { icon: true }), ...(flags & 0x10 && { isControl: true }) };
  if (!size) return undefined;
  const tokens = inner.u16() & 0x7fff, token = inner.skip(4).data[inner.at];
  if (token !== EMBEDDED) return { link: formula(inner, tokens), ...looks };
  inner.skip(tokens);
  const length = inner.left >= 3 && inner.u8() === 3 ? inner.u8() : 0;
  const program = length ? readCharacters(inner.skip(1), length, inner.u8()) : '';
  const position = reader.left >= 4 ? reader.u32() : undefined;
  const dataSize = reader.left >= 4 && flags & 0x20 ? reader.u32() : undefined;
  return {
    ...(program && { program }), ...(position !== undefined && { position }), ...(dataSize !== undefined && { size: dataSize }),
    ...looks,
  };
}

function readList(
  reader: Reader, kind: number, settings: Record<string, string | number | boolean | undefined>, formula: ReadFormula,
): void {
  settings.fmlaRange = readObjectFormula(reader.sub(Math.min(reader.u16(), reader.left)), formula);
  const count = reader.u16(), selected = reader.u16(), flags = reader.u16();
  Object.assign(settings, {
    sel: selected || undefined, noThreeD: (flags & 8) !== 0 || undefined, seltype: SELECTION[(flags >> 4) & 3],
  });
  reader.skip(2);
  if (kind === KIND.dropDown) {
    const style = reader.u16() & 3, lines = reader.u16();
    Object.assign(settings, { dropStyle: DROP_STYLES[style], dropLines: lines });
  } else if (settings.seltype) {
    const chosen = reader.left >= count ? reader.skip(reader.left - count).bytes(count) : new Uint8Array();
    settings.multiSel = Array.from(chosen, (is, i) => (is ? i + 1 : 0)).filter(Boolean).join(', ') || undefined;
  }
}
