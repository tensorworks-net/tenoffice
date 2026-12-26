// What a Word document has to be besides what its types say, and how to make it so. Commands keep to it. Files do not all,
// and what several people do at the same time may not add up to it, so whatever reads a document takes it as it is:
//
//   - rows of a table may have more or fewer cells than others, and more than the table has columns
//   - styles, lists and media that something names may not be there: it is as if it did not name them
//   - a comment whose text has been deleted is still among `comments`, for undo brings the text back
//
// The rest is checked here. That a paragraph's list is not null is so that a change of it can be undone: null in a change
// takes a property away, so what readers have as null has to be NO_LIST. A repair takes away rather than adds, and sets
// things to what they would be for everybody: when two people repair the same document at the same time, it comes to the
// same as if one had.
import { applyAll, get, type Op, type Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { append } from '../../core/lists.ts';
import { isMarker, Splices, textProblems, textsIn, type Splice } from '../../core/text/edit/index.ts';
import { NO_LIST } from '../../core/text/properties.ts';
import { blockStarts, embedAt, embeds, isParagraph, textLength, type Embed } from '../../core/text/text.ts';
import { gridCells } from '../layout/grid.ts';
import { sectionOf, type PageVariants, type SectionProps, type Table, type WordDocument } from '../model.ts';

export interface Problem {
  readonly message: string;
  readonly path: Path;
  readonly fix: { readonly splices: readonly Splice[] } | { readonly ops: readonly Op[] }; // splices: in the text at `path`
}

export const isHalf = ({ message }: Problem): boolean => message.endsWith('other half');
export const validate = (document: WordDocument): Problem[] => [...problemsIn(document)];

// The operations after which there is nothing wrong any more, or nothing of a kind.
export function repair(document: WordDocument, isMeant: (problem: Problem) => boolean = () => true): Op[] {
  const ops: Op[] = [];
  // Mending one thing can lay open another: a table without rows was all there was between two markers.
  for (let round = 0; round < 5; round++) {
    const problems = validate(document).filter(isMeant);
    if (!problems.length) break;
    const splices = new Splices(), done: Op[] = [];
    for (const { path, fix } of problems) {
      if ('ops' in fix) append(done, fix.ops);
      else splices.add(path, fix.splices);
    }
    append(done, splices.ops); // what is set stays where it is
    document = applyAll(document, done);
    for (const op of done) ops.push(op); // there may be more than a call takes
  }
  return ops;
}

const unset = (path: Path): Op => ({ path, set: undefined });

// What has texts that are a part of the line it is in, and need not end with a paragraph: the code of a field, a phonetic guide.
const IN_LINE: ReadonlySet<string> = new Set(['fieldStart', 'ruby']);
export const isInLine = (document: WordDocument, path: Path): boolean => IN_LINE.has((get(document, path.slice(0, -1)) as Partial<Embed> | undefined)?.type ?? '');

function* problemsIn(document: WordDocument): Generator<Problem> {
  const texts = [...textsIn(document)], halves = new Set<string>();
  for (const { text } of texts) for (const { embed } of embeds(text)) if (isMarker(embed)) halves.add(halfOf(embed));

  for (const { path, text } of texts) {
    const isPart = isInLine(document, path);
    for (const { message, offset, fix } of textProblems(text)) {
      if (offset === textLength(text) && isPart) continue;
      const embed = message.endsWith('other half') ? embedAt(text, offset) : undefined;
      if (embed && isWhole(embed, halves)) continue;
      yield { message, path, fix: { splices: fix } };
    }
    for (const [index, block] of text.blocks.entries()) {
      if (isPart && !isParagraph(block) && !isMarker(block)) yield { message: `A ${block.type} within a line`, path, fix: { splices: [{ at: blockStarts(text)[index]!, delete: 1 }] } };
      if (isParagraph(block) && block.props.list === null && !block.open) yield { message: 'A list of null', path, fix: { splices: [{ at: blockStarts(text)[index + 1]! - 1, retain: 1, paragraph: { list: NO_LIST } }] } };
    }
    for (const { offset, embed } of embeds(text)) {
      if (embed.type === 'table') yield* inTable([...path, offset], offset, path, embed as Table);
      const { id } = embed as Embed & { readonly id?: string };
      if (embed.type.startsWith('comment') && !entryOf(document.comments, id!)) yield { message: `${embed.type} of a comment that is not there`, path, fix: { splices: [{ at: offset, delete: 1 }] } };
    }
  }
  yield* inSections(document);
  yield* inStyles(document);
  for (const [id, { parent }] of Object.entries(document.comments)) {
    if (parent !== undefined && !entryOf(document.comments, parent)) yield { message: 'An answer to a comment that is not there', path: ['comments', id], fix: { ops: [unset(['comments', id, 'parent'])] } };
  }
}

// Fields and controls are within one text, and within each other.
export const isNested = ({ type }: Embed): boolean => type.startsWith('field') || type.startsWith('control');

// Any other pair may be in two texts, such as the first and the last of several cells. And the end of a comment is
// enough: it says where its balloon points.
const halfOf = ({ type, id }: Embed & { readonly id?: string }): string => `${type} ${id}`;
function isWhole(embed: Embed & { readonly id?: string }, halves: ReadonlySet<string>): boolean {
  if (embed.id === undefined || isNested(embed)) return false;
  const other = embed.type.endsWith('Start') ? embed.type.replace(/Start$/, 'End') : embed.type.replace(/End$/, 'Start');
  return embed.type === 'commentEnd' || halves.has(halfOf({ ...embed, type: other }));
}

function* inTable(path: Path, offset: number, holder: Path, table: Table): Generator<Problem> {
  const empty = table.rows.flatMap(({ cells }, row) => (cells.length ? [] : [row]));
  if (empty.length === table.rows.length) return yield { message: 'A table without cells', path: holder, fix: { splices: [{ at: offset, delete: 1 }] } };
  const grid = gridCells(table), rows = [...path, 'rows'];
  for (const [r, { cells }] of table.rows.entries()) {
    for (const [c, { props: { merge, span } }] of cells.entries()) {
      const at = [...rows, r, 'cells', c];
      if (merge === 'continue' && grid[r]![c]!.rows) yield { message: 'A cell that goes on from none', path: at, fix: { ops: [unset([...at, 'props', 'merge'])] } };
      if (span !== undefined && !(span >= 1 && Number.isInteger(span))) yield { message: `A cell over ${span} columns`, path: at, fix: { ops: [unset([...at, 'props', 'span'])] } };
    }
  }
  if (empty.length) yield { message: 'A row without cells', path: rows, fix: { ops: empty.reverse().map((at) => ({ path: rows, at, remove: 1, insert: [] })) } };
}

function* inSections({ body, section, headers }: WordDocument): Generator<Problem> {
  const starts = blockStarts(body);
  const dangling = ({ headers: tops, footers }: SectionProps): (readonly ['headers' | 'footers', PageVariants])[] => (['headers', 'footers'] as const).flatMap((kind) => {
    const variants = kind === 'headers' ? tops : footers, rest = Object.fromEntries(Object.entries(variants ?? {}).filter(([, id]) => id === undefined || headers[id]));
    return variants && Object.keys(rest).length < Object.keys(variants).length ? [[kind, rest] as const] : [];
  });
  const message = 'A header that is not there';
  for (const [index, block] of body.blocks.entries()) {
    const own = isParagraph(block) ? sectionOf(block.props) : undefined, wrong = own ? dangling(own) : [];
    if (wrong.length) yield { message, path: ['body'], fix: { splices: [{ at: starts[index + 1]! - 1, retain: 1, paragraph: { section: { ...own, ...Object.fromEntries(wrong) } } }] } };
  }
  for (const [kind, rest] of dangling(section)) yield { message, path: ['section', kind], fix: { ops: [{ path: ['section', kind], set: rest }] } };
}

// Two styles that are each based on the other.
function* inStyles({ styles }: WordDocument): Generator<Problem> {
  const fine = new Set<string>();
  for (const id of Object.keys(styles).sort()) {
    const seen = new Set<string>();
    let at: string | undefined = id;
    while (at !== undefined && entryOf(styles, at) && !fine.has(at) && !seen.has(at)) {
      seen.add(at);
      at = entryOf(styles, at)!.basedOn;
    }
    if (at !== undefined && seen.has(at)) yield { message: 'A style based on itself', path: ['styles', at], fix: { ops: [unset(['styles', at, 'basedOn'])] } };
    seen.forEach((one) => fine.add(one));
  }
}
