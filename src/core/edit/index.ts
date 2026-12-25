export { Editor, type EditEvent, type EditOptions, type EditorOptions, type SharedDocument } from './editor.ts';
export { Replica, newClient, type Anchor, type PlaceIn } from './replica.ts';
export type { Change, ChangeOp, Version } from './change.ts';
export type { Place, Refused } from './check.ts';
export { carryOver } from './carry-over.ts';
export { applyAll, chain, get, mapPath, mapPosition, samePath, type Edit, type Op, type Path, type TextPosition } from '../document/op.ts';
