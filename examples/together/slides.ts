import { isCellSelection, isDrawingSelection, isTextSelection } from '@tensorworks-net/tenoffice/core/edit';
import { bullets, createPresentation, write, type Presentation } from '@tensorworks-net/tenoffice/slides';
import { editPresentation, isSlideSelection } from '@tensorworks-net/tenoffice/slides/edit';
import type { PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import type { Kind } from './kinds.ts';

export const slides: Kind<Presentation, PresentationSelection> = {
  type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  edit: editPresentation,
  begin: () => createPresentation({ slides: [
    { layout: 'Title Slide', title: 'Two people, one slide', content: 'And each can move what the other is writing in' },
    { title: 'What there is to try', content: bullets(['Drag a shape in one window', 'Write in it in the other', 'Undo: each takes back their own']) },
  ] }),
  write: (presentation) => write(presentation),
  isSelection: (value) => [isTextSelection, isDrawingSelection, isCellSelection, isSlideSelection].some((is) => is(value)),
};
