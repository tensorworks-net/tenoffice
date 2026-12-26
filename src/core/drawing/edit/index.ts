// Editing drawings, wherever they are: on slides, on sheets, in texts. Commands take a document and what is selected in it,
// and give operations and what is selected afterwards; see "Editing" in docs/architecture.md. Merging shapes is in edit/merge, and what is
// computed into pictures in edit/effects.ts, to be loaded when they are wanted.
export { adjust, adjusted, handlesOf } from './adjust.ts';
export { align, distribute, type AlignOptions, type AlignTo } from './align.ts';
export {
  around, canTurn, flip, flipFrames, HANDLES, move, nudge, place, refit, resize, resizeFrame, resizeFrames, rotate, rotateFrames, settle,
  type Handle, type Placement, type ResizeOptions,
} from './arrange.ts';
export { endsOf, isConnector, nearestSite, route, sitesOf, type ConnectorEnd, type SitePlace } from './connect.ts';
export { Draft } from './draft.ts';
export { drawingsIn, enterGroup, glueNext, leaveGroup, nextDrawing, nextPoint, stepEnd, stepHandle, stepPoint, stretch, type Arrow, type StepOptions } from './keys.ts';
export { pressDrawings, turnDrawings, type PressOptions } from './press.ts';
export { copies, everyDrawing, mapDrawings, newGuid, newNumber } from './ids.ts';
export {
  chart, insert, insertConnector, insertPicture, line, nameOf, picture, setConnectorEnd, shape, table, textBox, type EndPlace, type NewDrawing,
} from './insert.ts';
export { canGroup, duplicate, group, letGo, remove, reorder, ungroup, type Reorder } from './lists.ts';
export {
  applyFormat, formatOf, setBody, setGeometry, setLook, setProperties, type DrawingProperties, type Format, type LookChange, type LookOptions,
} from './look.ts';
export { addMedia, pictureFrom, sizeOf } from './media.ts';
export {
  crop, cropToAspect, cropToFit, fitPicture, panPicture, recolorPicture, replacePicture, resetPicture, setPicture, setTransparentColor, wholePicture,
} from './picture.ts';
export { drawingAt, everyPlaced, isLocked, listAround, placedIn, selectedIn, slotOf, type DrawingOptions, type DrawingSelection, type Place, type Placed } from './places.ts';
export {
  addPoint, contoursOf, drawn, editPoints, moveControl, movePoint, pathOf, removePoint, setClosed, setSegment, type Contour, type Node, type NodePlace, type PointChange,
} from './points.ts';
export { scaleCharacter, scaleFrame, scaleListStyle, scaleLooks, scaleParagraph, scaleText } from './scale.ts';
export { snap, type Snap, type SnapGap, type SnapLine, type SnapOptions } from './snap.ts';
export {
  blockOf, cellAround, cellPath, deleteColumns, deleteRows, distributeColumns, distributeRows, faultsOf, insertColumns, insertRows, isWhole, mergeCells, mergedIn, moveColumns, moveRows, repairTable,
  resizeColumn, resizeRow, selectCells, setCellBody, setCellBorders, setCellFill, setColumnWidth, setRowHeight, setTableStyle, splitCell, unmergeCells,
  type BorderChoice, type CellBlock, type CellSelection,
} from './table.ts';
export { boundsOf, fromPage, groupsAround, toPage, wholeUnits, type Point } from './transform.ts';
