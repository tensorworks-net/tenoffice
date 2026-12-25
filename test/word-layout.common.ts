// What the corpus scripts of the layout of Word documents share: running each file in another process, so that one that hangs
// costs only itself, and following random edits.
import { type ChildProcess, fork } from 'node:child_process';
import { equal } from '../src/core/equal.ts';
import type { Item, Scene } from '../src/core/paint/scene.ts';
import { isParagraph, paragraph, richText, run } from '../src/core/text/text.ts';
import { layoutDocument, paintPage, type WordLayout, type WordLayoutOptions } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';

// ---- processes ----

type Failed = { readonly error: string };

// Gives every task to a process that runs `file` and calls `answer` there.
export async function ask<Task extends object, Result extends object>(file: string, tasks: readonly Task[],
  { jobs, seconds }: { readonly jobs: number; readonly seconds: number },
  done: (task: Task, result: Result | Failed) => void): Promise<void> {
  const waiting = tasks.values();
  await Promise.all(Array.from({ length: jobs }, async () => {
    let child: ChildProcess | undefined;
    for (const task of waiting) {
      child ??= await started(file);
      const result = await answerOf<Result>(child, task, seconds);
      if (typeof result === 'string') { child.kill('SIGKILL'); child = undefined; }
      done(task, typeof result === 'string' ? { error: result } : result);
    }
    child?.disconnect();
  }));
}

async function started(file: string): Promise<ChildProcess> {
  const child = fork(file, { execArgv: ['--max-old-space-size=1500', '--disable-warning=ExperimentalWarning'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await new Promise((done) => child.once('message', done));
  return child;
}

// As text: what became of the process.
const answerOf = <Result>(child: ChildProcess, task: object, seconds: number): Promise<Result | string> => new Promise((done) => {
  const end = (result: Result | string): void => { clearTimeout(timer); child.removeAllListeners(); done(result); };
  const timer = setTimeout(() => end(`took more than ${seconds} s`), seconds * 1000);
  child.once('message', (result) => end(result as Result)).once('exit', (code, signal) => end(`the process ended with ${signal ?? code}`));
  child.send(task);
});

export function answer<Task, Result>(run: (task: Task) => Promise<Result>): void {
  process.on('message', (task: Task) => {
    run(task).catch((error: Error): Failed => ({ error: described(error) })).then((result) => process.send!(result));
  });
  process.send!('ready');
}

// Its message and the first of our files that it went through.
function described({ name, message, stack = '' }: Error): string {
  const place = /((?:src|test)\/[^)\s]+)/.exec(stack.split('\n').slice(1).join('\n'))?.[1] ?? '';
  return `${name}: ${message.slice(0, 120)} ${place}`;
}

// ---- following edits ----

// Random edits. After two of three only some pages are asked for, as when somebody types on while the rest is still being laid
// out; after the third all pages have to look like those of the same document laid out anew.
export function followsEdits(from: WordLayout, options: WordLayoutOptions): string | undefined {
  const difference = options.pageless ? stripsDiffer : pagesDiffer;
  let seed = 7, layout = from, done = '';
  const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
  for (let i = 0; i < 12; i++) {
    const { document } = layout, { blocks } = document.body, at = random(blocks.length), block = blocks[at]!,
      kind = ['type', 'insert', 'remove', 'type'][random(4)]!;
    let next = blocks;
    if (kind === 'type' && isParagraph(block)) next = blocks.with(at,
      { ...block, content: [...block.content, run(' some more words that were typed at the end of it')] });
    else if (kind === 'insert') next = blocks.toSpliced(at, 0, paragraph('A new paragraph.'));
    else if (kind === 'remove' && isParagraph(block) && !block.props.section && at < blocks.length - 1) next = blocks.toSpliced(at, 1);
    const edited: WordDocument = { ...document, body: richText(next) };
    done += ` ${kind} at ${at} of ${blocks.length},`;
    layout = layout.update(edited);
    if (i % 3 < 2) { layout.pageAt(random(from.pages.length)); continue; }
    layout.finish();
    const anew = layoutDocument(edited, options).finish();
    const differs = difference(layout, anew);
    if (differs) return `${done} ${differs}`;
  }
  return undefined;
}

function pagesDiffer(layout: WordLayout, anew: WordLayout): string | undefined {
  if (anew.pages.length !== layout.pages.length) return `${layout.pages.length} pages, anew ${anew.pages.length}`;
  const wanted = new Map<string, string>(), found = new Map<string, string>();
  const page = anew.pages.findIndex((one, i) => !equal(withOrder(paintPage(anew.context, one).scene, wanted),
    withOrder(paintPage(layout.context, layout.pages[i]!).scene, found)));
  return page < 0 ? undefined : `page ${page + 1} differs`;
}

// Tables are numbered as they are painted, so that one on several pages is known to be the same. Another layout has other
// numbers: what counts is where they come again.
const withOrder = (scene: Scene, known: Map<string, string>): Scene => scene.map((item): Item => {
  if (item.type !== 'group') return item;
  const { tag } = item, items = withOrder(item.items, known);
  if (tag?.id === undefined) return { ...item, items };
  const [table = '', ...rest] = tag.id.split(' ');
  if (!known.has(table)) known.set(table, `${known.size}`);
  return { ...item, items, tag: { ...tag, id: [known.get(table), ...rest].join(' ') } };
});

// Stretches need not end at the same places, but what is in them has to be at the same heights.
function stripsDiffer(layout: WordLayout, anew: WordLayout): string | undefined {
  const lines = stripOf(layout), wanted = stripOf(anew);
  const named = (line: Placed | undefined): string => (line ? `"${line.what}" at ${line.y.toFixed(1)}` : 'nothing');
  const at = Array.from({ length: Math.max(lines.length, wanted.length) }).findIndex((_, i) =>
    lines[i]?.what !== wanted[i]?.what || Math.abs(lines[i]!.y - wanted[i]!.y) > 0.1);
  return at < 0 ? undefined : `${named(lines[at])}, anew ${named(wanted[at])}`;
}

interface Placed { readonly y: number; readonly what: string }

function stripOf({ pages }: WordLayout): readonly Placed[] {
  const found: Placed[] = [];
  const add = (y: number, what: string): void => { found.push({ y, what }); };
  let top = 0;
  for (const { bands, notes, height } of pages) {
    for (const { blocks, floats, y } of [...bands.flatMap(({ columns }) => columns), ...notes.map(({ content }) => content)]) {
      for (const float of floats) add(top + y + float.y, `float at ${float.x.toFixed(1)}`);
      for (const block of blocks) {
        if (block.type === 'table') for (const row of block.rows) add(top + y + block.y + row.y, `row ${row.row}`);
        if (block.type !== 'paragraph') continue;
        const { lines: own } = block.layout, first = own[block.first]!.top;
        for (const line of own.slice(block.first, block.last)) {
          add(top + y + block.y + block.textTop + line.top - first, line.fragments.map(({ text = '' }) => text).join(''));
        }
      }
    }
    top += height;
  }
  return found.toSorted((a, b) => (a.what === b.what ? a.y - b.y : a.what < b.what ? -1 : 1));
}
