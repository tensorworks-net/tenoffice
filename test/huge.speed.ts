// What others notice when somebody does something huge: Bob pastes 300 pages into 300 pages that Ann is writing in, and Cathy
// reads what she writes.
//
//   ./dev node test/huge.speed.ts [part of a name…]
//
// The server and each of the three are processes of their own. Ann's and Cathy's pages show what is in sight at every change, as
// those of examples/together do. How long something keeps others waiting is time of the processor. The rest is that of a clock, so
// the machine should have little else to do.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '../examples/together/connect.ts';
import { filesIn } from '../examples/together/files.ts';
import { sheetOfSales } from '../examples/sheets/export.ts';
import { Link, memoryStorage, Room, type Documents, type Storage } from '../src/collab/index.ts';
import { unpack } from '../src/collab/message.ts';
import type { Edit, Op } from '../src/core/document/op.ts';
import { painters } from '../src/core/drawing/paint/testing.ts';
import { decodeChanges } from '../src/core/edit/binary/index.ts';
import { countOf } from '../src/core/edit/typing.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { textLength } from '../src/core/text/text.ts';
import * as sheets from '../src/sheets/edit/index.ts';
import { paintWindow, prepare, SheetTiles, windowOf } from '../src/sheets/layout/index.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { bullets, createPresentation, type Presentation } from '../src/slides/index.ts';
import * as slides from '../src/slides/edit/index.ts';
import { paintSlide } from '../src/slides/layout/index.ts';
import * as word from '../src/word/edit/index.ts';
import { layoutDocument, paintPage, type WordLayout } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { book } from './long-document.ts';
import { heardBy, pause, serve, show, spread, start, tell, told, type Figures } from './processes.ts';

// What somebody writes in, how it is shown, and what Ann writes: `i` is how many letters she has written.
interface World<D> {
  readonly documents: Documents<D>;
  view(document: D): Promise<(document: D, ops: readonly Op[], soon: () => void) => void>;
  letter(document: D, i: number): Op;
}
interface Deed<D> {
  readonly world: World<D>;
  original(): D;
  command(document: D): Edit<unknown>;
}
type Any = Deed<unknown>;
const deed = <D>(world: World<D>, original: () => D, command: (document: D) => Edit<unknown>): Any => ({ world, original, command } satisfies Deed<D> as unknown as Any);

const fonts = fixedFonts();
const text: World<WordDocument> = {
  documents: { edit: word.editDocument },
  async view(start) {
    let layout: WordLayout = layoutDocument(start, { fonts, ...painters }).finish(), stop = (): void => {};
    return (document, _, soon) => {
      if (document !== layout.document) {
        stop();
        layout = layout.update(document);
        stop = layout.finishLater(soon);
      }
      const page = layout.pageAt(2);
      if (page) paintPage(layout.context, page);
    };
  },
  letter: (_, i) => ({ path: ['body'], delta: [{ retain: 5000 + i }, { insert: 'etaoin shrdlu '[i % 14]! }] }),
};
const cells: World<Workbook> = {
  documents: sheets.workbooks,
  async view(start) {
    const environment = await prepare(start, { fonts, ...painters }), tiles = new SheetTiles();
    return (document, ops) => {
      environment.cells.update(document, ops);
      void environment.cells.finish().then(() => {
        tiles.refresh();
        paintWindow(document, 0, windowOf(document, 0, { row: 0, column: 0 } as never, { width: 1000, height: 600 }, environment), environment, { tiles });
      });
    };
  },
  letter: (_, i) => ({ path: ['sheets', 0, 'grid'], edit: { cells: [[i, 30, { value: i }]] } }),
};
const pictures: World<Presentation> = {
  documents: { edit: slides.editPresentation },
  view: async () => (document) => void paintSlide(document, document.slides[0]!, { fonts, ...painters }),
  letter: ({ slides: [slide] }, i) => ({ path: ['slides', 0, 'shapes', slide!.shapes.findIndex((shape) => 'text' in shape), 'text'], delta: [{ retain: i }, { insert: 'x' }] }),
};

