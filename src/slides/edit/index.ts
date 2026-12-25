// Editing presentations. Commands take the presentation and what is selected in it, and give operations and what is
// selected afterwards; see "Editing" in docs/architecture.md. Those on shapes and pictures, tables and lines are in
// core/drawing/edit, and take `onSlides(presentation)` as their options; those on text that need no more than a selection
// are in core/text/edit. Run what any of them gives through `settled`: it adds what has to follow, such as text that is
// fitted anew and animations that go with their shapes.
export {
  addAnimation, animationsOf, lengthOf, moveAnimations, paintAnimations, removeAnimations, setAnimations, type Animation, type AnimationChange, type AnimationSelection, type NewAnimation, type Trigger,
} from './animations.ts';
export { repair, validate } from './check.ts';
export { copyDrawings, copySlides, presentationOf, type Clip } from './clip.ts';
export { addComment, commentText, removeComment, replyToComment, resolveComment, threadOf, type CommentSelection, type NewComment } from './comments.ts';
export { onSlides, ownerOf, selectSlides, sheetAt, slidesIn, TEXT, textOfAll, textsOf, textsOfCells, textsOfDrawings, type SlideSelection, type SlideText } from './context.ts';
export {
  addLayout, backgroundFrom, duplicateLayout, duplicateMaster, insertPlaceholder, mastersOf, moveLayout, removeLayout, removeMaster, renameLayout, renameMaster, setBackground, setHeaderFooterDefaults, setPlaceholders,
  setTheme, usesOf, type ThemeChange,
} from './design.ts';
export { duplicateDrawings, insertDrawing, insertMedia, insertPictureOn, released, removeDrawings } from './drawings.ts';
export { CLASSES, EFFECTS, type Effect, type EffectClass, type EffectOptions } from './effects.ts';
export { explicit } from './explicit.ts';
export { footersOf, setFooters, setNotesFooters, type FooterChange } from './footers.ts';
export { piecesOfHtml, textOfHtml, type HtmlOptions, type HtmlPiece } from './html-in.ts';
export { clipHtml, clipPages, clipSvg, pagePng } from './html-out.ts';
export { notesOf, notesPath, openNotes, removeNotes, setNotes } from './notes.ts';
export { insertOutline, joinSlide, outlineOf, outlineText, setOutline, slidesFromOutline, splitSlide, type OutlineSlide } from './outline.ts';
export { copyText, pasteHtml, pasteIntoText, pastePicture, pasteText } from './paste-in.ts';
export { applyDesign, pasteDrawings, pasteSlides, type PasteOptions } from './paste.ts';
export { shapesFor } from './placeholders.ts';
export { addSection, moveSection, removeAllSections, removeSection, renameSection, sectionOf } from './sections.ts';
export { fitEverything, settled } from './settle.ts';
export { removeShow, setShow } from './shows.ts';
export { setSlideSize, type Refit } from './size.ts';
export { addSlide, duplicateSlides, hideSlides, moveSlides, nextLayout, removeSlides, renameSlide, resetSlides, setSlideLayout, showMasterShapes } from './slides.ts';
export { clearFormatting, find, findNext, formatParagraphs, formatText, formattingOf, indent, onTexts, openText, replaceAll, stepSize, toggleBullets, toggleText, type Where } from './text.ts';
export { setTransition, transitionForAll } from './transitions.ts';
export type { SlideEnvironment } from '../layout/index.ts';
