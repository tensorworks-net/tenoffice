// Editing presentations. Commands take the presentation and what is selected in it, and give operations and what is
// selected afterwards; see "Editing" in docs/architecture.md. Those on shapes and pictures, tables and lines are in
// core/drawing/edit, and take `onSlides(presentation)` as their options; those on text that need no more than a selection
// are in core/text/edit. Run what any of them gives through `settled`: it adds what has to follow, such as text that is
// fitted anew, given `fitting(environment)` of slides/layout, and animations that go with their shapes. HTML and pictures
// for other programs are in slides/edit/clipboard.
export { editPresentation } from './editor.ts';
// For somebody alone, and much less to load: nothing that has to do with others is in it.
export { editPresentationAlone } from './alone.ts';
export {
  addAnimation, animationsOf, moveAnimations, paintAnimations, removeAnimations, setAnimations, setPieces, type Animation, type AnimationChange, type AnimationSelection, type NewAnimation,
} from './animations.ts';
export { cellsOnly, pasteCells } from './cells.ts';
export { repair, validate } from './check.ts';
export { copyDrawings, copySlides, presentationOf, type Clip } from './clip.ts';
export { insertSlides } from './compose.ts';
export { addComment, commentText, removeComment, replyToComment, resolveComment, threadOf, type CommentEdit, type NewComment } from './comments.ts';
export { setProperties, stampProperties, type PropertyChange } from '../../core/document/properties.ts';
export { PIECES, type Pieces, type PiecesBy } from './pieces.ts';
export { lengthOf, type Trigger } from './timing.ts';
export { isSlideSelection, onSlides, ownerOf, selectSlides, sheetAt, slidesIn, TEXT, textOfAll, textsOf, textsOfCells, textsOfDrawings, type SlideSelection, type SlideText } from './context.ts';
export {
  addLayout, backgroundFrom, duplicateLayout, duplicateMaster, insertPlaceholder, mastersOf, moveLayout, removeLayout, removeMaster, renameLayout, renameMaster, setBackground, setBackgroundStyle, setHeaderFooterDefaults, setPlaceholders,
  setTheme, usesOf, type ThemeChange,
} from './design.ts';
export { deleteDrawings, duplicateDrawings, insertDrawing, insertMedia, insertPictureOn, released } from './drawings.ts';
export { CLASSES, type Effect, type EffectClass, type EffectOptions, type Way } from './effect.ts';
export { explicit } from './explicit.ts';
export { fits } from './fits.ts';
export { footersOf, setFooters, setNotesFooters, type FooterChange } from './footers.ts';
export { notesOf } from '../resolve/index.ts';
export { CAPITALS, EMPHASIS, INPUT_RULES, inputRule, replacing, type InputRule } from './input-rules.ts';
export { notesPath, openNotes, removeNotes, setNotes } from './notes.ts';
export { insertOutline, joinSlide, outlineOf, outlineText, setOutline, slidesFromOutline, splitSlide, type OutlineSlide } from './outline.ts';
export { areWords, copyText, dropText, pasteIntoText, pastePicture, pasteText } from './paste-in.ts';
export { applyDesign, pasteDrawings, pasteSlides, type PasteOptions } from './paste.ts';
export { shapesFor } from './placeholders.ts';
export { addSection, moveSection, removeAllSections, removeSection, renameSection, sectionOf } from './sections.ts';
export { fitEverything, settled } from './settle.ts';
export { removeShow, setShow } from './shows.ts';
export { setSlideSize, type Refit } from './size.ts';
export { addSlide, deleteSlides, duplicateSlides, hideSlides, moveSlides, nextLayout, renameSlide, resetSlides, setSlideLayout, showMasterShapes } from './slides.ts';
export {
  clearFormatting, find, findNext, formatParagraphs, formatText, formattingOf, indentParagraphs, isOn, linkAt, onTexts, openText, replace, replaceAll, resizeText, setLink, toggleBullets, toggleText, type Where,
} from './text.ts';
export { setTransition, transitionForAll } from './transitions.ts';
