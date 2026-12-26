export { Editor, type Copy, type EditEvent, type EditOptions, type EditorOptions, type Session, type SharedDocument } from './editor.ts';
export { Replica, newClient, type Anchor, type PlaceIn } from './replica.ts';
export type { Change, ChangeOp, ChangeRange, Version } from './change.ts';
export type { Place, Refused } from './check.ts';
export { carryOver } from './carry-over.ts';
export { compare, markUp, rangesBetween, remember, type Difference, type Moment } from './versions.ts';
export { Presence, isSign, type Other, type Person, type PresenceOptions, type Sign } from './presence.ts';
export { isCellSelection, isDrawingSelection, isTextSelection } from './shapes/selection.ts';
export { applyAll, chain, get, mapPath, mapPosition, samePath, type Edit, type Op, type Path, type TextPosition } from '../document/op.ts';
