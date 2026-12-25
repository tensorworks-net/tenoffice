export { Editor, type EditEvent, type EditOptions, type EditorOptions, type SharedDocument } from './editor.ts';
export { Replica, newClient, type Anchor, type PlaceIn } from './replica.ts';
export type { Change, ChangeOp, Version } from './change.ts';
export { decodeChanges, encodeChanges } from './binary.ts';
