// The paper, and what is seen of the document.
import type { SectionProps } from '../../../word/model.ts';
import type { Control, Look } from '../../kit/control.ts';
import { lengthUnit } from '../../kit/form.ts';
import * as icons from '../../kit/icons/page.ts';
import { search, zoomIn } from '../../kit/icons/base.ts';
import type { WordUi } from '../ui.ts';
import { off } from './text.ts';

const pages = () => import('../../../word/edit/pages/index.ts');

const INCH = 72;
export const SIZES: readonly (readonly [string, number, number])[] = [
  ['Letter', 612, 792], ['Legal', 612, 1008], ['Tabloid', 792, 1224], ['Executive', 522, 756], ['A3', 841.9, 1190.55], ['A4', 595.3, 841.9], ['A5', 419.55, 595.3], ['B5', 498.9, 708.65], ['Envelope #10', 297, 684], ['Envelope DL', 311.8, 623.6],
];
const MARGINS: readonly (readonly [string, Pick<SectionProps, 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight'>])[] = [
  ['Normal', { marginTop: INCH, marginBottom: INCH, marginLeft: INCH, marginRight: INCH }], ['Narrow', { marginTop: INCH / 2, marginBottom: INCH / 2, marginLeft: INCH / 2, marginRight: INCH / 2 }],
  ['Moderate', { marginTop: INCH, marginBottom: INCH, marginLeft: INCH * 0.75, marginRight: INCH * 0.75 }], ['Wide', { marginTop: INCH, marginBottom: INCH, marginLeft: INCH * 2, marginRight: INCH * 2 }],
];

export const sectionOf = async (ui: WordUi): Promise<SectionProps> => {
  const { sectionsIn } = await pages();
  return sectionsIn(ui.document, ui.at)[0]?.props ?? ui.document.section;
};
const set = async (ui: WordUi, change: Partial<SectionProps>): Promise<void> => {
  const { setSectionProps } = await pages();
  ui.text((document, at) => setSectionProps(document, at, change));
};
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1;
const measure = (points: number): string => `${Math.round((points / lengthUnit().points) * 100) / 100}`;

export const WORD_PAGE: readonly Control<WordUi>[] = [
  {
    id: 'page-size', label: 'Page size', icon: icons.paper, kind: 'menu', group: 'Page', words: 'paper letter a4 legal', look: off,
    async entries(ui) {
      const { width, height, landscape } = await sectionOf(ui), [short, long] = [Math.min(width, height), Math.max(width, height)];
      return [
        ...SIZES.map(([label, across, down]) => ({ label, note: `${measure(across)} × ${measure(down)} ${lengthUnit().name}`, on: near(short, across) && near(long, down), run: () => set(ui, landscape ? { width: down, height: across } : { width: across, height: down }) })), '-', 'page-dialog',
      ];
    },
  },
  {
    id: 'margins', label: 'Margins', icon: icons.margins, kind: 'menu', group: 'Page', look: off,
    async entries(ui) {
      const props = await sectionOf(ui);
      return [...MARGINS.map(([label, margins]) => ({ label, note: `${measure(margins.marginTop)} / ${measure(margins.marginLeft)} ${lengthUnit().name}`, on: Object.entries(margins).every(([name, value]) => near(props[name as keyof typeof margins], value)), run: () => set(ui, margins) })), '-', 'page-dialog'];
    },
  },
  {
    id: 'orientation', label: 'Orientation', icon: icons.portrait, kind: 'menu', group: 'Page', words: 'landscape portrait turn', look: off,
    async entries(ui) {
      const { landscape = false } = await sectionOf(ui), { setOrientation } = await pages();
      return ([['Portrait', icons.portrait, false], ['Landscape', icons.landscape, true]] as const).map(([label, icon, is]) => ({ label, icon, on: landscape === is, run: () => { ui.text((document, at) => setOrientation(document, at, is)); } }));
    },
  },
  {
    id: 'columns', label: 'Columns', icon: icons.columns, kind: 'menu', group: 'Page', look: off,
    async entries(ui) {
      const { columns } = await sectionOf(ui), { setColumns } = await pages(), { insertColumnBreak } = await import('../../../word/edit/text.ts');
      return [
        ...['One', 'Two', 'Three', 'Four'].map((label, i) => ({ label, on: (columns?.count ?? 1) === i + 1, run: () => { ui.text((document, at) => setColumns(document, at, { count: i + 1, gap: columns?.gap ?? 36 })); } })), '-',
        { label: 'Line between', on: columns?.separator ?? false, off: (columns?.count ?? 1) < 2, run: () => { ui.text((document, at) => setColumns(document, at, { count: 2, gap: 36, ...columns, separator: !columns?.separator })); } },
        { label: 'Column break', run: () => { ui.text(insertColumnBreak); } },
      ];
    },
  },
  {
    id: 'section-break', label: 'Section break', icon: icons.section, kind: 'menu', group: 'Page', look: off,
    async entries(ui) {
      const { insertSectionBreak } = await pages();
      return ([['nextPage', 'On the next page'], ['continuous', 'On the same page'], ['evenPage', 'On the next even page'], ['oddPage', 'On the next odd page']] as const).map(([start, label]) => ({ label, run: () => { ui.text((document, at) => insertSectionBreak(document, at, start)); } }));
    },
  },
  { id: 'page-dialog', label: 'Page settings', icon: icons.page, group: 'Page', words: 'setup margins size header distance', look: off, run: async (ui) => { await (await import('../dialogs/page.ts')).pageDialog(ui); } },
  {
    id: 'page-color', label: 'Page color', icon: icons.theme, kind: 'color', group: 'Page', none: 'No color', words: 'background', look: off, palette: ({ palette }) => palette,
    pick: async (ui, color) => { const { setPageColor } = await import('../../../word/edit/properties.ts'); ui.input.run((document, selection) => setPageColor(document, selection, color)); },
  },
  { id: 'watermark', label: 'Watermark', icon: icons.watermark, group: 'Page', words: 'draft confidential behind', look: off, run: async (ui) => { await (await import('../dialogs/page.ts')).watermarkDialog(ui); } },
  {
    id: 'page-borders', label: 'Page border', icon: icons.borders, kind: 'menu', group: 'Page', words: 'frame', look: off,
    entries: () => [['None', undefined], ['Thin', { style: 'single', width: 0.5 }], ['Medium', { style: 'single', width: 1.5 }], ['Double', { style: 'double', width: 0.75 }], ['Dashed', { style: 'dashed', width: 1 }]].map(([label, line]) => ({
      label: label as string, run: async (ui: WordUi) => {
        const { setSectionProps } = await pages(), side = line && { ...(line as { style: string; width: number }), space: 24, color: { auto: true as const } };
        ui.text((document, at) => setSectionProps(document, at, { borders: side ? { top: side, bottom: side, left: side, right: side, offsetFrom: 'page' } : null }, 'document'));
      },
    })),
  },
  {
    id: 'line-numbers', label: 'Line numbers', icon: icons.lineNumbers, kind: 'menu', group: 'Page', look: off,
    entries: () => ([['None', null], ['Continuous', { every: 1, restart: 'continuous' }], ['Again on each page', { every: 1, restart: 'page' }], ['Again in each section', { every: 1, restart: 'section' }]] as const).map(([label, lineNumbers]) => ({
      label, run: async (ui: WordUi) => { const { setSectionProps } = await pages(); ui.text((document, at) => setSectionProps(document, at, { lineNumbers })); },
    })),
  },
  {
    id: 'hyphenation', label: 'Hyphenation', icon: icons.hyphens, group: 'Page', words: 'divide words', look: (ui): Look => ({ ...off(ui), on: ui.document.settings.hyphenation?.auto ?? false }),
    run: async (ui) => { const { setSettings } = await import('../../../word/edit/properties.ts'), { hyphenation } = ui.document.settings; ui.input.run((document, selection) => setSettings(document, selection, { hyphenation: { ...hyphenation, auto: !hyphenation?.auto } })); },
  },
];

export const WORD_VIEW: readonly Control<WordUi>[] = [
  { id: 'find', label: 'Find and replace', icon: search, group: 'Edit', keys: 'Mod+F', words: 'search substitute', run: async (ui) => { (await import('../find.ts')).openFind(ui); } },
  { id: 'replace', label: 'Replace', icon: search, group: 'Edit', keys: 'Mod+H', words: 'find substitute', look: (ui) => (ui.isReadOnly ? { off: true } : {}), run: async (ui) => { (await import('../find.ts')).openFind(ui, true); } },
  { id: 'chapters', label: 'Outline', icon: icons.navigation, group: 'View', words: 'navigation headings chapters', look: (ui) => ({ on: ui.shell.hasSide('chapters') }), run: async (ui) => { (await import('../sides/chapters.ts')).showChapters(ui); } },
  {
    id: 'page-count', label: 'Pages', text: true, group: 'View',
    look(ui) {
      const { layout } = ui.view.pages.shown;
      return { value: `Page ${ui.page} of ${Math.max(ui.page, layout.count)}` };
    },
    run: async (ui) => { (await import('../sides/chapters.ts')).showChapters(ui); },
  },
  { id: 'word-count', label: 'Word count', icon: icons.wordCount, group: 'Review', words: 'statistics letters characters paragraphs', run: async (ui) => { await (await import('../dialogs/small.ts')).countDialog(ui); } },
  { id: 'pageless', label: 'Lines as wide as the screen', icon: zoomIn, group: 'View', words: 'mobile phone reflow', look: (ui) => ({ on: ui.view.isPageless }), run: (ui) => { ui.view.isPageless = !ui.view.isPageless; } },
];
