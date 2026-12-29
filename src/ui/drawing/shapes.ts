// The shapes to choose from, each as it will be, and what is drawn by hand.
import { loadPresets, type Presets } from '../../core/drawing/geometry/presets.ts';
import { resolveGeometry } from '../../core/drawing/geometry/shape.ts';
import { line, shape } from '../../core/drawing/edit/insert.ts';
import { eraser, highlighter, pen, pointByPoint, scribble } from '../../core/drawing/edit/pointer/modes/index.ts';
import type { Tool } from '../../core/drawing/edit/pointer/drag.ts';
import type { Geometry } from '../../core/drawing/model.ts';
import type { PathData } from '../../core/paint/scene.ts';
import type { Entries } from '../kit/control.ts';
import { h, onPress, svg } from '../kit/dom.ts';
import * as icons from '../kit/icons/draw.ts';
import type { DrawingUi } from './ui.ts';

const LINES: readonly (readonly [string, string, () => Tool])[] = [
  ['Line', 'M3 19L21 5', () => ({ line: {} })], ['Arrow', 'M3 19L21 5M13 5h8v8', () => ({ line: { arrow: 'end' } })], ['Double arrow', 'M4 19L20 5M13 5h7v7M4 12v7h7', () => ({ line: { arrow: 'both' } })],
  ['Elbow connector', 'M3 5h9v14h9', () => ({ line: { preset: 'bentConnector3' } })], ['Elbow arrow', 'M3 5h9v14h9M17 15l4 4l-4 4', () => ({ line: { preset: 'bentConnector3', arrow: 'end' } })], ['Curved connector', 'M3 5c12 0 6 14 18 14', () => ({ line: { preset: 'curvedConnector3' } })],
  ['Curve', icons.curve, () => pointByPoint({}, { curved: true })], ['Polygon', 'M4 18l3-12l11-2l3 10l-8 6z', () => pointByPoint()], ['Scribble', icons.freehand, () => scribble()],
];

const GROUPS: readonly (readonly [string, string])[] = [
  ['Basic', 'rect roundRect ellipse triangle rtTriangle parallelogram trapezoid diamond pentagon hexagon octagon plus can cube bevel donut noSmoking blockArc foldedCorner smileyFace heart lightningBolt sun moon cloud arc chord teardrop frame halfFrame corner plaque bracketPair bracePair'],
  ['Arrows', 'rightArrow leftArrow upArrow downArrow leftRightArrow upDownArrow quadArrow bentArrow uturnArrow curvedRightArrow notchedRightArrow homePlate chevron rightArrowCallout circularArrow'],
  ['Flowchart', 'flowChartProcess flowChartAlternateProcess flowChartDecision flowChartInputOutput flowChartPredefinedProcess flowChartDocument flowChartMultidocument flowChartTerminator flowChartPreparation flowChartManualInput flowChartConnector flowChartMagneticDisk flowChartDelay flowChartDisplay'],
  ['Stars and callouts', 'star4 star5 star6 star8 star12 star24 irregularSeal1 ribbon2 ribbon wave horizontalScroll verticalScroll wedgeRectCallout wedgeRoundRectCallout wedgeEllipseCallout cloudCallout borderCallout1'],
  ['Equation', 'mathPlus mathMinus mathMultiply mathDivide mathEqual mathNotEqual'],
];

const words = (preset: string): string => preset.replace(/^flowChart/, '').replace(/^math/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^rt /, 'right ').replace(/^rect$/i, 'rectangle').toLowerCase().replace(/^./, (first) => first.toUpperCase());
export const svgPath = (path: PathData): string => path.map(([command, ...numbers]) => command + numbers.map((number) => Math.round(number * 100) / 100).join(' ')).join('');

export function shapePicture(geometry: Geometry, presets: Presets, width = 22, height = 18): SVGElement {
  const { paths } = resolveGeometry(geometry, width, height, presets);
  return svg('svg', { viewBox: `-1 -1 ${width + 2} ${height + 2}`, width: width + 2, height: height + 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linejoin': 'round' }, ...paths.map(({ path }) => svg('path', { d: svgPath(path) })));
}

const tile = (label: string, content: Node, act: () => void): HTMLElement => {
  const button = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, style: { 'min-width': '31px', 'min-height': '31px', padding: '2px' } }, content);
  onPress(button, act, 'touch');
  return button;
};
const heading = (text: string): Node => h('div', { class: 'to-heading' }, text);
const gallery = (...tiles: readonly Node[]): Node => h('div', { class: 'to-gallery', style: { '--columns': '10', gap: '0' } }, ...tiles);

async function groups(pick: (preset: string) => void): Promise<Node[]> {
  const presets = await loadPresets();
  return GROUPS.flatMap(([name, all]) => [heading(name), gallery(...all.split(' ').filter((preset) => presets.shape(preset)).map((preset) => tile(words(preset), shapePicture({ preset }, presets), () => { pick(preset); })))]);
}

export async function shapePanel(ui: DrawingUi, close: () => void): Promise<Node> {
  const take = (tool: Tool): void => { close(); ui.kit.track(ui.tool(tool)); };
  const lines = LINES.map(([label, path, tool]) => tile(label, svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg('path', { d: path })), () => { take(tool()); }));
  return h('div', {}, heading('Lines'), gallery(...lines), ...await groups((preset) => { take({ make: (frame) => shape(preset, frame), size: [96, 72] }); }));
}

export const changePanel = async (pick: (geometry: Geometry) => void): Promise<Node> => h('div', {}, ...await groups((preset) => { pick({ preset }); }));

const INKS: readonly (readonly [string, string])[] = [['Black', '000000'], ['Red', 'C00000'], ['Blue', '0070C0'], ['Green', '00B050']];

export const penEntries = (): Entries<DrawingUi> => [
  ...INKS.map(([label, rgb]) => ({ label: `${label} pen`, icon: icons.freehand, run: (ui: DrawingUi) => ui.tool(pen({ color: { rgb } })) })),
  { label: 'Yellow highlighter', icon: icons.line, run: (ui) => ui.tool(highlighter({ color: { rgb: 'FFFF00' } })) }, { label: 'Green highlighter', icon: icons.line, run: (ui) => ui.tool(highlighter({ color: { rgb: '92D050' } })) },
  { label: 'Eraser', icon: icons.eraser, run: (ui) => ui.tool(eraser()) }, '-', { label: 'Stop drawing', icon: icons.connector, run: (ui) => ui.tool(undefined) },
];
