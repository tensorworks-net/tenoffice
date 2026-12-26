// What a replica needs to know about values with a language of edits of their own, such as the grid of a sheet.
import type { EditOp, Op, Path } from '../document/op.ts';
import type { CarryOp, ChangeOp, ObjectId } from './change.ts';
import type { Elements } from './elements.ts';
import type { Applied } from './history.ts';
import type { Id } from './sequence.ts';
import type { CellsOp, Entry, Holder, Order } from './state.ts';

export interface Location {
  readonly holder: Holder;
  readonly path: Path;
}

// Values with edits of their own (`EditOp`) are up to the application, which gives this to a replica: see
// sheets/edit/cells.ts. Rows and columns are sequences like any other, found under the id of their grid.
export interface Grids {
  axis(grid: ObjectId, key: string): Elements | undefined;             // undefined if it is no grid, or has no such axis
  translate(grid: ObjectId, op: EditOp): Iterable<ChangeOp>;
  write(by: Applied, id: Id, op: CellsOp | CarryOp): void;
  settle(op: CellsOp | CarryOp): void;                                           // after something was undone or redone
  misfit(op: CellsOp | CarryOp): string | undefined;                             // why someone else's cannot be
  written(by: Applied, op: CellsOp | CarryOp): Iterable<readonly [row: Id, column: Id]>; // where somebody has put something that is there now
  update(): void;                                                      // the document, once rows and columns are up to date
  cells(): Iterable<CellState>;                                        // that changes have gone to
  placeOf(grid: ObjectId, row: Id, column: Id): CellPlace | undefined; // of a content. Undefined if it is not in the grid now
  pack(item: unknown): unknown;                                        // something for a list, as plain data to be sent
  unpack(item: unknown): unknown;
}
export interface CellPlace {
  readonly row: number;
  readonly column: number;
}
export interface CellState {
  readonly grid: ObjectId;
  readonly row: Id;
  readonly column: Id;
  readonly parts: ReadonlyMap<string, readonly Entry[]>;               // as of a register, for each value a cell is made of
}
export interface Host {
  order(object: ObjectId): Order;
  orderIfAny(object: ObjectId): Order | undefined;
  locate(object: ObjectId): Location;
  apply(location: Location, op: Op): void;
}