const all = (document: WordDocument) => word.select(['body'], 0, textLength(document.body));
const pages = (): WordDocument => book(300);
const deck = (count: number): Presentation => createPresentation({ slides: Array.from({ length: count }, (_, i) =>
  ({ title: `Slide ${i}`, content: bullets(Array.from({ length: 8 }, (_, j) => `Something that is said on slide ${i} as the point ${j}`)) })) });
const pasted = (count: number) => (document: Workbook): Edit<unknown> =>
  sheets.paste(document, sheets.select(0, 'M1'), sheets.copy(sheetOfSales(count), sheets.select(0, `A1:J${count + 1}`))!);

const DEEDS: Readonly<Record<string, Any>> = {
  'nothing at all': deed(text, pages, () => ({ ops: [], selection: undefined })),
  '300 pages pasted into 300': deed(text, pages, (document) => word.paste(document, word.select(['body'], textLength(document.body) >> 1), word.copy(pages(), all(pages()))!)),
  'every "the" of 300 pages replaced': deed(text, pages, (document) => word.replace(document, all(document), word.find(document, { text: 'the' }), { text: 'one' })),
  '300 pages made bold': deed(text, pages, (document) => word.toggleText(document, all(document), 'bold')),
  '300 pages deleted, but for the first': deed(text, pages, (document) => word.deleteSelection(document, word.select(['body'], 10_000, textLength(document.body)))),
  '50,000 cells pasted': deed(cells, () => sheetOfSales(100), pasted(5000)),
  '50,000 cells sorted': deed(cells, () => sheetOfSales(5000), (document) => sheets.sortByColumn(document, sheets.select(0, 'D2'))),
  '200,000 cells pasted': deed(cells, () => sheetOfSales(100), pasted(20_000)),
  '200,000 cells sorted': deed(cells, () => sheetOfSales(20_000), (document) => sheets.sortByColumn(document, sheets.select(0, 'D2'))),
  '100 slides pasted behind 100': deed(pictures, () => deck(100), (document) => slides.pasteSlides(document, slides.selectSlides(99), slides.copySlides(deck(100), slides.selectSlides(...Array.from({ length: 100 }, (_, i) => i)))!)),
};

const [role = '', which = '', where = ''] = process.argv.slice(2), now = (): number => performance.timeOrigin + performance.now();
const linkTo = ({ world }: Any, hears: (message: Uint8Array) => void = () => {}): Promise<Link<unknown>> =>
  Link.open<unknown>({ ...world.documents, storage: memoryStorage(), connect: async () => {
    const connection = await connect(`${where}/?person=${role}`);
    return heardBy(connection, { up: () => {}, down: hears });
  } });
async function isOnline(link: Link<unknown>): Promise<void> { while (!link.state.isOnline) await pause(20); }

// The longest that something else has to wait here from now on, in time of the processor.
function gaps(): { longest(): number } {
  const clock = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
  let last = clock(), longest = 0;
  setInterval(() => { const next = clock(); longest = Math.max(longest, next - last); last = next; }, 1);
  return { longest: () => longest };
}

