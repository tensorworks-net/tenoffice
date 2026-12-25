// Form controls of Excel 5 and 95, whose objects have no parts with numbers: what a control of a kind has is always in the
// same order. This is what files show.
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import {
  CHECKED, controlXml, editSettings, KIND, readList, readObjectFormula, scrollSettings, type ControlSettings, type ReadFormula,
} from './objects.ts';

// How many bytes that say nothing new stand in front of the name, whether the control has a scroll bar in front of them,
// a cell that it is linked to, and a text; and what ends it.
interface Layout {
  readonly skipped: number;
  readonly scrolls?: boolean;
  readonly linked?: boolean;
  readonly texts?: boolean;
  readonly end?: (reader: Reader, formula: ReadFormula) => ControlSettings;
}

const isFlat = (reader: Reader): true | undefined => (reader.u16() & 1) !== 0 || undefined;
const checked = (reader: Reader): ControlSettings => ({ checked: CHECKED[reader.u16()], noThreeD: isFlat(reader.skip(4)) });

const LAYOUTS: Readonly<Record<number, Layout>> = {
  [KIND.checkBox]: { skipped: 32, linked: true, texts: true, end: checked },
  [KIND.radio]: {
    skipped: 44, linked: true, texts: true,
    end: (reader) => ({ ...checked(reader), firstButton: reader.skip(2).u16() !== 0 || undefined }),
  },
  [KIND.edit]: { skipped: 26, texts: true, end: editSettings },
  [KIND.groupBox]: { skipped: 38, texts: true, end: (reader) => ({ noThreeD: isFlat(reader.skip(4)) }) },
  [KIND.spinner]: { skipped: 0, scrolls: true, linked: true },
  [KIND.scrollBar]: { skipped: 0, scrolls: true, linked: true },
  [KIND.list]: {
    skipped: 24, scrolls: true, linked: true, end: (reader, formula) => readList(reader, KIND.list, formula),
  },
  [KIND.dropDown]: {
    skipped: 46, scrolls: true, linked: true, end: (reader, formula) => readList(reader, KIND.dropDown, formula),
  },
};

export interface OldControl { readonly name?: string; readonly macro?: string; readonly text?: string; readonly control: string }

// `characters` reads so many of them, and `readName` the name if there is one. The reader is behind the frame.
export function readOldControl(
  kind: number, reader: Reader, formula: ReadFormula, characters: (reader: Reader, count: number) => string,
  readName: () => string,
): OldControl | undefined {
  const layout = LAYOUTS[kind];
  if (!layout) return undefined;
  const settings: ControlSettings = layout.scrolls ? scrollSettings(reader, kind) : {};
  const linked = (): string | undefined => readObjectFormula(reader.sub(Math.min(reader.u16(), reader.left)), formula);
  reader.skip(layout.skipped);
  const name = readName(), macro = linked(), link = layout.linked ? linked() : undefined;
  const length = layout.texts ? reader.u16() : 0, text = characters(reader, length);
  if (length % 2) reader.skip(1);
  const control = controlXml(kind, { ...settings, fmlaLink: link, ...layout.end?.(reader, formula) });
  return { ...(name && { name }), ...(macro && { macro }), ...(text && { text }), control: control! };
}
