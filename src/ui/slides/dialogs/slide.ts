// What is asked about slides: the names of sections, what stands at the foot of each, and how the show goes.
import type { TextField } from '../../../core/drawing/model.ts';
import { embeds, plainText } from '../../../core/text/text.ts';
import { Draft } from '../../../core/drawing/edit/draft.ts';
import { footersOf, setFooters } from '../../../slides/edit/footers.ts';
import { addSection, renameSection } from '../../../slides/edit/sections.ts';
import { fieldText } from '../../../slides/layout/fields.ts';
import { ask } from '../../kit/form.ts';
import { titleOf } from '../links.ts';
import type { SlidesUi } from '../ui.ts';

const DATES = [1, 2, 4, 5, 6, 8, 12].map((number) => `datetime${number}`); // those of PowerPoint's ways that differ enough to choose from

export async function nameSection(ui: SlidesUi, index: number | undefined): Promise<void> {
  const now = index === undefined ? '' : ui.document.sections?.[index]?.name ?? '';
  const given = await ask(ui.kit, index === undefined ? 'New section' : 'Rename section', { width: 320, fields: { name: { kind: 'text', label: 'Name', value: now } }, done: index === undefined ? 'Add' : 'Rename', check: ({ name }) => (name.trim() ? undefined : 'It needs a name') });
  if (!given) return;
  const name = given.name.trim();
  if (index === undefined) ui.slides((document, selection) => addSection(document, selection, name));
  else ui.change((document) => renameSection(document, undefined, index, name));
}

export async function footerDialog(ui: SlidesUi): Promise<void> {
  const { slide, document: { hideTitleFooters = false } } = ui;
  if (!slide) return;
  const { date, footer, slideNumber } = footersOf(slide), embed = date && [...embeds(date)].find((one) => one.embed.type === 'field')?.embed as TextField | undefined, fixed = date && !embed ? plainText(date) : '';
  const today = ui.view.environment.now ?? new Date(), dates = DATES.map((name) => [name, fieldText({ type: 'field', field: name, text: '' }, undefined, today, navigator.language)] as const), now = dates.some(([name]) => name === embed?.field) ? embed!.field : DATES[0];
  const given = await ask(ui.kit, 'Footer and slide number', {
    width: 380,
    fields: {
      number: { kind: 'check', label: 'Slide number', value: slideNumber !== undefined },
      date: { kind: 'choice', label: 'Date', value: !date ? '' : embed ? now : 'fixed', options: [['', 'None'], ...dates, ['fixed', 'Always the one below']] },
      fixed: { kind: 'text', label: 'Date that stays', value: fixed },
      footer: { kind: 'text', label: 'Footer', value: footer ? plainText(footer) : '' },
      notOnTitle: { kind: 'check', label: 'Not on title slides', value: hideTitleFooters },
      all: { kind: 'check', label: 'On all slides', value: true },
    },
  });
  if (!given) return;
  const text = given.footer.trim(), chosen = given.date === 'fixed' ? given.fixed.trim() || null : given.date ? { field: given.date } : null;
  ui.slides((document, selection) => setFooters(document, selection, { slideNumber: given.number, footer: text || null, date: chosen }, { all: given.all, notOnTitle: given.notOnTitle }));
}

export async function showDialog(ui: SlidesUi): Promise<void> {
  const { slides, show = {} } = ui.document, { slides: part } = show, names = slides.map((slide, i) => [`${i + 1}`, titleOf(slide, i)] as const);
  if (!slides.length) return;
  const isRange = part !== undefined && 'from' in part, given = await ask(ui.kit, 'Settings of the show', {
    width: 380,
    fields: {
      from: { kind: 'choice', label: 'First slide', value: isRange ? `${part.from}` : '1', options: names }, to: { kind: 'choice', label: 'Last slide', value: isRange ? `${part.to}` : `${slides.length}`, options: names },
      loop: { kind: 'check', label: 'Start again after the last slide', value: show.loop ?? false }, timings: { kind: 'check', label: 'Go on by itself where a slide has a time', value: show.useTimings ?? true },
      animation: { kind: 'check', label: 'With animations', value: show.animation ?? true },
    },
    check: ({ from, to }) => (Number(from) > Number(to) ? 'The first slide comes after the last' : undefined),
  });
  if (!given) return;
  const from = Number(given.from), to = Number(given.to), isAll = from === 1 && to === slides.length;
  ui.change((document) => {
    const draft = new Draft(document), { slides: before, loop: _, useTimings: __, animation: ___, ...rest } = document.show ?? {}, chosen = isAll ? (isRange ? undefined : before) : { from, to };
    draft.set(['show'], { ...rest, ...(chosen && { slides: chosen }), ...(given.loop && { loop: true }), ...(!given.timings && { useTimings: false }), ...(!given.animation && { animation: false }) });
    return draft;
  });
}
