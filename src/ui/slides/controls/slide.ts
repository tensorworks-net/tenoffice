// Slides as a whole: new ones, their layout, how they give way to each other, the show, and what is seen around the slide.
import { removeAllSections, removeSection, sectionOf } from '../../../slides/edit/sections.ts';
import { addSlide, deleteSlides, duplicateSlides, hideSlides, resetSlides, setSlideLayout } from '../../../slides/edit/slides.ts';
import { slidesIn } from '../../../slides/edit/context.ts';
import type { Control, Look } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import { comment, commentAdd } from '../../kit/icons/insert.ts';
import * as icons from '../../kit/icons/slide.ts';
import type { SlidesUi } from '../ui.ts';

const may = ({ isReadOnly }: SlidesUi): Look => (isReadOnly ? { off: true } : {});
const slide = (ui: SlidesUi): Look => (ui.slide && !ui.isReadOnly ? {} : { off: true });
const areHidden = (ui: SlidesUi): boolean => { const all = slidesIn(ui.document, ui.chosen); return all.length > 0 && all.every(({ slide: { hidden } }) => hidden); };

// The caret goes where the title is to be, for that is what comes first.
export function newSlide(ui: SlidesUi, layout?: string): void {
  const inList = 'slides' in ui.selection;
  ui.standing = undefined;
  ui.overview.run((document) => addSlide(document, ui.chosen, layout === undefined ? {} : { layout }));
  if (!inList) ui.select({ drawings: [] });
  else ui.focus();
}

