// What a replica needs to know about values with a language of edits of their own, such as the grid of a sheet.
import type { EditOp, Op, Path } from '../document/op.ts';
import type { ChangeOp, ObjectId } from './change.ts';
import type { Elements } from './elements.ts';
import type { Applied } from './history.ts';
import type { Id } from './sequence.ts';
import type { CellsOp, Holder, Order } from './state.ts';

export interface Location {
  readonly holder: Holder;
  readonly path: Path;
}

// Values with edits of their own (`EditOp`) are up to the application, which gives this to a replica: see
// sheets/edit/cells.ts. Rows and columns are sequences like any other, found under the id of their grid.
export interface Grids {
  axis(grid: ObjectId, key: string): Elements | undefined;             // undefined if it is no grid, or has no such axis
  translate(grid: ObjectId, op: EditOp): Iterable<ChangeOp>;
  write(by: Applied, id: Id, op: CellsOp): void;
  settle(op: CellsOp): void;                                           // after something was undone or redone
  misfit(op: CellsOp): string | undefined;                             // why someone else's cannot be
  update(): void;                                                      // the document, once rows and columns are up to date
  pack(item: unknown): unknown;                                        // something for a list, as plain data to be sent
  unpack(item: unknown): unknown;
}
export interface Host {
  order(object: ObjectId): Order;
  orderIfAny(object: ObjectId): Order | undefined;
  locate(object: ObjectId): Location;
  apply(location: Location, op: Op): void;
}
