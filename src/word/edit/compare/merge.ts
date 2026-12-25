// Two versions of something put together into one: what only the first has is marked as deleted, what only the second has as
// inserted, and what both have is as in the second and knows what it was. So rejecting all of it gives the first, and
// accepting all of it the second.
import { applyDelta } from '../../../core/text/delta.ts';
import { isMarker, omit, type Insertion } from '../../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../../core/text/properties.ts';
import { isRichText, type Embed, type Paragraph, type RichText } from '../../../core/text/text.ts';
import { equal } from '../../../core/equal.ts';
import { sectionOf, type SectionProps, type Table } from '../../model.ts';
import { match, partners } from './match.ts';
import { mergeTables, tableLikeness } from './tables.ts';
import type { Run, Token, Tokenizer } from './tokens.ts';

export interface Merger {
  readonly tokenizer: Tokenizer;
  readonly revision: Revision;
  readonly formatting: boolean;            // whether what only looks different is a change
  readonly mergeSections: (a: SectionProps | undefined, b: SectionProps) => SectionProps;
  readonly isKept: (place: Embed) => boolean; // whether a bookmark, comment or the like of the first is not in the second as well
}

type Marked = { readonly formatChange?: Revision & { readonly before: object } };

// The properties of the second, which remember those of the first.
export function changed<P extends object>({ revision, formatting }: Merger, a: P, b: P, ...apart: string[]): P {
  if (!formatting) return b;
  const before = omit(a, ...apart);
  return equal(before, omit(b, ...apart)) ? b : { ...b, formatChange: { ...revision, before } } satisfies Marked;
}

export function mergeTexts(merger: Merger, a: RichText, b: RichText): RichText {
  if (equal(a, b)) return b;
  const { tokenizer, revision: inserted, revision: deleted } = merger, before = tokenizer.read(a), after = tokenizer.read(b);
  const found = match(before, after, tokenizer, (a, b) => tableLikeness(a, b, tokenizer)), out = new Output(merger);
  // A control around paragraphs of which nothing stays goes with them; of the others there is no telling that they went.
  const pairs = partners(before.all), isGone = (i: number): boolean => {
    const [from, to] = [i, pairs.get(i) ?? i].sort((a, b) => a - b);
    return found.subarray(from, to! + 1).every((j) => j < 0);
  };
  const places = (embeds: readonly Embed[], isOwn = true): void => {
    for (const embed of embeds) if (isOwn || merger.isKept(embed)) out.place(embed);
  };
  let i = 0, j = 0;
  while (i < before.all.length || j < after.all.length) {
    for (; i < before.all.length && found[i]! < 0; i++) {
      const token = before.all[i]!;
      places(token.places, false);
      if (token.block?.type !== 'table' && token.block && !isGone(i)) continue;
      out.gone(token, deleted);
    }
    for (const next = i < before.all.length ? found[i]! : after.all.length; j < next; j++) {
      places(after.all[j]!.places);
      out.come(after.all[j]!, inserted);
    }
    if (i === before.all.length) break;
    places(before.all[i]!.places, false);
    places(after.all[j]!.places);
    out.both(before.all[i++]!, after.all[j++]!);
  }
  places(before.last, false);
  places(after.last);
  return out.text();
}