export const SLIDES_SLIDE: readonly Control<SlidesUi>[] = [
  { id: 'new-slide', label: 'New slide', icon: icons.slideAdd, group: 'Slide', keys: 'Mod+M', more: 'new-slide-layouts', words: 'add insert page', look: may, run: (ui) => { newSlide(ui); } },
  { id: 'new-slide-layouts', label: 'New slide with layout', icon: icons.slideAdd, kind: 'panel', group: 'Slide', width: 356, look: may, panel: async (ui, close) => (await import('./layouts.ts')).layoutPanel(ui, (layout) => { close(); newSlide(ui, layout); }) },
  { id: 'slide-layout', label: 'Layout', icon: icons.layout, kind: 'panel', group: 'Slide', width: 356, words: 'arrangement placeholders', look: slide, panel: async (ui, close) => (await import('./layouts.ts')).layoutPanel(ui, (layout) => { close(); ui.slides((document, selection) => setSlideLayout(document, selection, layout)); }, ui.slide?.layout) },
  { id: 'duplicate-slide', label: 'Duplicate slide', icon: icons.duplicate, group: 'Slide', words: 'copy', look: slide, run: (ui) => ui.slides(duplicateSlides) },
  { id: 'delete-slide', label: 'Delete slide', icon: base.trash, group: 'Slide', words: 'remove', look: slide, run: (ui) => ui.slides(deleteSlides) },
  { id: 'hide-slide', label: 'Hide in the show', icon: icons.hide, group: 'Slide', words: 'skip', look: (ui) => ({ ...slide(ui), on: areHidden(ui) }), run: (ui) => { const isHidden = areHidden(ui); ui.slides((document, selection) => hideSlides(document, selection, !isHidden)); } },
  { id: 'reset-slide', label: 'Reset to the layout', icon: base.reset, group: 'Slide', words: 'placeholders position size', look: slide, run: (ui) => ui.slides(resetSlides) },
  {
    id: 'sections', label: 'Sections', icon: icons.section, kind: 'menu', group: 'Slide', words: 'group chapters', look: slide,
    entries(ui) {
      const { sections = [] } = ui.document, at = ui.slide ? sectionOf(ui.document, ui.slide.id) : -1;
      return [
        { label: 'New section here', icon: icons.section, run: async (ui) => { await (await import('../dialogs/slide.ts')).nameSection(ui, undefined); } },
        ...(at >= 0 ? [{ label: 'Rename section', icon: base.edit, run: async (ui: SlidesUi) => { await (await import('../dialogs/slide.ts')).nameSection(ui, at); } }, { label: 'Remove section', icon: base.close, run: (ui: SlidesUi) => ui.slides((document, selection) => removeSection(document, selection, at)) }] : []),
        ...(sections.length ? [{ label: 'Remove all sections', icon: base.trash, run: (ui: SlidesUi) => ui.change((document) => removeAllSections(document, undefined)) }] : []),
      ];
    },
  },
  { id: 'footers', label: 'Footer and slide number', icon: icons.footer, group: 'Slide', words: 'header date time page number', look: slide, run: async (ui) => { await (await import('../dialogs/slide.ts')).footerDialog(ui); } },

  { id: 'theme-colors', label: 'Theme colors', icon: icons.theme, kind: 'panel', group: 'Design', width: 330, words: 'palette scheme design', look: may, panel: async (ui, close) => (await import('./design.ts')).colorSchemes(ui, close) },
  { id: 'theme-fonts', label: 'Theme fonts', icon: base.customize, kind: 'panel', group: 'Design', width: 330, words: 'typeface scheme design', look: may, panel: async (ui, close) => (await import('./design.ts')).fontSchemes(ui, close) },
  { id: 'background', label: 'Background', icon: icons.background, kind: 'panel', group: 'Design', width: 268, words: 'fill color picture gradient', look: may, panel: async (ui, close) => (await import('./design.ts')).backgroundPanel(ui, close) },
  { id: 'slide-size', label: 'Slide size', icon: icons.size, kind: 'menu', group: 'Design', words: 'wide standard 16:9 4:3 portrait', look: may, entries: async (ui) => (await import('./design.ts')).sizeEntries(ui) },
  { id: 'master', label: 'Edit slide master', icon: icons.master, group: 'Design', words: 'layouts template placeholders', look: (ui) => ({ ...may(ui), on: ui.standing !== undefined }), run: async (ui) => { (await import('../masters.ts')).toggleMasters(ui); } },

  { id: 'transition', label: 'Transition', icon: icons.transition, kind: 'panel', group: 'Motion', width: 356, words: 'fade push wipe morph between slides', look: slide, panel: async (ui) => (await import('./transitions.ts')).transitionPanel(ui) },
  { id: 'animations', label: 'Animations', icon: icons.animate, group: 'Motion', words: 'effects entrance exit appear fly motion', look: (ui) => ({ ...slide(ui), on: ui.shell.hasSide('animations') }), run: async (ui) => { (await import('../sides/animations.ts')).showAnimations(ui); } },
  { id: 'animate', label: 'Add animation', icon: icons.entrance, kind: 'menu', group: 'Motion', words: 'effects entrance exit appear fly', look: (ui) => (ui.drawn.length && ui.slide && !ui.isReadOnly ? {} : { off: true }), entries: async () => (await import('../sides/effects.ts')).effectMenu() },

  { id: 'present', label: 'Present', icon: icons.present, group: 'Show', keys: 'Shift+F5', words: 'slide show full screen play', look: ({ document }) => (document.slides.length ? {} : { off: true }), run: (ui) => ui.present() },
  { id: 'present-start', label: 'Present from the start', icon: icons.presentHere, group: 'Show', keys: 'F5', words: 'slide show full screen play beginning', look: ({ document }) => (document.slides.length ? {} : { off: true }), run: (ui) => ui.present(true) },
  { id: 'show-settings', label: 'Settings of the show', icon: base.settings, group: 'Show', words: 'loop kiosk timings', look: may, run: async (ui) => { await (await import('../dialogs/slide.ts')).showDialog(ui); } },

  { id: 'comment', label: 'Comment', icon: commentAdd, group: 'Review', keys: 'Mod+Alt+M', words: 'note remark annotate', look: slide, run: async (ui) => { (await import('../sides/comments.ts')).newComment(ui); } },
  { id: 'comments', label: 'Comments', icon: comment, group: 'Review', words: 'notes remarks', look: (ui) => ({ on: ui.shell.hasSide('comments') }), run: async (ui) => { (await import('../sides/comments.ts')).showComments(ui); } },
  { id: 'find', label: 'Find and replace', icon: base.search, group: 'Edit', keys: 'Mod+F', words: 'search look for', run: async (ui) => { (await import('../find.ts')).openFind(ui); } },
  { id: 'replace', label: 'Replace', icon: base.replace, group: 'Edit', keys: 'Mod+H', words: 'find search', look: may, run: async (ui) => { (await import('../find.ts')).openFind(ui, true); } },

  { id: 'notes', label: 'Notes', icon: icons.notes, group: 'View', words: 'speaker', look: ({ notes }) => ({ on: notes?.isShown ?? false }), run: ({ notes }) => { notes?.toggle(); } },
  { id: 'slide-list', label: 'List of slides', icon: icons.overview, group: 'View', words: 'thumbnails panel overview', look: ({ view }) => ({ on: !view.list.element.hidden }), run: ({ view }) => { view.list.element.hidden = !view.list.element.hidden; } },
  { id: 'slide-count', label: 'Slides', text: true, group: 'View', words: 'number page', look: ({ document: { slides }, index, standing, standingName }) => ({ value: standing ? standingName : `${slides.length ? index + 1 : 0} of ${slides.length}` }), run: (ui) => { ui.shell.act('slide-list'); } },
];

