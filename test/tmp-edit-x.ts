import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyAll } from '../src/core/document/op.ts';
import { random } from '../src/sheets/edit/testing.ts';
import { anyCommand, isLarge, mistakes, problems } from '../src/sheets/edit/trying.ts';
import { xlsx } from '../src/sheets/xlsx/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
const [wanted, seed, until] = process.argv.slice(2);
const one = (await corpus()).find(({ path }) => path.endsWith(wanted!))!;
let book = await xlsx.read!(readFileSync(join(LAB, 'corpus', one.path)), {});
const known = new Set(problems(book));
const dice = random(Number(seed) * 1e6 + Number.parseInt(one.sha256.slice(0, 6), 16));
for (let step = 0; step < 20; step++) {
  try {
    const { label, result } = anyCommand(book, dice);
    if (!result.ops.length) continue;
    const next = applyAll(book, result.ops), wrong = [...isLarge(book) ? problems(next) : mistakes(book, result)].filter((p) => !known.has(p));
    console.log(label, wrong.length ? wrong : '');
    if (label.startsWith(until!) || wrong.length) {
      const [, i] = result.ops[0]!.path as [string, number];
      console.log(JSON.stringify(result.ops, (_, v) => v instanceof Uint8Array ? 'bytes' : v).slice(0, 2500));
      console.log('merges', book.sheets[i]?.merges, 'drawings', JSON.stringify(book.sheets[i]?.drawings?.map(({ anchor, move }) => ({ anchor, move })))?.slice(0, 900));
      console.log('comments', JSON.stringify(book.sheets[i]?.comments?.map(({ cell, box }) => ({ cell, box })))?.slice(0, 400));
      console.log('cells', [...book.sheets[i]!.grid.cells()].slice(0, 24).map(([r, c, x]) => `${r},${c}:${JSON.stringify(x.formula ?? x.value)}`).join(' '));
    }
    if (wrong.length || isLarge(next) !== isLarge(book)) continue;
    book = next;
  } catch (error) { console.log(String(error)); }
}