// The same object with other texts in it.
function mergeWithin(merger: Merger, a: unknown, b: unknown): unknown {
  if (isRichText(a) && isRichText(b)) return mergeTexts(merger, a, b);
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || equal(a, b)) return b;
  if (Array.isArray(b)) return b.map((item, i) => mergeWithin(merger, (a as unknown[])[i], item));
  return Object.fromEntries(Object.entries(b).map(([key, value]) => [key, mergeWithin(merger, (a as Record<string, unknown>)[key], value)]));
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

  text = (): RichText => applyDelta({ blocks: [] }, this.#items);

  place(embed: Embed): void {
    if (embed.block) this.#between(embed);
    else this.#items.push({ insert: embed });
  }

  gone({ runs, inline, mark, block }: Token, deleted: Revision): void {
    if (runs) this.#runs(runs, { deleted });
    else if (inline) this.#items.push({ insert: inline.embed, props: { ...inline.props, deleted } });
    else if (mark) {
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
      this.#end({ ...mark.mark, inserted }, section ? { ...props, section: this.#merger.mergeSections(undefined, section) } : props);
    } else if (block) this.#between(block.type === 'table' ? withRows(block as Table, { inserted }) : block);
    this.#shows(runs !== undefined || (inline !== undefined && !isMarker(inline.embed)));
  }

  both(a: Token, b: Token): void {
    const merger = this.#merger;
    if (a.runs && b.runs) this.#runs(alongside(a.runs, b.runs).map(({ text, before, after }) => ({ text, props: changed(merger, before, after) })));
    else if (a.inline && b.inline) this.#items.push({ insert: mergeWithin(merger, a.inline.embed, b.inline.embed) as Embed, props: changed(merger, a.inline.props, b.inline.props) });
    else if (a.mark && b.mark) {
      // Joined to one that goes, it will look like that one by itself.
      const isJoined = this.#stays(b.mark), [before, after] = [sectionOf(a.mark.props), sectionOf(b.mark.props)], section = before && after && { section: merger.mergeSections(before, after) };
      if (isJoined) this.#end(a.mark.mark ?? {}, { ...a.mark.props, ...section });
      else this.#end(changed(merger, a.mark.mark ?? {}, b.mark.mark ?? {}), { ...changed(merger, a.mark.props, b.mark.props, 'section'), ...section });
    } else if (a.block && b.block) this.#between(b.block.type === 'table' ? mergeTables(merger, a.block as Table, b.block as Table) : b.block);
    this.#shows(b.runs !== undefined || (b.inline !== undefined && !isMarker(b.inline.embed)));
  }

  #shows(isShown: boolean): void {
    this.#isShown ||= isShown;
  }

  #runs(runs: readonly Run[], revision?: CharacterProps): void {
    for (const { text, props } of runs) this.#items.push({ insert: text, props: revision ? { ...props, ...revision } : props });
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

  // What stands between paragraphs goes before the one that is not at its end yet: there is nothing in that but what goes. Two
  // tables would become one, so there is a paragraph between them that is neither in the first version nor in the second.
  #between(block: Embed, stays = true): void {
    const { revision } = this.#merger, items: Insertion[] = [{ insert: block }];
    let before = this.#line - 1;
    while (isBlock(this.#items[before]) && isMarker(this.#items[before]!.insert as Embed)) before--;
    if (block.type === 'table' && isBlock(this.#items[before])) items.unshift({ insert: '\n', props: { inserted: revision, deleted: revision } });
    this.#items.splice(this.#line, 0, ...items);
    this.#line += items.length;
    if (stays) this.#gone = []; // nothing runs on past it
  }
}

const isBlock = (item: Insertion | undefined): boolean => typeof item?.insert === 'object' && item.insert.block === true;
const withRows = (table: Table, revision: { readonly inserted: Revision } | { readonly deleted: Revision }): Table =>
  ({ ...table, rows: table.rows.map((row) => ({ ...row, props: { ...row.props, ...revision } })) });

// The same text with the looks it has in both versions.
function alongside(a: readonly Run[], b: readonly Run[]): { readonly text: string; readonly before: CharacterProps; readonly after: CharacterProps }[] {
  const result: { text: string; before: CharacterProps; after: CharacterProps }[] = [];
  for (let i = 0, j = 0, into = 0, other = 0; i < a.length && j < b.length; ) {
    const length = Math.min(a[i]!.text.length - into, b[j]!.text.length - other);
    result.push({ text: b[j]!.text.slice(other, other + length), before: a[i]!.props, after: b[j]!.props });
    if ((into += length) === a[i]!.text.length) [i, into] = [i + 1, 0];
    if ((other += length) === b[j]!.text.length) [j, other] = [j + 1, 0];
  }
  return result;
}
