// Two versions of something put together into one: what only the first has is marked as deleted, what only the second has as
// inserted, and what both have is as in the second and knows what it was. So rejecting all of it gives the first, and
// accepting all of it the second.
import { entryOf } from '../../../core/entries.ts';
import { applyDelta } from '../../../core/text/delta.ts';
import { isMarker, omit, type Insertion } from '../../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../../core/text/properties.ts';
import { isParagraph, isRichText, type Embed, type Paragraph, type RichText } from '../../../core/text/text.ts';
import { equal } from '../../../core/equal.ts';
import { sectionOf, type Table } from '../../model.ts';
import { isInLine, match, partners } from './match.ts';
import type { Sections } from './sections.ts';
import { mergeTables, tableLikeness } from './tables.ts';
import type { Run, Token, Tokenizer } from './tokens.ts';

export interface Merger {
  readonly tokenizer: Tokenizer;
  readonly revision: Revision;
  readonly formatting: boolean;            // whether what only looks different is a change
  readonly sections: Sections;
}

type Marked = { readonly formatChange?: Revision & { readonly before: object } };

// The properties of the second, which remember those of the first.
export function changed<P extends object>({ revision, formatting }: Merger, a: P, b: P, ...apart: string[]): P {
  if (!formatting) return b;
  const before = omit(a, ...apart);
  return equal(before, omit(b, ...apart)) ? b : { ...b, formatChange: { ...revision, before } } satisfies Marked;
}

export function mergeTexts(merger: Merger, a: RichText, b: RichText): RichText {
  return equal(a, b) ? b : mergeAll(merger, a, b);
}

// Not only when the two differ: sections may have the same headers by name, that say something else.
export function mergeAll(merger: Merger, a: RichText, b: RichText): RichText {
  const { tokenizer, revision: inserted, revision: deleted } = merger, before = tokenizer.read(a), after = tokenizer.read(b);
  const found = match(before, after, tokenizer, (a, b) => tableLikeness(a, b, tokenizer)), out = new Output(merger);
  // A control around paragraphs of which nothing stays goes with them; of the others, and of XML between paragraphs that nobody
  // here understands, there is no telling that they went.
  const pairs = partners(before.all), others = partners(after.all), isGone = (i: number): boolean => {
    const [from, to] = [i, pairs.get(i) ?? i].sort((a, b) => a - b);
    return found.subarray(from, to! + 1).every((j) => j < 0);
  };
  const coming = [...after.all];
  let i = 0, j = 0;
  const go = (end: number): void => {
    for (; i < end; i++) {
      const token = before.all[i]!;
      token.places.forEach(out.place);
      if (token.block && token.block.type !== 'table' && !(pairs.has(i) && isGone(i))) continue;
      out.gone(token, deleted);
    }
  };
  const come = (end: number): void => {
    for (; j < end; j++) {
      coming[j]!.places.forEach(out.place);
      out.come(coming[j]!, inserted);
    }
  };
  while (i < before.all.length || j < after.all.length) {
    const same = found.subarray(i).find((j) => j >= 0) ?? after.all.length;
    // What goes comes first, unless something new is put between paragraphs: it might get in between two that belong together.
    // Not so a table that goes: the start of a bookmark that comes before it would have no paragraph to be in without the new ones.
    let rest = i;
    while (rest < before.all.length && found[rest]! < 0) rest++;
    if ((i === 0 || !isInLine(before.all[i - 1]!)) && before.all[rest - 1]?.block?.type !== 'table') {
      let end = after.all.slice(j, same).findLastIndex(({ block }) => block) + j + 1;
      for (let k = j; k < end; k++) if (after.all[k]!.inline) end = Math.max(end, (others.get(k) ?? -1) + 1);
      come(end);
    }
    // Where a comment or bookmark ends belongs to what stays before it. Behind what goes it might be all that there is in a paragraph
    // that comes, which would then stay for whoever rejects it.
    if (rest > i && i > 0 && j < same && isInLine(before.all[i - 1]!)) {
      const { ends, token } = endsApart(coming[j]!);
      ends.forEach(out.place);
      coming[j] = token;
    }
    // The beginning of a paragraph whose end stays goes after what is put between paragraphs, or it would have no end there.
    const ended = before.all.slice(i, rest).findLastIndex((token) => !isInLine(token)) + i + 1, between = after.all.slice(j, same).findLastIndex(({ block }) => block) + j + 1;
    if (ended > i && between > j) {
      go(ended);
      come(between);
    }
    go(rest);
    come(same);
    if (i === before.all.length) break;
    [...before.all[i]!.places, ...after.all[j]!.places].forEach(out.place);
    out.both(before.all[i++]!, after.all[j++]!);
  }
  [...before.last, ...after.last].forEach(out.place);
  const last = b.blocks.at(-1) ?? a.blocks.at(-1); // an empty one does not say whether it is a piece of a line
  return out.text(isParagraph(last) && last.open);
}

