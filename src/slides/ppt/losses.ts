// What a presentation has that a .ppt has no place for, or only for its picture, for a person to be told before it is lost.
import type { Drawing } from '../../core/drawing/model.ts';
import type { Presentation, Slide, Transition } from '../model.ts';
import { isKnownTransition } from './transition.ts';

const drawings = (list: readonly Drawing[]): Drawing[] => list.flatMap((drawing) => [drawing, ...(drawing.type === 'group' ? drawings(drawing.children) : [])]);
const isNewer = (transition: Transition | undefined): boolean => transition !== undefined && !isKnownTransition(transition);

const LOSSES: readonly (readonly [message: string, has: (presentation: Presentation, all: readonly Drawing[]) => boolean])[] = [
  ['The sections of the presentation are left out', ({ sections = [] }) => sections.length > 0],
  ['The guides are left out', ({ guides = [], notesGuides = [], masters }) => guides.length + notesGuides.length > 0 || Object.values(masters).some((master) => master.guides?.length)],
  ['Transitions that are newer than the format become fades', ({ slides }) => slides.some(({ transition }) => isNewer(transition))],
  ['Transitions are slow, medium or fast: other durations are left out', ({ slides }) => slides.some(({ transition }) => transition?.duration !== undefined)],
  ['Drawings in ink become pictures', (_, all) => all.some(({ type }) => type === 'ink')],
  ['Answers to comments become comments', ({ slides }) => slides.some(({ comments = [] }: Slide) => comments.some(({ parent }) => parent !== undefined))],
  ['Formulas are only text to PowerPoint 2007 and older', (_, all) => all.some((drawing) => drawing.type === 'shape'
    && drawing.text?.blocks.some((block) => 'content' in block && block.content.some(({ embed }) => embed?.type === 'math')))],
];

export function lossesOf(presentation: Presentation): string[] {
  const all = presentation.slides.flatMap(({ shapes }) => drawings(shapes));
  return LOSSES.flatMap(([message, has]) => (has(presentation, all) ? [message] : []));
}
