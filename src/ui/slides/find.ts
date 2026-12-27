// Finding and replacing in all slides, in a corner over the one that is seen.
import type { Query } from '../../core/text/edit/find.ts';
import { isCaret, rangeOf, select, textOf } from '../../core/text/edit/selection.ts';
import { plainText } from '../../core/text/text.ts';
import { find, findNext, replace, replaceAll } from '../../slides/edit/text.ts';
import { findPanel, type Finder } from '../kit/find-panel.ts';
import type { SlidesUi } from './ui.ts';

const open = new WeakMap<SlidesUi, Finder>();

export function openFind(ui: SlidesUi, replacing = false): void {
  const there = open.get(ui), chosen = chosenText(ui);
  if (there) { there.show(chosen, replacing); return; }
  let query: Query = {}, isStale = false;
  const look = (): number => {
    isStale = false;
    ui.found = query.text ? find(ui.document, query, { notes: false }) : [];
    ui.view.later();
    return ui.found.length;
  };
  const step = (direction: -1 | 1): void => {
    const next = query.text ? findNext(ui.document, ui.isWriting && ui.at ? ui.at : select([...ui.list, 0, 'text'], 0), query, direction, { notes: false }) : undefined;
    if (next) ui.input.select(next);
  };
  const count = (): { readonly at: number; readonly of: number } => {
    if (isStale) look();
    const here = ui.isWriting && ui.at ? rangeOf(ui.document, ui.at) : undefined;
    return { at: here ? ui.found.findIndex(({ path, from, to }) => from === here.from && to === here.to && path.join() === here.path.join()) + 1 : 0, of: ui.found.length };
  };
  const panel = findPanel({
    canReplace: !ui.isReadOnly,
    find: (text, options) => { query = { text, ...options }; look(); if (ui.found.length) step(1); return count(); },
    step: (direction) => { step(direction); return count(); },
    replace(text) {
      const { at } = count(), match = find(ui.document, query, { notes: false })[at - 1];
      if (match) ui.text((document, here) => replace(document, here, [match], query, { text }));
      isStale = true;
      look();
      step(1);
      return count();
    },
    replaceAll(text) {
      let done = 0;
      ui.input.run((document, selection) => { const edit = replaceAll(document, selection as never, query, { text }, { notes: false }); done = edit.count; return { ops: edit.ops, selection: { drawings: [] } }; });
      look();
      ui.kit.say(done === 1 ? '1 replaced' : `${done.toLocaleString()} replaced`);
      return count();
    },
    close() {
      open.delete(ui);
      stop();
      ui.found = [];
      ui.view.later();
      ui.focus();
    },
  });
  const stop = ui.editor.on(() => { isStale = true; });
  open.set(ui, panel);
  ui.view.desk.append(panel.element);
  panel.show(chosen, replacing);
}

// What is selected, if it is something to look for: a few words of one paragraph.
function chosenText({ isWriting, document, at }: SlidesUi): string {
  if (!isWriting || !at || isCaret(at) || at.anchor.path.join() !== at.focus.path.join()) return '';
  const { path, from, to } = rangeOf(document, at), text = to - from > 200 ? '' : plainText(textOf(document, path), () => '\n').slice(from, to);
  return text.includes('\n') ? '' : text;
}
