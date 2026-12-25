// What stands at the edges of slides and notes pages: date, footer, number and, on notes, a header.
import { Draft, newNumber } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { HeaderFooter, Presentation } from '../model.ts';
import { onLayout, onMaster } from '../resolve/index.ts';
import { slidesIn, type SlideSelection } from './context.ts';
import { fieldText } from './design.ts';
import { EDGE, holderLike, isHolder, type Edge, type Holder } from './placeholders.ts';

// What is not named stays as it is; null or false takes it away. A date is a text that stays, or a field ('datetime1' to
// 'datetime13') that shows the day the slides are shown.
export interface FooterChange {
  readonly date?: string | { readonly field: string } | null;
  readonly footer?: string | null;
  readonly header?: string | null;         // on notes only
  readonly slideNumber?: boolean;
}

function textFor(edge: Edge, { date, footer, header }: FooterChange): RichText {
  if (edge === 'slideNumber') return fieldText('slidenum', '‹#›');
  const value = { date, footer, header }[edge];
  return typeof value === 'object' && value ? fieldText(value.field, new Date().toLocaleDateString('en-US')) : richText(value ?? '');
}
const isShown = (change: FooterChange, edge: Edge): boolean => change[edge] !== null && change[edge] !== false;
const edgesIn = (change: FooterChange): Edge[] => (Object.keys(EDGE) as Edge[]).filter((edge) => change[edge] !== undefined);

// Changes them on the selected slides. For `all`, the masters and layouts are told as well, so that new slides follow, and
// `notOnTitle` leaves out slides with a title layout.
export function setFooters(document: Presentation, selection: SlideSelection, change: FooterChange, { all = false, notOnTitle }: { readonly all?: boolean; readonly notOnTitle?: boolean } = {}): Edit<SlideSelection> {
  const draft = new Draft(document), chosen = all ? document.slides.map((slide, index) => ({ index, path: ['slides', index] as Path, slide })) : slidesIn(document, selection);
  if (notOnTitle !== undefined) draft.set(['hideTitleFooters'], notOnTitle || undefined);
  for (const { path, slide } of chosen) {
    const layout = entryOf(document.layouts, slide.layout), none = notOnTitle && layout?.type === 'title';
    apply(draft, path, layout?.shapes ?? [], onLayout, none ? { date: null, footer: null, slideNumber: false } : change);
  }
  if (all) for (const list of ['masters', 'layouts'] as const) for (const id of Object.keys(document[list])) standing(draft, [list, id], change);
  return { ops: draft.ops, selection };
}

// The same for the notes of all slides, and for their master.
export function setNotesFooters<S>(document: Presentation, selection: S, change: FooterChange): Edit<S> {
  const draft = new Draft(document), { notesMaster } = document;
  if (!notesMaster) return { ops: [], selection };
  for (const [i, { notes }] of document.slides.entries()) if (notes) apply(draft, ['slides', i, 'notes'], notesMaster.shapes, onMaster, change);
  standing(draft, ['notesMaster'], change);
  return { ops: draft.ops, selection };
}

function apply(draft: Draft<Presentation>, path: Path, patterns: readonly Drawing[], behind: typeof onLayout, change: FooterChange): void {
  const list = [...path, 'shapes'], shapes = (): readonly Drawing[] => draft.get(list) ?? [];
  for (const edge of edgesIn(change)) {
    const there = shapes().flatMap((shape, i) => (shape.placeholder?.type === edge ? i : []));
    if (!isShown(change, edge)) {
      for (const index of there.reverse()) draft.remove(list, index);
      continue;
    }
    const pattern = behind({ type: edge }, patterns), count = shapes().length;
    if (!there.length && pattern && isHolder(pattern)) draft.insert(list, count, [{ ...holderLike(pattern as Holder, newNumber(), count + 1), text: textFor(edge, change) }]);
    else if (edge !== 'slideNumber') for (const index of there) draft.set([...list, index, 'text'], textFor(edge, change));
  }
}

// Masters and layouts keep their placeholders, whether they are shown or not.
function standing(draft: Draft<Presentation>, path: Path, change: FooterChange): void {
  for (const [i, shape] of draft.get<readonly Drawing[]>([...path, 'shapes'])!.entries()) {
    const type = shape.placeholder?.type;
    if (shape.type === 'shape' && (type === 'date' || type === 'footer' || type === 'header') && change[type]) draft.set([...path, 'shapes', i, 'text'], textFor(type, change));
  }
  const said: HeaderFooter = Object.fromEntries(edgesIn(change).map((edge) => [EDGE[edge], isShown(change, edge) ? undefined : false]));
  // Once there is such a setting, whatever it does not name is shown.
  if (draft.get([...path, 'headerFooter'])) draft.patch([...path, 'headerFooter'], said);
  else draft.set([...path, 'headerFooter'], Object.fromEntries((Object.keys(EDGE) as Edge[]).filter((edge) => change[edge] === undefined || !isShown(change, edge)).map((edge) => [EDGE[edge], false])));
}

// What the selected slide shows, for a dialog.
export function footersOf({ shapes }: { readonly shapes: readonly Drawing[] }): Readonly<Partial<Record<Edge, RichText>>> {
  return Object.fromEntries(shapes.flatMap((shape) => (shape.type === 'shape' && shape.placeholder && shape.placeholder.type in EDGE ? [[shape.placeholder.type, shape.text ?? richText()]] : [])));
}
