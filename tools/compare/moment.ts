// What a document says about the moment at which it is opened. LibreOffice works out TODAY() and fields of the date when it opens
// a file, so the reference has them of the day it was made, and our pages get them of the same day. No two programs agree on the
// time of day and on random numbers: documents whose pages change with these are left out of a sample's score.
import { mock } from 'node:test';
import type { Drawing } from '../../src/core/drawing/model.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import { calculate } from '../../src/sheets/formula/index.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { updateFields } from '../../src/word/fields/index.ts';
import { fieldName } from '../../src/word/fields/instruction.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { OpenedDocument } from '../documents.ts';

export interface Moment {
  readonly now: Date;
  readonly random: number;                 // what every random number is, from 0 to 1
}

const MOMENTS: ReadonlySet<string> = new Set(['DATE', 'TIME']);
const VOLATILE = /\b(NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY)\s*\(/i;

// Does something with the clock and with chance held at this moment. Not for two things at a time.
export async function heldAt<T>({ now, random }: Moment, work: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ['Date'], now });
  const chance = mock.method(Math, 'random', () => random);
  try {
    return await work();
  } finally {
    chance.mock.restore();
    mock.timers.reset();
  }
}

// The document as a program has it that opens it now.
export async function withPresent(opened: OpenedDocument): Promise<OpenedDocument> {
  if (opened.app === 'word') {
    const which = ({ field }: { readonly field: { readonly instruction: string; readonly locked?: boolean } }): boolean => !field.locked && MOMENTS.has(fieldName(field.instruction));
    return { ...opened, document: updateFields(opened.document as WordDocument, { now: new Date(), which }).document };
  }
  if (opened.app !== 'sheets' || !isVolatile(opened.document as Workbook)) return opened;
  return { ...opened, document: await calculate(opened.document as Workbook) };
}

function isVolatile({ sheets, names = [] }: Workbook): boolean {
  let found = names.some(({ formula }) => VOLATILE.test(formula));
  for (const { grid } of sheets) if (!found) grid.eachFormula((_, __, { formula = '' }) => { found ||= VOLATILE.test(formula); });
  return found;
}

// Whether the pages may be others at another moment: a guess, for it takes long to see. In a workbook also by the headers' &T.
export function mayChange({ app, document }: OpenedDocument): boolean {
  const said = (value: unknown): string => JSON.stringify(value, (key, part: unknown) => (key === 'media' ? undefined : part));
  if (app === 'word') return /"instruction":"[^"]*\b(DATE|TIME)\b/i.test(said(document));
  if (app === 'slides') return /"field":"datetime/.test(said(shown(document as Presentation)));
  const workbook = document as Workbook, others = said({ ...workbook, sheets: workbook.sheets.map(({ grid: _, ...sheet }) => sheet) });
  return isVolatile(workbook) || VOLATILE.test(others) || /&T/i.test(others);
}

// What pages of slides show of them: not the notes, and of layouts and masters not the placeholders, which only say where a date would be.
function shown({ slides, layouts, masters }: Presentation): readonly Drawing[] {
  const behind = [...Object.values(layouts), ...Object.values(masters)].flatMap(({ shapes }) => shapes.filter(({ placeholder }) => !placeholder));
  return [...slides.flatMap(({ shapes }) => shapes), ...behind];
}

// Another time of the same day, and other random numbers than usual.
export function another(now: Date): Moment {
  const later = new Date(now);
  later.setHours((now.getHours() + 7) % 24, (now.getMinutes() + 13) % 60, (now.getSeconds() + 29) % 60);
  return { now: later, random: 0.9 };
}

// But for the tags: each new paragraph has another number.
const drawn = ({ scene }: Page): string => JSON.stringify(scene, (key, value: unknown) => (key === 'tag' ? undefined : value));
export const lookAlike = (some: readonly Page[], others: readonly Page[]): boolean => some.length === others.length && some.every((page, i) => drawn(page) === drawn(others[i]!));
