// Formats that depend on what is in the cells: those that are given most, and what each of them asks for.
import { addCondition, clearConditions, conditionsAt } from '../../sheets/edit/conditions.ts';
import { iconScene } from '../../sheets/layout/conditions/icons.ts';
import { loadConditions } from '../../sheets/layout/conditions/load.ts';
import { solidFill } from '../../sheets/built-in.ts';
import { showPage } from '../../core/paint/show.ts';
import type { CellFormat, ConditionalRule, Threshold } from '../../sheets/model.ts';
import type { Entries, Item } from '../kit/control.ts';
import { h, onPress } from '../kit/dom.ts';
import { ask } from '../kit/form.ts';
import * as icons from '../kit/icons/sheet.ts';
import type { SheetsUi } from './ui.ts';

export const LOOKS: readonly (readonly [string, CellFormat])[] = [
  ['Red', { fill: solidFill('FFC7CE'), font: { color: { rgb: '9C0006' } } }], ['Yellow', { fill: solidFill('FFEB9C'), font: { color: { rgb: '9C5700' } } }], ['Green', { fill: solidFill('C6EFCE'), font: { color: { rgb: '006100' } } }], ['Blue', { fill: solidFill('DDEBF7'), font: { color: { rgb: '1F4E78' } } }],
  ['Red text', { font: { color: { rgb: 'C00000' } } }], ['Bold', { font: { bold: true } }], ['Crossed out', { font: { strike: 'single', color: { rgb: '808080' } } }],
];
export const lookField = { kind: 'choice', label: 'Look', options: LOOKS.map(([name]) => [name, name] as const) } as const;
export const lookOf = (name: string): CellFormat => LOOKS.find(([one]) => one === name)?.[1] ?? {};

const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['tomorrow', 'Tomorrow'], ['last7Days', 'In the last 7 days'], ['thisWeek', 'This week'], ['lastWeek', 'Last week'], ['nextWeek', 'Next week'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['nextMonth', 'Next month']] as const;

// As formulas have it: a number, a place or a formula as it is, and everything else as a text.
export const operandOf = (typed: string): string => {
  const text = typed.trim(), plain = text.replace(/^=/, '');
  return text.startsWith('=') || /^-?[\d.]+(e[+-]?\d+)?$/i.test(text) || /^\$?[a-z]{1,3}\$?\d+$/i.test(text) || /^".*"$/.test(text) ? plain : `"${text.replaceAll('"', '""')}"`;
};

const add = (ui: SheetsUi, rule: ConditionalRule, format?: CellFormat): void => {
  ui.do((document, selection) => addCondition(document, selection, { rule, ...(format && { format }) }, ui.context), 'formatCells');
  void loadConditions(ui.document, ui.calculation).then(() => { ui.view.refresh(); });
};

const asking = (label: string, title: string, rule: (value: string, other: string) => ConditionalRule, how: { readonly two?: true; readonly value?: string } = {}): Item<SheetsUi> => ({ label, run: async (ui) => {
  const given = await ask(ui.kit, title, { fields: {
    value: { kind: 'text', label: how.two ? 'From' : 'Value', value: how.value ?? '', ...(how.two && { half: true }) }, ...(how.two && { other: { kind: 'text', label: 'To', half: true } as const }), look: lookField,
  }, check: ({ value }) => (value.trim() ? undefined : 'Write a value') }) as { readonly value: string; readonly other?: string; readonly look: string } | undefined;
  if (given) add(ui, rule(given.value, given.other ?? ''), lookOf(given.look));
} });
const looking = (label: string, rule: ConditionalRule): Item<SheetsUi> => ({ label, menu: LOOKS.map(([name, format]) => ({ label: name, run: (ui) => { add(ui, rule, format); } })) });

const BARS = ['638EC6', '63C384', 'FF555A', 'FFB628', '008AEF', 'D6007B'];
const RED = 'F8696B', YELLOW = 'FFEB84', GREEN = '63BE7B', WHITE = 'FFFFFF';
const SCALES = [[RED, YELLOW, GREEN], [GREEN, YELLOW, RED], [RED, WHITE, GREEN], [GREEN, WHITE, RED], [WHITE, RED], [WHITE, GREEN], ['5A8AC6', WHITE, RED], [YELLOW, GREEN]];
const SETS = ['3Arrows', '3TrafficLights1', '3Symbols', '3Flags', '3Stars', '3Triangles', '4Arrows', '4Rating', '5Arrows', '5Rating', '5Quarters', '5Boxes'];

