// What the controls for pictures, shapes and charts work on, in whichever application they are.
import type { Edit } from '../../core/document/op.ts';
import type { DrawingOptions, DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Mode } from '../../core/drawing/edit/pointer/grips.ts';
import type { Tool } from '../../core/drawing/edit/pointer/drag.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Media } from '../../core/document/document.ts';
import type { ChartKind } from '../../core/chart/create.ts';
import type { ColorContext } from '../../core/color.ts';
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import type { Palette } from '../kit/colors.ts';
import type { Kit } from '../kit/flyout.ts';
import type { ListAction } from '../../core/drawing/edit/lists.ts';

// With what an application says of its drawings: on slides, where those are that stand where the layout has them.
export type DrawingCommand = <D>(document: D, selection: DrawingSelection, options?: DrawingOptions) => Edit<DrawingSelection>;

export interface DrawingUi {
  readonly kit: Kit;
  readonly palette: Palette;
  readonly drawn: readonly Drawing[];      // those that are selected
  readonly canInsert: boolean;
  draw(command: DrawingCommand): unknown;
  editList?(action: ListAction): unknown; // when the objects are in a text instead of a list
  tool(tool: Tool | undefined): Promise<void>; // the next drag draws something
  mode(mode: Mode | undefined): Promise<void>; // the points of a shape, the crop of a picture
  putPicture(media: Media): unknown;
  readonly root: unknown;                  // the document
  readonly colors: ColorContext;
  putChart?(kind: ChartKind): unknown;     // of the cells that are selected
  readonly chart: ChartSelection | undefined; // that is selected, with the part of it that was clicked
  onChart(command: ChartCommand<unknown>): unknown;
}
