// Editing presentations. Commands take the presentation and what is selected in it, and give operations and what is
// selected afterwards; see "Editing" in docs/architecture.md. Those on shapes and pictures, tables and lines are in
// core/drawing/edit, and take `onSlides(presentation)` as their options; those on text that need no more than a selection
// are in core/text/edit. Run what any of them gives through `settled`: it adds what has to follow, such as text that is
// fitted anew, given `fitting(environment)` of slides/layout, and animations that go with their shapes. HTML and pictures
// for other programs are in slides/edit/clipboard.
import { applyAll } from '../../core/document/op.ts';
import { editAlone, type AloneOptions } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { Presentation } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';

// An editor that several people can share. What a file has got wrong is put right first, the same way for everyone. Changes
// that nobody could lay out or write are refused.
export const editPresentation = <S = unknown>(presentation: Presentation, options?: EditorOptions<Presentation>): Editor<Presentation, S> =>
  new Editor<Presentation, S>(applyAll(presentation, repair(presentation)), { ...options, fits: (place, value) => fits(place, value) && (options?.fits?.(place, value) ?? true) });

// For somebody alone, and much less to load: nothing that has to do with others is in it.
export const editPresentationAlone = <S = unknown>(presentation: Presentation, options?: AloneOptions): Editing<Presentation, S> =>
  editAlone<Presentation, S>(applyAll(presentation, repair(presentation)), options);

export {
  addAnimation, animationsOf, moveAnimations, paintAnimations, removeAnimations, setAnimations, setPieces, type Animation, type AnimationChange, type AnimationSelection, type NewAnimation,
} from './animations.ts';
export { cellsOnly, pasteCells } from './cells.ts';
export { repair, validate } from './check.ts';
export { copyDrawings, copySlides, presentationOf, type Clip } from './clip.ts';
export { insertSlides } from './compose.ts';
export { addComment, commentText, removeComment, replyToComment, resolveComment, threadOf, type CommentSelection, type NewComment } from './comments.ts';
export { PIECES, type Pieces, type PiecesBy } from './pieces.ts';
export { lengthOf, type Trigger } from './timing.ts';
export { isSlideSelection, onSlides, ownerOf, selectSlides, sheetAt, slidesIn, TEXT, textOfAll, textsOf, textsOfCells, textsOfDrawings, type SlideSelection, type SlideText } from './context.ts';
export {
  addLayout, backgroundFrom, duplicateLayout, duplicateMaster, insertPlaceholder, mastersOf, moveLayout, removeLayout, removeMaster, renameLayout, renameMaster, setBackground, setHeaderFooterDefaults, setPlaceholders,
  setTheme, usesOf, type ThemeChange,
} from './design.ts';
export { duplicateDrawings, insertDrawing, insertMedia, insertPictureOn, released, removeDrawings } from './drawings.ts';
export { CLASSES, type Effect, type EffectClass, type EffectOptions, type Way } from './effect.ts';
export { explicit } from './explicit.ts';
export { fits } from './fits.ts';
export { footersOf, setFooters, setNotesFooters, type FooterChange } from './footers.ts';
export { notesOf } from '../resolve/index.ts';
export { CAPITALS, INPUT_RULES, inputRule, replacing, type InputRule } from './input-rules.ts';
export { notesPath, openNotes, removeNotes, setNotes } from './notes.ts';
export { insertOutline, joinSlide, outlineOf, outlineText, setOutline, slidesFromOutline, splitSlide, type OutlineSlide } from './outline.ts';
export { copyText, dropText, pasteIntoText, pastePicture, pasteText } from './paste-in.ts';
export { applyDesign, pasteDrawings, pasteSlides, type PasteOptions } from './paste.ts';
export { shapesFor } from './placeholders.ts';
export { addSection, moveSection, removeAllSections, removeSection, renameSection, sectionOf } from './sections.ts';
export { fitEverything, settled } from './settle.ts';
export { removeShow, setShow } from './shows.ts';
export { setSlideSize, type Refit } from './size.ts';
export { addSlide, duplicateSlides, hideSlides, moveSlides, nextLayout, removeSlides, renameSlide, resetSlides, setSlideLayout, showMasterShapes } from './slides.ts';
export { clearFormatting, find, findNext, formatParagraphs, formatText, formattingOf, indent, onTexts, openText, replaceAll, stepSize, toggleBullets, toggleText, type Where } from './text.ts';
export { setTransition, transitionForAll } from './transitions.ts';