// The ends of bookmarks and the like right before a token, and the token without them.
function endsApart(token: Token): { readonly ends: readonly Embed[]; readonly token: Token } {
  const [first, ...others] = token.runs ?? [], places = first?.places ?? token.places, start = places.findIndex(({ type }) => !type.endsWith('End'));
  const ends = start < 0 ? places : places.slice(0, start), left = places.slice(ends.length);
  return { ends, token: first ? { ...token, runs: [{ ...first, places: left }, ...others] } : { ...token, places: left } };
}

// The same object with other texts in it.
function mergeWithin(merger: Merger, a: unknown, b: unknown): unknown {
  if (isRichText(a) && isRichText(b)) return mergeTexts(merger, a, b);
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || equal(a, b)) return b;
  if (Array.isArray(b)) return b.map((item, i) => mergeWithin(merger, (a as unknown[])[i], item));
  return Object.fromEntries(Object.entries(b).map(([key, value]) => [key, mergeWithin(merger, entryOf(a as Record<string, unknown>, key), value)]));
}

// The text as it is put together, for whoever accepts and for whoever rejects what is in it: neither may find a table in the
// middle of a paragraph.
class Output {
  readonly #merger: Merger;
  readonly #items: Insertion[] = [];
  #line = 0;                               // where in `#items` the paragraph begins that has no end yet
  #isShown = false;                        // whether there is anything in it for whoever accepts
  #gone: { readonly at: number; readonly paragraph: Paragraph; readonly isShown: boolean }[] = []; // ends of paragraphs since the last that stays

  constructor(merger: Merger) {
    this.#merger = merger;
  }

  // The code of a field is a piece of a line, which has no end, unless that has to remember what it looked like.
  text(isOpen = false): RichText {
    const end = isOpen ? this.#items.findLastIndex(({ insert }) => insert === '\n') : -1, { props, paragraph } = this.#items[end] ?? {};
    return applyDelta({ blocks: [] }, end < 0 || props?.formatChange || paragraph?.formatChange ? this.#items : this.#items.toSpliced(end, 1));
  }

  place = (embed: Embed): void => {
    if (embed.block) this.#between(embed);
    else this.#items.push({ insert: embed });
  };

  gone({ runs, inline, mark, block }: Token, deleted: Revision): void {
    if (runs) this.#runs(runs, { deleted });
    else if (inline) this.#items.push({ insert: inline.embed, props: { ...inline.props, deleted } });
    else if (mark) {
      const section = sectionOf(mark.props);
      if (section) this.#merger.sections.gone(section);
      this.#gone.push({ at: this.#items.length, paragraph: mark, isShown: this.#isShown });
      this.#end({ ...mark.mark, deleted }, mark.props);
    } else if (block) this.#between(block.type === 'table' ? withRows(block as Table, { deleted }) : block, false);
  }

  come({ runs, inline, mark, block }: Token, inserted: Revision): void {
    if (runs) this.#runs(runs, { inserted });
    else if (inline) this.#items.push({ insert: inline.embed, props: { ...inline.props, inserted } });
    else if (mark) {
      const { props } = mark, section = sectionOf(props);
      this.#stays(mark);
      this.#end({ ...mark.mark, inserted }, section ? { ...props, section: this.#merger.sections.merge(undefined, section) } : props);
    } else if (block) this.#between(block.type === 'table' ? withRows(block as Table, { inserted }) : block);
    this.#shows(runs !== undefined || (inline !== undefined && !isMarker(inline.embed)));
  }

  both(a: Token, b: Token): void {
    const merger = this.#merger;
    if (a.runs && b.runs) this.#runs(alongside(a.runs, b.runs).map(({ text, before, after, places }) => ({ text, places, props: changed(merger, before, after) })));
    else if (a.inline && b.inline) this.#items.push({ insert: mergeWithin(merger, a.inline.embed, b.inline.embed) as Embed, props: changed(merger, a.inline.props, b.inline.props) });
    else if (a.mark && b.mark) {
      // Joined to one that goes, it will look like that one by itself.
      const isJoined = this.#stays(b.mark), [before, after] = [sectionOf(a.mark.props), sectionOf(b.mark.props)], section = before && after && { section: merger.sections.merge(before, after) };
      if (isJoined) this.#end(a.mark.mark ?? {}, { ...a.mark.props, ...section });
      else this.#end(changed(merger, a.mark.mark ?? {}, b.mark.mark ?? {}), { ...changed(merger, a.mark.props, b.mark.props, 'section'), ...section });
    } else if (a.block && b.block) this.#between(b.block.type === 'table' ? mergeTables(merger, a.block as Table, b.block as Table) : b.block);
    this.#shows(b.runs !== undefined || (b.inline !== undefined && !isMarker(b.inline.embed)));
  }

  #shows(isShown: boolean): void {
    this.#isShown ||= isShown;
  }

