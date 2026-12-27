// What is behind the three dots, and the menus of what was clicked with the other button: something on the slide, a slide in the list, the
// name of a section.
import { moveSection, removeSection } from '../../slides/edit/sections.ts';
import type { Entries, Item } from '../kit/control.ts';
import * as base from '../kit/icons/base.ts';
import * as draw from '../kit/icons/draw.ts';
import { comment } from '../kit/icons/insert.ts';
import * as slide from '../kit/icons/slide.ts';
import * as text from '../kit/icons/text.ts';
import { clipboard } from '../text/clipboard.ts';
import { follow, hasLink, removeLink } from './links.ts';
import type { SlidesUi } from './ui.ts';

export const MENU: Entries<SlidesUi> = [
  'download', 'print', 'print-as', '-',
  { label: 'Insert', icon: base.plus, menu: ['picture', 'table', 'chart', 'shapes', 'text-box', 'line', '-', 'equation', 'symbol', 'link', 'media', 'pen'] },
  { label: 'Format', icon: text.text, menu: ['strike', 'superscript', 'subscript', 'highlight', 'case', 'painter', 'clear-formatting', '-', 'outdent', 'indent', 'rtl', '-', 'text-anchor', 'text-direction', 'text-columns', 'text-fit'] },
  { label: 'Arrange', icon: draw.front, menu: ['draw-order', 'draw-align', 'draw-turn', 'draw-group', 'draw-ungroup', 'draw-duplicate', 'draw-merge', '-', 'draw-size', 'draw-alt'] },
  { label: 'Slide', icon: slide.slideAdd, menu: ['new-slide', 'duplicate-slide', 'delete-slide', 'hide-slide', '-', 'slide-layout', 'reset-slide', 'footers', 'sections'] },
  { label: 'Design', icon: slide.theme, menu: ['theme-colors', 'theme-fonts', 'background', 'slide-size', '-', 'master'] },
  { label: 'Motion', icon: slide.animate, menu: ['transition', 'animate', 'animations'] },
  { label: 'Show', icon: slide.present, menu: ['present-start', 'present', '-', 'show-settings'] },
  { label: 'Review', icon: comment, menu: ['comment', 'comments'] }, '-',
  'find', 'notes', 'slide-list',
];

const edits = (ui: SlidesUi): readonly Item<SlidesUi>[] => {
  const edit = (label: string, icon: string, command: 'cut' | 'copy' | 'paste'): Item<SlidesUi> => ({ label, icon, run: async () => { await clipboard(ui, command); } });
  return [...(ui.isReadOnly ? [] : [edit('Cut', base.cut, 'cut')]), edit('Copy', base.copy, 'copy'), ...(ui.isReadOnly ? [] : [edit('Paste', base.paste, 'paste')])] ;
};

export function menuAt(ui: SlidesUi): Entries<SlidesUi> {
  const { selection } = ui, both = edits(ui);
  if ('slides' in selection) return [...both, '-', 'new-slide', 'duplicate-slide', 'delete-slide', '-', 'slide-layout', 'reset-slide', 'hide-slide', 'sections', '-', 'background', 'transition'];
  const link = hasLink(ui) ? [{ label: 'Open link', icon: base.right, run: () => { follow(ui); } }, 'link', { label: 'Remove link', icon: text.unlink, run: () => { removeLink(ui); } }] as const : ['link'] as const;
  const table = ui.cells ? ['table-insert', 'table-delete-menu', 'table-merge', 'table-split', 'table-select', 'table-even-columns', 'table-even-rows', '-'] as const : [];
  if (ui.isWriting) return [...both, '-', ...table, ...link, 'comment', 'clear-formatting'];
  if (!ui.drawn.length) return [...both, '-', 'slide-layout', 'reset-slide', 'background', 'transition', '-', 'comment'];
  const isPicture = ui.drawn.some(({ type }) => type === 'picture');
  return [
    ...both, '-', ...(ui.chart ? ['chart-kind', 'chart-data', 'chart-parts', 'chart-look', '-'] : []), ...table, ...(isPicture ? ['draw-crop', 'draw-replace', 'draw-reset'] : []), 'draw-order', 'draw-align', 'draw-turn',
    ...(ui.drawn.length > 1 ? ['draw-group', 'draw-merge'] : []), ...(ui.drawn.some(({ type }) => type === 'group') ? ['draw-ungroup'] : []), 'draw-duplicate', '-', ...link, 'animate', 'comment', '-', 'draw-size', 'draw-alt',
  ];
}

export const sectionMenu = ({ document: { sections = [] } }: SlidesUi, index: number): Entries<SlidesUi> => [
  { label: 'Rename section', icon: base.edit, run: async (ui) => { await (await import('./dialogs/slide.ts')).nameSection(ui, index); } },
  { label: 'Move up', icon: base.up, off: index === 0, run: (ui) => ui.slides((document, selection) => moveSection(document, selection, index, index - 1)) },
  { label: 'Move down', icon: base.down, off: index === sections.length - 1, run: (ui) => ui.slides((document, selection) => moveSection(document, selection, index, index + 1)) }, '-',
  { label: 'Remove section', icon: base.close, run: (ui) => ui.slides((document, selection) => removeSection(document, selection, index)) },
  { label: 'Remove section and slides', icon: base.trash, run: (ui) => ui.slides((document, selection) => removeSection(document, selection, index, true)) },
];