const ROLES: Readonly<Record<string, (deed: Any) => Promise<void>>> = {
  async server({ world, original }) {
    const files = filesIn(where), storage: Storage = { ...files, append: async (name, bytes) => {
      const start = performance.now();
      await files.append(name, bytes);
      storing = Math.max(storing, performance.now() - start);
    } };
    let storing = 0;
    const room = await Room.open<unknown>({ ...world.documents, storage, original });
    tell({ port: await serve(room) });
    await told();
    const { longest } = gaps();
    await told();
    tell({ longest: longest(), storing });
  },
  async bob(one) {
    const link = await linkTo(one);
    await isOnline(link);
    const editor = link.editor!;
    one.command(editor.document);          // which has been done before
    tell({});
    await told();
    const start = performance.now(), { ops, selection } = one.command(editor.document), made = performance.now();
    editor.apply(ops as Op[], { selection });
    const applied = performance.now(), { longest } = gaps();
    while (link.state.unsaved) await pause(1);
    const stored = performance.now();
    await told();
    tell({ command: made - start, apply: applied - made, stored: stored - applied, longest: longest(), client: editor.client });
  },
  // Ten letters a second, each shown at once.
  async ann(one) {
    const link = await linkTo(one);
    await isOnline(link);
    const editor = link.editor!, draw = await one.world.view(editor.document), typed: Record<string, number> = {};
    let isAsked = false, longest = 0, i = 0, isOver = false;
    const soon = (): void => { if (!isAsked) { isAsked = true; setTimeout(() => { isAsked = false; draw(editor.document, [], soon); }); } };
    editor.on(({ ops, document }) => { if (one.world.documents === cells.documents) draw(document, ops, soon); else soon(); });
    tell({ client: editor.client });
    await told();
    const seen = gaps();
    void told().then(() => { isOver = true; });
    for (; !isOver; await pause(100)) {
      const asked = performance.now();
      editor.apply(one.world.letter(editor.document, i++));
      typed[i] = now();
      longest = Math.max(longest, performance.now() - asked);
    }
    tell({ ...typed, longest: seen.longest(), typing: longest });
  },
  // When each of Ann's letters is there.
  async cathy(one) {
    let count = 0, came = 0;
    const there: Record<string, number> = {}, ann = Number(process.argv[5]), link = await linkTo(one, (message) => {
      if (message.length > 10_000) return;
      const changes = unpack(message).parts('changes').flatMap(decodeChanges).filter(({ client }) => client === ann);
      for (const change of changes) for (let last = change.seq + countOf(change) - 1; came < last;) there[`came ${++came}`] = now();
    });
    await isOnline(link);
    const editor = link.editor!;
    editor.on(() => { for (const known = editor.version[ann] ?? 0; count < known;) there[++count] = now(); });
    tell({});
    await told();
    const { longest } = gaps();
    await told();
    tell({ ...there, longest: longest() });
  },
};

if (Object.hasOwn(ROLES, role)) await ROLES[role]!(DEEDS[which]!);
else for (const name of Object.keys(DEEDS).filter((name) => process.argv.length < 3 || process.argv.slice(2).some((part) => name.includes(part)))) {
  const directory = await mkdtemp(join(tmpdir(), 'huge-')), file = import.meta.filename;
  const server = await start(file, 'server', name, directory), url = `http://127.0.0.1:${server.said['port']}`;
  const [ann, bob] = [await start(file, 'ann', name, url), await start(file, 'bob', name, url)], cathy = await start(file, 'cathy', name, url, String(ann.said['client']));
  const everybody = [server, ann, bob, cathy];
  for (const { ask } of [server, ann, cathy]) ask();
  await pause(1000);
  bob.ask();
  await pause(8000);
  const figures = everybody.map(({ next }) => next());
  bob.ask();
  ann.ask();
  await pause(1000);
  for (const { ask } of [server, cathy]) ask();
  const [s, a, b, c] = await Promise.all(figures) as [Record<string, number>, Record<string, number>, Record<string, number>, Record<string, number>];
  for (const { child } of everybody) child.kill('SIGKILL');
  await rm(directory, { recursive: true, force: true });
  const letters = Object.keys(a).filter((key) => /^\d+$/.test(key)), way = (which: string): Figures => spread('way', letters.map((key) => c[`${which}${key}`]! - a[key]!));
  const { 'way: half': half, 'way: all': longest } = way(''), { 'way: all': coming } = way('came ');
  console.log(`\n${name}`);
  show('  Ann’s letters until Cathy has them: half of them within', half!, 'ms');
  show('     the longest', longest!, 'ms');
  show('     of that until it has come there', coming!, 'ms');
  show('  the room: the longest that others wait', s['longest']!, 'ms');
  show('     and storing something once', s['storing']!, 'ms');
  show('  Bob: his command', b['command']!, 'ms');
  show('     doing it', b['apply']!, 'ms');
  show('     until it is stored', b['stored']!, 'ms');
  show('     the longest that he waits meanwhile', b['longest']!, 'ms');
  show('  Ann, whose page is drawn: the longest that she waits', a['longest']!, 'ms');
  show('     of that for a letter of her own', a['typing']!, 'ms');
  show('  Cathy, who has no page: the longest that she waits', c['longest']!, 'ms');
}
if (!Object.hasOwn(ROLES, role)) process.exit();