const stops = (colors: readonly string[]): ConditionalRule => ({ type: 'scale', stops: colors.map((rgb, i) => ({ at: i === 0 ? { type: 'min' } : i === colors.length - 1 ? { type: 'max' } : { type: 'percentile', value: '50' } satisfies Threshold, color: { rgb } })) });
const setOf = (set: string): ConditionalRule => { const count = Number(set[0]); return { type: 'icons', set, thresholds: Array.from({ length: count }, (_, i) => ({ type: 'percent', value: String(Math.round((i * 100) / count)) })) }; };

const gallery = (ui: SheetsUi, tiles: readonly (readonly [string, Node, ConditionalRule])[], columns: number): Node => h('div', { class: 'to-gallery', style: { '--columns': String(columns) } }, ...tiles.map(([label, content, rule]) => {
  const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label }, content);
  onPress(tile, () => { ui.kit.closeAll(true); add(ui, rule); }, 'touch');
  return tile;
}));

function iconRow(set: string): Node {
  const count = Number(set[0]), canvas = h('canvas', { 'aria-hidden': 'true' });
  void showPage(canvas, { width: count * 13 + 2, height: 14, scene: Array.from({ length: count }, (_, i) => iconScene(set, i, i * 13 + 1, 1, 12)).flat() } as never, {} as never);
  return canvas;
}

export function conditionEntries(ui: SheetsUi): Entries<SheetsUi> {
  const cell = (operator: Extract<ConditionalRule, { type: 'cell' }>['operator']) => (value: string, other: string): ConditionalRule => ({ type: 'cell', operator, formulas: [operandOf(value), ...(operator === 'between' ? [operandOf(other)] : [])] });
  return [
    { label: 'Highlight', icon: icons.conditions, menu: [
      asking('More than…', 'Cells with more than', cell('greaterThan')), asking('Less than…', 'Cells with less than', cell('lessThan')), asking('Between…', 'Cells between', cell('between'), { two: true }), asking('Equal to…', 'Cells equal to', cell('equal')),
      asking('With the text…', 'Cells with the text', (text) => ({ type: 'text', operator: 'contains', text })), { label: 'With a date', menu: PERIODS.map(([period, label]) => looking(label, { type: 'date', period })) }, '-',
      looking('Duplicates', { type: 'duplicates' }), looking('Empty cells', { type: 'blanks' }), looking('Errors', { type: 'errors' }),
      asking('By a formula…', 'Cells for which this is true', (value) => ({ type: 'formula', formulas: [value.trim().replace(/^=/, '')] }), { value: '=' }),
    ] },
    { label: 'Top and bottom', icon: icons.sortDown, menu: [
      looking('Top 10', { type: 'top', rank: 10 }), looking('Top 10%', { type: 'top', rank: 10, percent: true }), looking('Bottom 10', { type: 'top', rank: 10, bottom: true }), looking('Bottom 10%', { type: 'top', rank: 10, percent: true, bottom: true }), '-', looking('Above average', { type: 'average' }), looking('Below average', { type: 'average', below: true }),
    ] },
    { label: 'Bars', icon: icons.chart, menu: [{ node: () => gallery(ui, BARS.map((rgb, i) => [`Bars ${i + 1}`, h('i', { style: { width: '44px', height: '14px', 'border-radius': '2px', background: `linear-gradient(90deg, #${rgb}, #${rgb}40)` } }), { type: 'bar', min: { type: 'autoMin' }, max: { type: 'autoMax' }, color: { rgb } }]), 3) }] },
    { label: 'Color scale', icon: icons.palette, menu: [{ node: () => gallery(ui, SCALES.map((colors, i) => [`Scale ${i + 1}`, h('i', { style: { width: '44px', height: '18px', 'border-radius': '2px', background: `linear-gradient(${colors.map((rgb) => `#${rgb}`).join(', ')})` } }), stops(colors)]), 4) }] },
    { label: 'Icons', icon: icons.count, menu: [{ node: () => gallery(ui, SETS.map((set) => [set, iconRow(set), setOf(set)]), 3) }] }, '-',
    { label: 'Clear in these cells', icon: icons.eraser, off: !conditionsAt(ui.document, ui.cells).length, run: () => { ui.do((document, selection) => clearConditions(document, selection), 'formatCells'); } },
    { label: 'Clear in the sheet', off: !ui.sheet.conditions?.length, run: () => { ui.do((document, selection) => clearConditions(document, selection, true), 'formatCells'); } },
    'conditions-all',
  ];
}
