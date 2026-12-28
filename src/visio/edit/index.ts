// Editing drawings. Commands take the drawing and what is selected in it, and give operations and what is selected
// afterwards; see "Editing" in docs/architecture.md. Run what any of them gives through `settled`: it works out all cells
// that go by what has changed, and leads lines to where their shapes are now. Given `measuring(environment)` of visio/layout
// it also fits the labels of lines to their text. Those on text that need no more than a selection are in core/text/edit.
export { editDrawing } from './editor.ts';
// For somebody alone, and much less to load: nothing that has to do with others is in it.
export { editDrawingAlone } from './alone.ts';
export { alignShapes, distributeShapes, flipShapes, moveShapes, placeShapes, resizeShapes, rotateShapes, type AlignTo, type Handle, type ResizeOptions, type ShapePlacement } from './arrange.ts';
export {
  addLayer, cellNamed, cellsOf, dataOf, formulaProblem, layersIn, linksOf, locksOf, lockShapes, removeDatum, removeLayer, setCell, setDatum, setLayer, setShapeLayers, setShapeLink,
  type CellChange, type CellShown, type DatumChange, type Layer, type LayerChange, type Lock, type ShapeDatum, type ShapeLink,
} from './cells.ts';
export { repair, validate } from './check.ts';
export { copyShapes, duplicateShapes, pasteShapes, type PasteOptions } from './clip.ts';
export { isShapeSelection, pathTo, pickedIn, selectShapes, viewAt, type Picked, type ShapeSelection } from './context.ts';
export { setProperties, stampProperties, type PropertyChange } from '../../core/document/properties.ts';
export { fits } from './fits.ts';
export { endsOf, frameOf, isLine } from './frames.ts';
export { holdOf, sitesOf, type End, type Hold, type Site } from './glue.ts';
export { clearLook, setLook, type LineEnds, type Shadow, type ShapeLook } from './look.ts';
export { addPage, deletePages, duplicatePage, fitPage, movePage, renamePage, setBackground, setIsBackground, setPageLook, type NewPage, type PageLook } from './pages.ts';
export { settled } from './settle.ts';
export {
  connectShapes, deleteShapes, dropMasters, groupShapes, insertPicture, insertShapes, moveEnd, reorderShapes, ungroupShapes, type EndPlace, type FromStencil, type Made, type NewLine, type NewShape, type Reorder,
} from './shapes.ts';
export { FIELDS, formatParagraphs, formatText, formattingOf, insertField, openText, setTextLook, TEXT, textLookOf, toggleText, type TextLook } from './text.ts';
