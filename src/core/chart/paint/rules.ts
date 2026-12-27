// What decides how large the parts of a chart are and where they go. Excel's rules are for all charts but those of OpenDocument,
// which are laid out as LibreOffice does it (libreoffice/, loaded for them only).
import type { Item, Rect } from '../../paint/scene.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import type { LabelPosition } from '../model.ts';
import type { Scale } from '../scale.ts';
import { arrange, cartesianPlotArea, plainPlotArea, titlePlaces, type Arrangement, type AxisTitleView, type Plotting } from './arrange.ts';
import { labelsOf, scaleOf, type AxisUse } from './axes.ts';
import type { AxisLabels, Placement } from './axis-labels.ts';
import type { PlotView } from './data.ts';
import { placeLabel, type Mark } from './labels.ts';
import type { Kit } from './look.ts';
import type { Measures } from './measures.ts';
import { circleFor, type Circle } from './radar.ts';
import { drawRound } from './round.ts';
import type { Label, TextRules } from './text.ts';

export interface Rules {
  readonly measures?: Measures;            // absent: those of the chart's kind
  readonly text?: TextRules;
  arrange(plots: readonly PlotView[], kit: Kit): Arrangement;
  cartesianPlotArea(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Plotting;
  plainPlotArea(arrangement: Arrangement, kit: Kit): Rect;
  titlePlaces(one: AxisTitleView, plotting: Plotting, kit: Kit): Readonly<Record<'title' | 'units', readonly [number, number]>>;
  scaleOf(use: AxisUse, length: number, font: CharacterProps, kit: Kit, room?: number): Scale;
  labelsOf(use: AxisUse, scale: Scale, placement: Placement, kit: Kit): AxisLabels;
  placeLabel(mark: Mark, position: LabelPosition | undefined, label: Label, kit: Kit): Point; // of a point: its top left
  circleFor(names: readonly Label[], angles: readonly number[], arrangement: Arrangement, kit: Kit): Circle; // of a radar chart, whose corners are in these directions
  drawRound(plots: readonly PlotView[], area: Rect, kit: Kit): Item[];
  aroundCube(kit: Kit): { readonly x: number; readonly y: number }; // what stays free beside a box in three dimensions and its labels
  slant(radians: number): number;          // how far the depth of such a box at right angles goes aside or up
  readonly isCubeInShape?: boolean;        // it has the proportions of its space, rather than filling it
}

export const EXCEL: Rules = { arrange, cartesianPlotArea, plainPlotArea, titlePlaces, scaleOf, labelsOf, placeLabel, circleFor, drawRound, aroundCube: () => ({ x: 18, y: 14 }), slant: Math.sin, isCubeInShape: true };
