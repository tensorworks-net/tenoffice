// Two sides have worked on a document without hearing of each other, for days perhaps. Everything that they wrote is there, and yet it is not
// always what a person would call right. Whoever comes back sees to that (`Editor.reunite`), with a change like any other.
//
// In a text: one has deleted a paragraph, and the other one has written into it. That stays, for nobody has deleted it, but it is at the
// beginning of the next paragraph, which it has nothing to do with. So it becomes a paragraph again. What sheets do is in sheets/edit/apart.ts.
import { get, type Op, type Path } from '../document/op.ts';
import { sliceText, type DeltaItem } from '../text/delta.ts';
import { blockLength, isParagraph, plainText, type RichText } from '../text/text.ts';
import type { ObjectId, Version } from './change.ts';
import { TEXT } from './elements.ts';
import type { Applied } from './history.ts';
import type { Inside } from './replica.ts';
import type { ItemRun, Order } from './state.ts';

export type Side = 'known' | 'mine' | 'theirs'; // whose something is; both sides know what was there before
export type SideOf = (by: Applied | undefined) => Side;

// `known` is the version that both sides had, and `own` are the numbers with which one has written since. What was begun before that is known.
export const sidesFrom = (known: Version, own: readonly number[]): SideOf => (by) =>
  (!by || by.seq <= (known[by.client] ?? 0) ? 'known' : own.includes(by.client) ? 'mine' : 'theirs');

export interface Reunion {
  readonly inside: Inside;
  readonly sideOf: SideOf;
  document(): unknown;
  find(object: ObjectId): Path | undefined;
}

export function* paragraphsAgain({ inside: { orders, history }, sideOf, document, find }: Reunion): Generator<Op> {
  for (const order of orders.values()) {
    const path = order.elements === TEXT ? find(order.owner) : undefined;
    if (!path) continue;
    let end = 0;
    const delta = marksFor(order, get(document(), path) as RichText, (run) => sideOf(history.appliedOf([run.client, run.counter])), sideOf)
      .flatMap(({ at, mark }): DeltaItem[] => {
        const retain = at - end;
        end = at;
        return [{ retain }, mark];
      });
    if (delta.length) yield { path, delta };
  }
}

// Where paragraphs have to end that somebody has deleted, and how these looked.
function marksFor({ sequence }: Order, text: RichText, writtenBy: (run: ItemRun) => Side, sideOf: SideOf): { readonly at: number; readonly mark: DeltaItem }[] {
  const found: { readonly at: number; readonly mark: DeltaItem }[] = [];
  let index = 0, writer: Side | undefined, words = '', isOther = false;
  // What has been read of the paragraph so far: whether it is only what one side has written into one that was there.
  const begin = (): void => { [writer, words, isOther] = [undefined, '', false]; };
  for (const { run } of sequence.shown()) {
    const value = run.value as RichText | { readonly insert: string } | undefined, side = writtenBy(run as ItemRun);
    if (run.state?.isPlace) continue;
    const content = run.visible ? sliceText(text, index, index + run.length) : value && 'blocks' in value ? value : undefined; // what is typed has no marks
    const deleters = run.visible ? [] : (run.state?.deletedBy ?? []).filter(({ off }) => !off).map(sideOf);
    let at = index;
    for (const block of content?.blocks ?? []) {
      const isWhole = isParagraph(block) && !block.open, letters = isParagraph(block) ? plainText({ blocks: [block] }) : '';
      if (run.visible) {
        if (!isParagraph(block)) begin();
        else if (block.content.length) {
          isOther ||= side === 'known' || (writer !== undefined && writer !== side);
          writer = side;
          words += letters;
        }
        at += blockLength(block);
        if (isWhole) begin();
      } else if (isWhole && words.trim() && !isOther && deleters.length && deleters.every((one) => one !== 'known' && one !== writer)) {
        const { section: _, ...paragraph } = block.props;
        found.push({ at, mark: { insert: '\n', props: block.mark ?? {}, paragraph } });
        begin();
      }
    }
    if (run.visible) index += run.length;
  }
  return found;
}
