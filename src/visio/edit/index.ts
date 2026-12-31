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
export { recordsetsIn, updateRecordset, type Recordset, type RecordsetChange, type RecordsetColumn, type RecordsetRow } from './recordsets.ts';
export {
  addValidationIssue, addValidationRule, addValidationRuleSet, copyValidationRuleSet,
  deleteValidationIssue, deleteValidationRule, deleteValidationRuleSet, updateValidation, validationIn,
  type NewValidationIssue, type NewValidationRule, type NewValidationRuleSet,
  type SavedValidation, type ValidationChange, type ValidationIssue, type ValidationRule, type ValidationRuleSet,
} from './validation.ts';
export { checkDiagram, recheckValidation, type RuleCheck, type RuleFinding } from './validation-check.ts';
export { actionsOf, runAction, type ShapeAction } from './actions.ts';
export { addCallout, attachCallout, type NewCallout } from './callouts.ts';
export { pageColorOf, setPageColor } from './backdrop.ts';
export { repair, validate } from './check.ts';
export { copyShapes, duplicateShapes, pasteShapes, type PasteOptions } from './clip.ts';
export { addComment, answerComment, commentsOn, deleteComment, setComment, setDone, type CommentThread, type NewComment } from './comments.ts';
export {
  calloutsOf, containerProps, containersOf, disbandContainers, dropPlace, dropShapes, fitContainers, headingAt, insertContainer, insertItem, insertLanes, isContainer, itemsOf, listOf, makeContainer, membersOf, putInto, selectMembers, setContainer, structureOf, takeOut, targetOf,
  type ContainerProps, type ContainerSize, type DropPlace, type ListDirection, type NewContainer, type NewLanes, type Structure,
} from './containers.ts';
export { isShapeSelection, pathTo, pickedIn, selectShapes, viewAt, type Picked, type ShapeSelection } from './context.ts';
export { setProperties, stampProperties, type PropertyChange } from '../../core/document/properties.ts';
export { find, findNext, replace, replaceAll, type Match, type Query, type Replacement } from './find.ts';
export { fits } from './fits.ts';
export { controlsOf, moveControl, type ControlHandle } from './controls.ts';
export { endsOf, frameOf, isLine } from './frames.ts';
export { rulersOf, setRulers, type RulerChange, type Rulers } from './rulers.ts';
export { addGuide, guidesIn, moveGuide, type Guide } from './guides.ts';
export { holdOf, sitesOf, type End, type Hold, type Site } from './glue.ts';
export { lookOf, setOpacity, type LookNow } from './looks.ts';
export { clearLook, setLook, type LineEnds, type Shadow, type ShapeLook } from './look.ts';
export { deleteMasters, makeMaster, mastersInUse, renameMaster, stencilOf } from './masters.ts';
export { headerFooterOf, setHeaderFooter, type HeaderFooter, type Thirds } from './header-footer.ts';
export { mergeShapes, offsetShapes, type Merging } from './merge.ts';
export { addPage, autoSizePage, deletePages, duplicatePage, fitPage, growPage, growsByItself, movePage, renamePage, setBackground, setIsBackground, setPageLook, type NewPage, type PageLook } from './pages.ts';
export { applyLook, copyLook, type CopiedLook } from './painter.ts';
export { replaceShapes, type OtherShape } from './replace.ts';
export { settled } from './settle.ts';
export {
  connectShapes, deleteShapes, dropMasters, groupShapes, insertPicture, insertShapes, moveEnd, reorderShapes, ungroupShapes, type EndPlace, type FromStencil, type Made, type NewLine, type NewShape, type Reorder,
} from './shapes.ts';
export { insertOnLine, lineUnder, spaceShapes, swapShapes, type SpaceOptions } from './space.ts';
export { tidyShapes, type TidyDirection, type TidyHow, type TidyOptions } from './tidy.ts';
export { bendsOf, lineJumpsOf, moveBend, pageJumpsOf, resetRoutes, reverseLines, routeOf, setLineJumps, setPageJumps, setRoute, type PageJumps, type Route } from './ways.ts';
export { FIELDS, formatParagraphs, formatText, formattingOf, insertField, openText, setTextLook, TEXT, textLookOf, toggleText, type TextLook } from './text.ts';
export {
  applyTheme, makeTheme, quickStyleOf, quickStyles, setQuickStyle, setVariant, themeColors, THEMES, themeOn, themesIn, type ApplyTheme, type NewTheme, type QuickLook, type QuickStyle, type ThemeChoice,
} from './themes.ts';
