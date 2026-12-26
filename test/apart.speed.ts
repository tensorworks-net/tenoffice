// How long it takes to come together again after days without a network, and what comes of it: what is there twice, torn apart or lost.
//
//   ./dev light node test/apart.speed.ts [word|sheets|slides] [2000 on a plane] [5000 of the others] [seed]
import { apart, findings, type Trade } from './apart.ts';
import { ordering } from './apart-sheets.ts';
import { presenting } from './apart-slides.ts';
import { writing } from './apart-word.ts';
import { equal } from '../src/core/equal.ts';
import { decodeChanges, encodeChanges } from '../src/core/edit/binary/index.ts';

const TRADES = { word: writing, sheets: ordering, slides: presenting };
const [which = '', alone = 2000, together = 5000, seed = 1] = process.argv.slice(2).map((text, i) => (i ? Number(text) : text)) as [string?, number?, number?, number?];

function timed<T>(what: string, act: () => T): T {
  const began = performance.now(), result = act();
  console.log(`  ${what.padEnd(60)} ${(performance.now() - began).toFixed(0).padStart(6)} ms`);
  return result;
}

function show<D>(name: string, trade: Trade<D>): void {
  console.log(`${name}: ${alone} edits by one, ${together} by ten others`);
  const { ann: { editor: ann }, team, room } = timed('all that work', () => apart(trade, { alone, together, seed })), before = { alone: ann.document, together: room.document };
  const here = timed('hers are written', () => encodeChanges(ann.changes(room.version))), there = timed('theirs are written', () => encodeChanges(room.changes(ann.version)));
  console.log(`  ${here.length >> 10} KB and ${there.length >> 10} KB`);
  const theirs = timed('she reads theirs', () => decodeChanges(there)), hers = timed('they read hers', () => decodeChanges(here));
  timed('and takes them in', () => ann.merge(theirs));
  timed('they take hers in, in the room', () => room.merge(hers));
  timed('and one of them, who has undone things', () => team[0]!.editor.merge(hers));
  const { version } = room;
  timed('she makes room for what both have written in one place', () => ann.reunite({}));
  const more = ann.changes(version);
  timed('and that comes to the others', () => { for (const one of [room, team[0]!.editor]) one.merge(more); });
  console.log(`  ${equal(ann.document, room.document) && equal(team[0]!.editor.document, room.document) ? 'all have the same' : 'THEY DO NOT HAVE THE SAME'}`);
  for (const [what, all] of Object.entries(findings(trade, { original: trade.original(), ...before, document: room.document, ann, room }))) {
    console.log(`  ${what}: ${all.length || 'none'}`);
    for (const one of all.slice(0, 12)) console.log(`      ${one.slice(0, 200)}`);
  }
}

if (!which || which === 'word') show('word', TRADES.word);
if (!which || which === 'sheets') show('sheets', TRADES.sheets);
if (!which || which === 'slides') show('slides', TRADES.slides);
