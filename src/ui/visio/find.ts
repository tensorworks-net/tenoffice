// Finding and replacing on all pages, in a corner over the one that is seen.
import { isCaret, rangeOf, textOf } from '../../core/text/edit/selection.ts';
import { plainText } from '../../core/text/text.ts';
import { find, findNext, replace, replaceAll, type Query } from '../../visio/edit/index.ts';
import { type Asked, findPanel, type Finder } from '../kit/find-panel.ts';
import type { ChartUi } from './ui.ts';

const open = new WeakMap<ChartUi, Finder>();

export function openFind(ui: ChartUi, how: Asked): void {
  const there = open.get(ui), asked = { text: chosenText(ui), ...how };
  if (there) { there.show(asked); return; }
  let query: Query = {}, isStale = false;
  const look = (): number => {
    isStale = false;
    ui.found = query.text ? find(ui.document, query) : [];
    ui.view.later();
    return ui.found.length;
  };
  const step = (direction: -1 | 1): void => {
    const next = query.text ? findNext(ui.document, ui.isWriting ? ui.at : undefined, query, direction, ui.index) : undefined;
    if (next) ui.input.select(next);
  };
  const count = (): { readonly at: number; readonly of: number } => {
    if (isStale) look();
    const here = ui.isWriting && ui.at ? rangeOf(ui.document, ui.at) : undefined;
    return { at: here ? ui.found.findIndex(({ path, from, to }) => from === here.from && to === here.to && path.join() === here.path.join()) + 1 : 0, of: ui.found.length };
  };
  const panel = findPanel({
    find: (text, options) => { query = { text, ...options }; look(); if (ui.found.length) step(1); return count(); },
    step: (direction) => { step(direction); return count(); },
    replace(text) {
      const { at } = count(), match = find(ui.document, query)[at - 1];
      if (match) ui.do((document, selection) => replace(document, selection, [match], query, { text }));
      isStale = true;
      look();
      step(1);
      return count();
    },
    replaceAll(text) {
      let done = 0;
      ui.do((document) => { const edit = replaceAll(document, { shapes: [] }, query, { text }); done = edit.count; return edit; });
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
  ui.shell.main.append(panel.element);
  panel.show(asked);
}

// What is selected, if it is something to look for: a few words of one paragraph.
function chosenText({ isWriting, document, at }: ChartUi): string {
  if (!isWriting || !at || isCaret(at) || at.anchor.path.join() !== at.focus.path.join()) return '';
  const { path, from, to } = rangeOf(document, at), text = to - from > 200 ? '' : plainText(textOf(document, path), () => '\n').slice(from, to);
  return text.includes('\n') ? '' : text;
}
