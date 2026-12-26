// How long it takes to do something to a whole long Word document at once, in an editor that others may be connected to:
//   ./dev light node test/word-edit.speed.ts [part of a name…] [--pages 600] [--runs 3] [--profile command|apply|undo|redo]
// The median of several runs, in milliseconds of the processor, for other programs may be running. Each of these is to take less
// than a second.
import { availableParallelism, loadavg } from 'node:os';
import type { Profiler } from 'node:inspector';
import { Session } from 'node:inspector/promises';
import { parseArgs } from 'node:util';
import { Editor } from '../src/core/edit/index.ts';
import type { Op } from '../src/core/document/op.ts';
import { textLength } from '../src/core/text/text.ts';
import { caret, select, type TextEdit, type TextSelection } from '../src/core/text/edit/index.ts';
import {
  acceptRevisions, changeCase, clearFormatting, copy, deleteSelection, find, formatParagraphs, paste, rejectRevisions, replace, revisionsIn, toggleList, toggleText, tracked, typeText,
} from '../src/word/edit/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { book } from './long-document.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { pages: { type: 'string', default: '600' }, runs: { type: 'string', default: '3' }, profile: { type: 'string' } } });

type Writer = Editor<WordDocument, TextSelection>;
const start = (document: WordDocument): Writer => new Editor<WordDocument, TextSelection>(document, { client: 1 });
const by = { author: 'Ann', date: '2026-01-01T00:00:00Z' };

const clock = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
type Command = (document: WordDocument, all: TextSelection) => TextEdit;
const run = (editor: Writer, all: TextSelection, command: Command): void => { editor.apply(command(editor.document, all).ops as Op[]); };

const replaceAll = (document: WordDocument, selection: TextSelection): TextEdit => replace(document, selection, find(document, { text: 'the' }), { text: 'one' });

// The documents and what was copied are made once, for making them is not what is measured.
const long = book(Number(values.pages)), length = textLength(long.body), all = select(['body'], 0, length), places = find(long, { text: 'the' }).length;
const recorded = start(long);
run(recorded, all, (document, selection) => tracked(document, selection, replaceAll(document, selection), by));
const changed = recorded.document, part = copy(long, select(['body'], 0, Math.round(length / 3)))!;
console.log(`${length} letters in ${long.body.blocks.length} paragraphs and tables, ${places} times "the", ${revisionsIn(changed).length} tracked changes`);

const CASES: Readonly<Record<string, readonly [document: WordDocument, command: Command]>> = {
  'everything bold': [long, (document, selection) => toggleText(document, selection, 'bold')],
  'everything bold, tracked': [long, (document, selection) => tracked(document, selection, toggleText(document, selection, 'bold'), by)],
  'everything centered': [long, (document, selection) => formatParagraphs(document, selection, { align: 'center' })],
  'everything a list': [long, (document, selection) => toggleList(document, selection, 'number')],
  'everything without formatting': [long, clearFormatting],
  'everything in capitals': [long, (document, selection) => changeCase(document, selection, 'upper')],
  'everything deleted': [long, deleteSelection],
  'everything deleted, tracked': [long, (document, selection) => tracked(document, selection, deleteSelection(document, selection), by)],
  'every "the" replaced': [long, replaceAll],
  'every "the" replaced, tracked': [long, (document, selection) => tracked(document, selection, replaceAll(document, selection), by)],
  'all changes accepted': [changed, (document, selection) => acceptRevisions(document, selection)],
  'all changes rejected': [changed, (document, selection) => rejectRevisions(document, selection)],
  'a third of it copied': [long, (document, selection) => (copy(document, select(['body'], 0, Math.round(length / 3))), typeText(document, selection, 'x'))],
  'a third of it pasted': [long, (document) => paste(document, caret(['body'], length >> 1), part)],
};

const profiler = values.profile ? new Session() : undefined;
profiler?.connect();
await profiler?.post('Profiler.enable');
for (const [name, [document, command]] of Object.entries(CASES)) {
  if (positionals.length && !positionals.some((part) => name.includes(part))) continue;
  const times: Record<'command' | 'apply' | 'undo' | 'redo', number[]> = { command: [], apply: [], undo: [], redo: [] };
  let longest = 0;
  for (let i = 0; i < Number(values.runs); i++) {
    const editor = start(document), timed = async <T>(phase: keyof typeof times, run: () => T): Promise<T> => {
      if (values.profile === phase) await profiler!.post('Profiler.start');
      const begin = clock(), result = run();
      times[phase].push(clock() - begin);
      if (values.profile === phase) printProfile((await profiler!.post('Profiler.stop')).profile);
      return result;
    };
    const { ops, selection } = await timed('command', () => command(document, all));
    await timed('apply', () => { editor.apply(ops, { selection }); });
    await timed('undo', () => { editor.undo(); });
    await timed('redo', () => { editor.redo(); });
    longest = Math.max(longest, ops.length);
  }
  const median = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!, all4 = Object.values(times).map(median);
  console.log(`${name.padEnd(32)}${Object.keys(times).map((what, i) => `${what} ${all4[i]!.toFixed(0).padStart(6)}`).join('  ')} ms   ${longest} operations`);
}
console.log(`Load: ${loadavg()[0]!.toFixed(0)} on ${availableParallelism()} processors`);

// What the time went into, by the clock: functions by themselves, and with all that they call.
function printProfile({ nodes, samples = [], timeDeltas = [] }: Profiler.Profile): void {
  const byId = new Map(nodes.map((node) => [node.id, node])), own = new Map<number, number>(), alone = new Map<string, number>(), together = new Map<string, number>();
  samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + timeDeltas[i]! / 1000));
  const nameOf = ({ callFrame: { functionName, url, lineNumber } }: Profiler.ProfileNode): string => `${functionName || '(nameless)'} ${url.split('/repo/').at(-1)}:${lineNumber + 1}`;
  const visit = (id: number, around: ReadonlySet<string>): number => {
    const node = byId.get(id)!, name = nameOf(node), within = new Set(around).add(name);
    const time = (own.get(id) ?? 0) + (node.children ?? []).reduce((sum, child) => sum + visit(child, within), 0);
    alone.set(name, (alone.get(name) ?? 0) + (own.get(id) ?? 0));
    if (!around.has(name)) together.set(name, (together.get(name) ?? 0) + time);
    return time;
  };
  visit(nodes[0]!.id, new Set());
  const sorted = (sums: Map<string, number>): [string, number][] => [...sums].sort(([, a], [, b]) => b - a).slice(0, 24), left = sorted(alone), right = sorted(together);
  for (const [i, [what, time]] of left.entries()) console.log(`${time.toFixed(0).padStart(7)}  ${what.padEnd(60)}${right[i]?.[1].toFixed(0).padStart(7) ?? ''}  ${right[i]?.[0] ?? ''}`);
}