  #runs(runs: readonly Run[], revision?: CharacterProps): void {
    for (const { text, props, places = [] } of runs) {
      places.forEach(this.place);
      this.#items.push({ insert: text, props: revision ? { ...props, ...revision } : props });
    }
  }

  #end(props: CharacterProps, paragraph: ParagraphProps): void {
    this.#items.push({ insert: '\n', props, paragraph });
    this.#line = this.#items.length;
    this.#isShown = false;
  }

  // The end of a paragraph stays. When those that go before it have gone, it looks like the first that has something in it, so
  // it is that one that has to change. Whether there is one.
  #stays({ props, mark = {} }: Paragraph): boolean {
    const first = this.#gone.find(({ isShown }) => isShown);
    this.#gone = [];
    if (!first || props.frame) return false;
    const { at, paragraph } = first, { section } = paragraph.props, { deleted } = this.#items[at]!.props!;
    this.#items[at] = {
      insert: '\n', props: { ...changed(this.#merger, paragraph.mark ?? {}, mark), deleted },
      paragraph: { ...omit(changed(this.#merger, paragraph.props, props, 'section'), 'section'), ...(section !== undefined && { section }) },
    };
    return true;
  }

  // What stands between paragraphs goes before the one that is not at its end yet: there is nothing in that but what goes. A table
  // that goes and one that comes would become one, so there is a paragraph between them that is in neither version.
  #between(block: Embed, stays = true): void {
    const { revision } = this.#merger, items: Insertion[] = [{ insert: block }];
    let before = this.#line - 1;
    while (isBlock(this.#items[before]) && isMarker(this.#items[before]!.insert as Embed)) before--;
    if ((isAll(block, 'inserted') && isAll(this.#items[before]?.insert, 'deleted')) || (isAll(block, 'deleted') && isAll(this.#items[before]?.insert, 'inserted'))) items.unshift({ insert: '\n', props: { inserted: revision, deleted: revision } });
    this.#items.splice(this.#line, 0, ...items);
    this.#line += items.length;
    if (stays) this.#gone = []; // nothing runs on past it
  }
}

const isAll = (item: unknown, kind: 'inserted' | 'deleted'): boolean => isTable(item) && item.rows.every(({ props }) => props[kind]);
const isTable = (item: unknown): item is Table => typeof item === 'object' && (item as Embed).type === 'table';
const isBlock = (item: Insertion | undefined): boolean => typeof item?.insert === 'object' && item.insert.block === true;
const withRows = (table: Table, revision: { readonly inserted: Revision } | { readonly deleted: Revision }): Table =>
  ({ ...table, rows: table.rows.map((row) => ({ ...row, props: { ...row.props, ...revision } })) });

// The same text with the looks it has in both versions.
interface Alongside { readonly text: string; readonly before: CharacterProps; readonly after: CharacterProps; readonly places: readonly Embed[] }
function alongside(a: readonly Run[], b: readonly Run[]): readonly Alongside[] {
  const result: Alongside[] = [];
  for (let i = 0, j = 0, into = 0, other = 0; i < a.length && j < b.length; ) {
    const length = Math.min(a[i]!.text.length - into, b[j]!.text.length - other);
    const places = [...(into ? [] : a[i]!.places ?? []), ...(other ? [] : b[j]!.places ?? [])];
    result.push({ text: b[j]!.text.slice(other, other + length), before: a[i]!.props, after: b[j]!.props, places });
    if ((into += length) === a[i]!.text.length) [i, into] = [i + 1, 0];
    if ((other += length) === b[j]!.text.length) [j, other] = [j + 1, 0];
  }
  return result;
}
