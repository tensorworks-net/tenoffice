// All commands, on anything, in any order. Whatever one does must be possible, leave a workbook that Excel would open, do
// the same to a shared workbook as to a plain one, and be gone when it is undone. And two people who do such things at the
// same time end up with the same. test/sheets-editing.corpus.ts does it to real workbooks.
import { expect, test } from 'vitest';
import { sessions } from '../../../test/sessions.ts';
import { applyAll } from '../../core/document/op.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { Workbook } from '../model.ts';
import { editWorkbook, repair, SharedWorkbook, validate } from './index.ts';
import type { SheetCommand, SheetSelection } from './selection.ts';
import { random, sheet, workbook } from './testing.ts';
import { anyCommand, isLarge, mistakes, problems } from './trying.ts';

const RUNS = Number(process.env['FUZZ'] ?? 10), FIRST = Number(process.env['SEED'] ?? 1);

const START = workbook([
  sheet('S', {
    A1: 'Name', B1: 'Area', C1: 'Sales', A2: 'x', B2: 'east', C2: 3, A3: 'y', B3: 'west', C3: 1,
    A4: 'z', B4: 'east', C4: '=C2+C3', A5: 'x', B5: 'east', C5: 3, H8: 'end',
    E1: '=SUM(C2:C5)', E2: '=T!B2*2', E3: { formula: 'C2:C3*2', array: 'E3:E4' },
    G1: 'Jan', G2: { value: 44_000, format: { number: 'yyyy-mm-dd' } },
    D7: { formula: 'C2:C4*3', array: 'D7:D9', dynamic: true, value: 9 }, D8: 3, D9: 12,
  }, {
    merges: ['G4:H5'], conditions: [{ ranges: 'C2:C5', priority: 1, rule: { type: 'formula', formulas: ['C2>$E$1'] } }],
    validations: [{ ranges: 'B2:B9', type: 'list', formulas: ['"east,west"'] }],
    comments: [{ id: 'c', cell: 'C3', text: { blocks: [] } }], links: [{ range: 'A2', link: { url: 'https://example.com' } }],
  }),
  sheet('T', { A1: 'Item', B1: 'Price', A2: 'pen', B2: 2, A3: 'ink', B3: '=Pens[@Item]', C3: '=SUM(Pens[Price])', A6: '=S!C2', F1: 'hidden' }, {
    tables: [{ id: 't', name: 'Pens', range: 'A1:B3', columns: [{ name: 'Item' }, { name: 'Price' }], filter: { range: 'A1:B3' } }],
  }),
], { names: [{ name: 'Rate', formula: 'S!$C$2' }], theme: OFFICE_THEME, styles: { Normal: { format: {} } } });

const plain = (book: Workbook): unknown => JSON.parse(JSON.stringify(book));

test('a random name change checks for a conflict in the scope of the chosen name', () => {
  const local = { name: 'Rate', sheet: 'S', formula: '1' };
  const rename = (sheet: string) => anyCommand({
    ...START, names: [local, { name: 'other_0', sheet, formula: '2' }],
  }, () => 0, ['changeName']).result.ops;
  expect(rename('S')).toEqual([]);
  expect(rename('T')).toEqual([{ path: ['names', 0, 'name'], set: 'other_0' }]);
});

test('renaming keeps the original problem with an unsupported defined name formula', () => {
  const book = { ...START, names: [{ name: 'empty_array', formula: '{1,,3}' }] };
  const { result } = anyCommand(book, () => 0, ['changeName']);
  expect([...problems(book)]).toEqual(['empty_array: defined name is {1,,3}']);
  expect([...mistakes(book, result)]).toEqual(['other_0: defined name is {1,,3}']);
});

test(`${RUNS} random sessions leave workbooks that are right`, () => {
  const found = new Map<string, string>(); // the first of each kind
  for (const seed of sessions(FIRST, RUNS)) {
    const dice = random(seed), done: string[] = [];
    let book: Workbook = START;
    for (let step = 0; step < 25; step++) {
      const { label, result, time } = anyCommand(book, dice);
      const wrong = time > 2000 ? ['takes very long'] : []; // whole columns are not a million cells
      if (!result.ops.length && !wrong.length) continue;
      done.push(label);
      wrong.push(...mistakes(book, result));
      for (const mistake of wrong) {
        const kind = `${label.split(' ')[0]}: ${mistake.replace(/[A-Z]+\d+(:[A-Z]+\d+)?|\d+/g, '')}`;
        if (!found.has(kind)) found.set(kind, `seed ${seed}, step ${step}: ${done.slice(-3).join(', then ')}: ${mistake}`);
      }
      if (wrong.length) break;
      const next = applyAll(book, result.ops);
      if (!isLarge(next)) book = next;
    }
  }
  expect([...found.values()]).toEqual([]);
}, 15_000 * RUNS);

test(`${RUNS} random sessions of two people end the same`, () => {
  const start = plain(START);
  for (const seed of sessions(FIRST, RUNS)) {
    const dice = random(seed), people = [1, 2].map((client) => editWorkbook<SheetSelection>(START, { client })), done: string[] = [];
    for (let step = 0; step < 30; step++) {
      const who = dice(2), me = people[who]!;
      if (!dice(5)) me.merge(JSON.parse(JSON.stringify(people[1 - who]!.changes(me.version))));
      else if (!dice(6)) me.undo();
      else if (me.document.sheets.length) {  // each may have deleted one of the last two
        const { label, result } = anyCommand(me.document, dice);
        if (isLarge(applyAll(me.document, result.ops))) continue;
        done.push(`${who}: ${label}`);
        me.apply(result.ops, result.selection ? { selection: (result as SheetCommand).selection } : {});
      }
    }
    const meet = (): void => {
      for (const from of people) for (const to of people) if (from !== to) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
      expect(plain(people[1]!.document), `seed ${seed}: ${done.join(', then ')}`).toEqual(plain(people[0]!.document));
    };
    meet();
    // What they came to together is put right by one of them, or by both at once.
    for (const person of seed % 2 ? people : [people[0]!]) {
      const right = repair(person.document);
      expect([...validate(applyAll(person.document, right))], `seed ${seed}: ${done.join(', then ')}`).toEqual([]);
      if (right.length) person.apply(right);
    }
    meet();
    // Nobody can undo what the other one has gone on with. But if it is all taken back, nothing is left.
    const changes = people[0]!.changes(), copies = [1, 2].map((client) => new SharedWorkbook(START, client));
    for (const copy of copies) {
      copy.merge(changes);
      const own = changes.filter(({ client, ops }) => client === copy.client && !ops.some((op) => 'undo' in op));
      copy.toggle(own.map(({ client, seq }) => [client, seq, 1]), true);
    }
    copies[0]!.merge(copies[1]!.changes(copies[0]!.version));
    expect(plain(copies[0]!.document), `seed ${seed}, all undone`).toEqual(start);
    for (const person of people) while (person.canUndo) person.undo();
    meet();
  }
}, 15_000 * RUNS);
