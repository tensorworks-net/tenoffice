// What goes around the text of a paragraph for those who have it read to them: comments, tracked changes, and the fields of a form
// with what they are called.
import type { TextMark } from '../../../core/access/text.ts';
import type { AccessNode, AccessWords } from '../../../core/access/index.ts';
import { inShort } from '../../../core/access/describe.ts';
import { entryOf } from '../../../core/entries.ts';
import { lettersOf } from '../../../core/text/edit/letters.ts';
import { markersIn, type Pair } from '../../../core/text/edit/markers.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { inlineLength, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { CommentStart, ControlStart, FieldStart, FormField, WordDocument, WordEmbed } from '../../model.ts';

export const commentId = (id: string): string => `comment-${id}`;

// The pairs of a text that are of any interest here.
const known = new WeakMap<RichText['blocks'], readonly Pair[]>();
export function pairsOf(text: RichText): readonly Pair[] {
  let pairs = known.get(text.blocks);
  if (!pairs) known.set(text.blocks, (pairs = [...markersIn(text).pairs, ...lonely(text)].filter(({ embed }) => isTold(embed as WordEmbed))));
  return pairs;
}

const CONTROLS: Readonly<Record<string, AccessNode['role']>> = { checkbox: 'checkbox', dropdown: 'choice', comboBox: 'choice', text: 'field', date: 'field' };
const FIELDS: Readonly<Record<FormField['type'], AccessNode['role']>> = { checkbox: 'checkbox', dropdown: 'choice', text: 'field' };
const isTold = (embed: WordEmbed): boolean => embed.type === 'commentStart' || (embed.type === 'fieldStart' && embed.form !== undefined) || (embed.type === 'controlStart' && Object.hasOwn(CONTROLS, embed.kind));

// A comment on nothing is only where it points.
const lonely = (text: RichText): Pair[] => markersIn(text).loose.flatMap(({ offset, embed }) =>
  (embed.type === 'commentEnd' ? [{ start: offset, end: offset, embed: { type: 'commentStart', id: (embed as CommentStart).id } as CommentStart }] : []));

export interface MarkContext {
  readonly document: WordDocument;
  readonly words: AccessWords;
}

// Those of a paragraph that begins at `start` in its text, with offsets in it.
export function marksOf(paragraph: Paragraph, start: number, pairs: readonly Pair[], context: MarkContext): TextMark[] {
  const letters = lettersOf(paragraph), end = start + letters.length, marks = changesIn(paragraph, context.words);
  for (const pair of pairs) {
    if (pair.start > end || pair.end < start) continue;
    let from = Math.max(0, pair.start - start);
    const to = Math.min(letters.length, pair.end - start + 1);
    const node = nodeOf(pair.embed as WordEmbed, letters, from, to, context);
    // A comment on nothing is on the word before it, for something has to say that it is there.
    if (node.role === 'marked' && pair.start === pair.end) from = Math.max(0, letters.slice(0, from).search(/(?<!\S)\S+\s*$/));
    if (to > from) marks.push({ from, to, node });
  }
  return marks.sort((a, b) => a.from - b.from || b.to - a.to);
}

function nodeOf(embed: WordEmbed, letters: string, from: number, to: number, { document, words }: MarkContext): AccessNode {
  if (embed.type === 'commentStart') return { role: 'marked', refers: commentId(embed.id), name: words.comment(entryOf(document.comments, embed.id)?.author ?? '', '') };
  if (embed.type === 'controlStart') return controlNode(embed, labelBeside(letters, from, to, embed.kind === 'checkbox'), words);
  return fieldNode((embed as FieldStart).form!, labelBeside(letters, from, to, (embed as FieldStart).form!.type === 'checkbox'), words);
}

const NAMES = { checkbox: 'checkbox', choice: 'choice', field: 'field' } as const;
const usualName = (role: AccessNode['role'], words: AccessWords): string => words[NAMES[role as keyof typeof NAMES]];

function controlNode({ kind, alias, tag, checked, lock }: ControlStart, label: string, words: AccessWords): AccessNode {
  const role = CONTROLS[kind]!, isLocked = lock === 'content' || lock === 'both';
  return { role, name: alias || label || tag || usualName(role, words), ...(role === 'checkbox' && { checked: checked === true }), ...(isLocked && { locked: true }) };
}

function fieldNode({ type, name, enabled, checked, default: usual }: FormField, label: string, words: AccessWords): AccessNode {
  const role = FIELDS[type];
  return { role, name: label || name || usualName(role, words), ...(role === 'checkbox' && { checked: checked ?? usual === true }), ...(enabled === false && { locked: true }) };
}

// What a field is called by the text beside it: after a box to tick, before all others, up to the next field.
function labelBeside(letters: string, from: number, to: number, isBox: boolean): string {
  const clean = (text: string): string => inShort(text.replace(/[\u2060\ufffc\t]+/g, ' ').replace(/(?<![:_.…\s])[:_.…\s]+$/, ''));
  const after = clean(/^[\u2060\s]*([^\t\ufffc\v\u2610-\u2612]*)/.exec(letters.slice(to))?.[1] ?? '');
  const before = clean(/([^\t\ufffc\v]*)$/.exec(letters.slice(0, from).replace(/(?<![\t\u2060\s])[\t\u2060\s]+$/, ''))?.[1] ?? '');
  return isBox ? after || before : before;
}

// ---- tracked changes ----

const NO_CHANGES: readonly TextMark[] = [];
const changes = new WeakMap<Paragraph, { readonly words: AccessWords; readonly marks: readonly TextMark[] }>();

function changesIn(paragraph: Paragraph, words: AccessWords): TextMark[] {
  let found = changes.get(paragraph);
  if (found?.words !== words) changes.set(paragraph, (found = { words, marks: findChanges(paragraph, words) }));
  return [...found.marks];
}

function findChanges({ content }: Paragraph, words: AccessWords): readonly TextMark[] {
  if (!content.some(({ props }) => changeOf(props, words))) return NO_CHANGES;
  const marks: TextMark[] = [];
  let at = 0;
  for (const inline of content) {
    const from = at, node = changeOf(inline.props, words), last = marks.at(-1);
    at += inlineLength(inline);
    if (!node) continue;
    if (last?.to === from && last.node.role === node.role && last.node.name === node.name) marks[marks.length - 1] = { ...last, to: at };
    else marks.push({ from, to: at, node });
  }
  return marks;
}

function changeOf({ inserted, deleted, movedFrom, movedTo }: CharacterProps, words: AccessWords): AccessNode | undefined {
  const gone = deleted ?? movedFrom, come = inserted ?? movedTo, revision = gone ?? come;
  if (!revision) return undefined;
  const say = revision === movedFrom || revision === movedTo ? words.moved : gone ? words.deleted : words.inserted;
  return { role: gone ? 'deleted' : 'inserted', name: say(revision.author ?? '') };
}
