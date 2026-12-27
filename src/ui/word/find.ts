// Finding and replacing, in a corner over the text. All places are shown at once, and one goes from one to the next.
import type { Query } from '../../core/text/edit/find.ts';
import { isCaret, rangeOf, textOf } from '../../core/text/edit/selection.ts';
import { find, findNext, replace, replaceAll } from '../../word/edit/format.ts';
import { rangesOf } from '../../word/edit/cells.ts';
import { findPanel, type Finder } from '../kit/find-panel.ts';
import { textBetween } from '../../word/fields/survey.ts';
import type { WordUi } from './ui.ts';

const open = new WeakMap<WordUi, Finder>();

export function openFind(ui: WordUi, replacing = false): void {
  const there = open.get(ui), chosen = chosenText(ui);
  if (there) { there.show(chosen, replacing); return; }
  let query: Query = {}, isStale = false;
  const look = (): number => {
    isStale = false;
    ui.found = query.text ? find(ui.document, query) : [];
    ui.view.later();
    return ui.found.length;
  };
  const step = (direction: -1 | 1): void => {
    const next = query.text ? findNext(ui.document, ui.at, query, direction) : undefined;
    if (next) ui.input.select(next);
  };
  const count = (): { readonly at: number; readonly of: number } => {
    if (isStale) look();
    const [here] = rangesOf(ui.document, ui.at);
    return { at: here ? ui.found.findIndex(({ path, from, to }) => from === here.from && to === here.to && path.join() === here.path.join()) + 1 : 0, of: ui.found.length };
  };
  const panel = findPanel({
    canReplace: !ui.isReadOnly,
    find: (text, options) => { query = { text, ...options }; look(); if (ui.found.length) step(1); return count(); },
    step: (direction) => { step(direction); return count(); },
    replace(text) {
      const { at } = count(), match = find(ui.document, query)[at - 1];
      if (match) ui.text((document, here) => replace(document, here, [match], query, { text }));
      isStale = true;
      look();
      step(1);
      return count();
    },
    replaceAll(text) {
      let done = 0;
      ui.text((document, here) => { const edit = replaceAll(document, here, query, { text }); done = edit.count; return edit; });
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
  panel.show(chosen, replacing);
}

// What is selected, if it is something to look for: a few words of one paragraph.
function chosenText({ takesText, document, at }: WordUi): string {
  if (!takesText || isCaret(at) || at.anchor.path.join() !== at.focus.path.join()) return '';
  const { path, from, to } = rangeOf(document, at), text = to - from > 200 ? '' : textBetween(textOf(document, path), from, to);
  return /[\n\r]/.test(text) ? '' : text;
}
