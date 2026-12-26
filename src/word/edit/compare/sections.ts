// Sections of two versions put together, with their headers and footers. A section without one of its own has that of the one
// before: in the first version, in the second, and in what comes of the two.
import { newId } from '../../../core/document/patch.ts';
import { entryOf, setEntry } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import { omit } from '../../../core/text/edit/index.ts';
import { isEmpty, richText, type RichText } from '../../../core/text/text.ts';
import type { PageVariants, SectionProps, WordDocument } from '../../model.ts';
import { allSections } from '../../sections.ts';

type View = 'now' | 'accepted' | 'rejected';
interface Headers { readonly headers: PageVariants; readonly footers: PageVariants }
const NONE: Headers = { headers: {}, footers: {} }, VARIANTS = ['default', 'first', 'even'] as const;
const after = (last: Headers, { headers, footers }: Partial<Headers>): Headers => ({ headers: { ...last.headers, ...headers }, footers: { ...last.footers, ...footers } });

// What each section shows.
export function headersOf(document: WordDocument): { readonly section: SectionProps; readonly shows: Headers }[] {
  let last = NONE;
  return allSections(document).map((section) => ({ section, shows: (last = after(last, section)) }));
}

export class Sections {
  readonly headers: Record<string, RichText> = {}; // those put together, by the first's names or, if only the second has them, others
  readonly #a: WordDocument;
  readonly #b: WordDocument;
  readonly #ours: ReturnType<typeof headersOf>; // those still to come
  readonly #theirs: ReturnType<typeof headersOf>;
  readonly #mergeTexts: (a: RichText, b: RichText) => RichText;
  readonly #changed: (a: SectionProps, b: SectionProps) => SectionProps;
  // What the section shows that came last: with all that there is, once all is accepted, and once all is rejected.
  readonly #last = { now: NONE, accepted: NONE, rejected: NONE };

  constructor(a: WordDocument, b: WordDocument, mergeTexts: (a: RichText, b: RichText) => RichText, changed: (a: SectionProps, b: SectionProps) => SectionProps) {
    [this.#a, this.#b, this.#ours, this.#theirs, this.#mergeTexts, this.#changed] = [a, b, headersOf(a), headersOf(b), mergeTexts, changed];
  }

  // They have to come in their order. One of the first alone stays as it is.
  gone(section: SectionProps): void {
    this.#pass(section, ['now', 'rejected']);
    next(this.#ours, section);
  }

  // One of the second, that was another in the first.
  merge(before: SectionProps | undefined, now: SectionProps): SectionProps {
    const old = before && next(this.#ours, before), wanted = next(this.#theirs, now);
    const views: readonly View[] = before ? ['now', 'accepted', 'rejected'] : ['now', 'accepted'], last = views.map((view) => this.#last[view]);
    const headers = this.#variants(old?.headers, wanted.headers, now.headers, last.map(({ headers }) => headers)), footers = this.#variants(old?.footers, wanted.footers, now.footers, last.map(({ footers }) => footers));
    this.#pass({ headers, footers }, views);
    return { ...(before ? this.#changed(layoutOf(before), layoutOf(now)) : layoutOf(now)), ...(!isEmpty(headers) && { headers }), ...(!isEmpty(footers) && { footers }) };
  }

  #pass(section: Partial<Headers>, views: readonly View[]): void {
    for (const view of views) this.#last[view] = after(this.#last[view], section);
  }

  // `last`: a section takes over only what it finds before it in every view, or it would lose that with a section that goes.
  #variants(old: PageVariants | undefined, now: PageVariants, own: PageVariants = {}, last: readonly PageVariants[]): PageVariants {
    const result: Partial<Record<keyof PageVariants, string>> = {}, { headers } = this, known = this.#a.headers;
    for (const variant of VARIANTS) {
      const [name, id] = [old?.[variant] ?? '', now[variant] ?? ''], theirs = entryOf(this.#b.headers, id) ?? richText();
      const text = old ? this.#mergeTexts(entryOf(known, name) ?? richText(), theirs) : theirs;
      const isTheSame = ({ [variant]: inherited = '' }: PageVariants): boolean => equal(text, entryOf(headers, inherited) ?? entryOf(known, inherited) ?? richText());
      if (own[variant] === undefined && last.every(isTheSame)) continue;
      const isFree = (one: string): boolean => one !== '' && (entryOf(headers, one) ? equal(entryOf(headers, one), text) : one === name || !entryOf(known, one));
      const as = [name, id].find(isFree) ?? newId('header', known, this.#b.headers, headers);
      setEntry(headers, as, text);
      result[variant] = as;
    }
    return result;
  }
}

function next(all: ReturnType<typeof headersOf>, section: SectionProps): Headers {
  const index = all.findIndex((one) => one.section === section);
  return index < 0 ? NONE : all.splice(0, index + 1).at(-1)!.shows;
}

const layoutOf = (section: SectionProps): SectionProps => omit(section, 'headers', 'footers', 'formatChange');
