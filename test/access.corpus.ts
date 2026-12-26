// Whether what the pages of documents say to those who do not see them (core/access) goes by the same names as what shows it, which
// a PDF is tagged by: what is told and not shown is nowhere on the page, and what is shown and not told would be left out.
//
//   ./dev node test/access.corpus.ts [parts of paths] [--sample 100] [--pages 20]
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { nodesIn, type AccessNode } from '../src/core/access/index.ts';
import type { PageEnvironment } from '../src/core/paint/pages.ts';
import type { Page, Scene, Tag } from '../src/core/paint/scene.ts';
import { accessSlide } from '../src/slides/layout/access/index.ts';
import { accessPage } from '../src/word/layout/access/index.ts';
import { ranInQueue } from '../tools/compare/queue.ts';
import { sample } from '../tools/compare/sample.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument, pagesOf } from '../tools/documents.ts';
import { fontsOf } from '../tools/environment.ts';

const { values: { sample: size, pages: most }, positionals } = parseArgs({ allowPositionals: true, options: { sample: { type: 'string', default: '100' }, pages: { type: 'string', default: '20' } } });
const READERS = { word: accessPage, slides: accessSlide }, APPS = ['word', 'slides'] as const;
const documents = positionals.length ? (await corpus()).filter(({ path, app }) => app in READERS && positionals.some((part) => path.includes(part))).slice(0, 10)
  : (await Promise.all(APPS.map((app) => sample(app, Number(size))))).flat();
if (documents.length > 10 && await ranInQueue()) process.exit();

interface Shown { readonly tag: Tag; readonly says: boolean }
function* shownIn(scene: Scene): Generator<Shown> {
  for (const item of scene) {
    if (item.type !== 'group' || item.tag?.role === 'Artifact') continue;
    if (item.tag) yield { tag: item.tag, says: hasLetters(item.items) };
    if (!isOneThing(item.source)) yield* shownIn(item.items);
  }
}
// The texts of a diagram are told in their order, not by their places, and what a control says is its name.
const isOneThing = (source: unknown): boolean => typeof source === 'object' && source !== null && 'type' in source && (source.type === 'diagram' || source.type === 'object');
// The letters of what is decoration in a PDF and told all the same: heads of tables that are repeated, numbers and dates of slides.
const lettersAside = (scene: Scene, isAside = false): string => scene.map((item) => (item.type === 'group' ? lettersAside(item.items, isAside || item.tag?.role === 'Artifact')
  : item.type === 'text' && isAside ? item.text : '')).join('').replace(/\s/g, '');
const hasLetters = (scene: Scene): boolean => scene.some((item) => (item.type === 'text' ? item.text.trim() !== '' : item.type === 'group' && item.tag?.role !== 'Artifact' && hasLetters(item.items)));

// A picture that cannot be had, because the document only says where it is, is told all the same.
const lettersOf = ({ role, text = '', children = [] }: AccessNode): string => (role === 'picture' ? '' : text + children.map(lettersOf).join(''));

const counts = { pages: 0, told: 0, shown: 0 }, faults = new Map<string, string[]>();
const fault = (what: string, where: string): void => { faults.set(what, [...(faults.get(what) ?? []), where]); };
// The first of a name on the page belongs to the first that is told by that name, and so on.
function compare({ scene, access }: Page, where: string): void {
  const shown = [...shownIn(scene)], aside = new Set(access!.children!.filter(({ role }) => role === 'header' || role === 'footer').flatMap((node) => [...nodesIn(node)])); // told, but no part of what a PDF has as its text
  const beside = lettersAside(scene), told = [...nodesIn(access!)].filter((node): node is AccessNode & { readonly tag: string } => node.tag !== undefined && !aside.has(node));
  const named = Map.groupBy(shown, ({ tag }) => tag.id), byName = Map.groupBy(told, ({ tag }) => tag);
  counts.pages++;
  counts.told += told.length;
  counts.shown += shown.length;
  for (const [tag, nodes] of byName) {
    const own = named.get(tag) ?? [], [{ role, name = '' }] = nodes as [AccessNode];
    // A shape is told by its name; in a PDF one that nobody has described is decoration.
    if (!own.length) { if (role !== 'picture' && nodes.some((node) => !beside.includes(lettersOf(node).replace(/\s/g, '')))) fault(`told and not shown: ${role}`, `${where} ${name}`); continue; }
    if (own.length !== nodes.length) fault(`shown another number of times than told: ${own[0]!.tag.role} and ${role}`, `${where} ${own.length} for ${nodes.length}`);
    else for (const [i, { continued = false }] of nodes.entries()) if ((own[i]!.tag.continued ?? false) !== continued) fault(`one of the two goes on: ${role}`, where);
  }
  for (const { tag: { id, role }, says } of shown) if (says && role !== 'Lbl' && role !== 'Formula' && (id === undefined || !byName.has(id))) fault(`shown and not told: ${role}${id === undefined ? ', without a name' : ''}`, where);
}

for (const { path, password, app } of documents) {
  try {
    const opened = await openDocument(await readFile(join(LAB, 'corpus', path)), path, password);
    let number = 0;
    for (const page of await pagesOf(opened, { fonts: fontsOf(opened.document), access: READERS[app as keyof typeof READERS] } as PageEnvironment)) {
      compare(page, `${path} page ${++number}`);
      if (number >= Number(most)) break;
    }
  } catch (error) {
    fault(`failed: ${String(error).split('\n')[0]!}`, path);
  }
}
console.log(`${documents.length} documents, ${counts.pages} pages, ${counts.told} told, ${counts.shown} shown`);
for (const [what, where] of [...faults].sort(([, a], [, b]) => b.length - a.length)) console.log(`${where.length} × ${what}\n${[...new Set(where)].slice(0, 5).map((one) => `      ${one}`).join('\n')}`);
