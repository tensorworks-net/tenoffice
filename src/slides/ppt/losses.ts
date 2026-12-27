// What a presentation has that a .ppt has no place for, or only for its picture, for a person to be told before it is lost.
import type { Drawing } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { Presentation, Slide, Transition } from '../model.ts';
import { FIRST_NUMBER_WARNING, firstNumber } from '../limits.ts';
import { advanceTime, allowedWheel, isKnownTransition } from './transition.ts';

const drawings = (list: readonly Drawing[]): Drawing[] => list.flatMap((drawing) => [drawing, ...(drawing.type === 'group' ? drawings(drawing.children) : [])]);
const isNewer = (transition: Transition | undefined): boolean => transition !== undefined && !isKnownTransition(transition);

const LOSSES: readonly (readonly [message: string, has: (presentation: Presentation, all: readonly Drawing[]) => boolean])[] = [
  ['The sections of the presentation are left out', ({ sections = [] }) => sections.length > 0],
  [FIRST_NUMBER_WARNING, ({ firstSlideNumber = 1 }) => firstNumber(firstSlideNumber) !== firstSlideNumber],
  ['The kiosk restart delay becomes five minutes', ({ show }) => show?.type === 'kiosk' && show.restartAfter !== undefined && show.restartAfter !== 0 && show.restartAfter !== 300],
  ['Slide ranges are limited to 1 through 32767', ({ show }) => !!show?.slides && 'from' in show.slides && [show.slides.from, show.slides.to].some((i) => i < 1 || i > 32767)],
  ['The guides of masters and layouts are left out', ({ masters, layouts }) => [...Object.values(masters), ...Object.values(layouts)].some(({ guides }) => guides?.length)],
  ['Transitions that are newer than the format become fades', ({ slides }) => slides.some(({ transition }) => isNewer(transition))],
  ['Wheel transitions with unsupported numbers of spokes get four', ({ slides }) => slides.some(({ transition }) => transition && !allowedWheel(transition))],
  ['Slide advance times are limited to 0 through 2147483647 milliseconds', ({ slides }) => slides.some(({ transition }) =>
    transition?.after !== undefined && advanceTime(transition.after) !== Math.round(transition.after * 1000))],
  ['Slides that do not show the animations of their master will show them', ({ slides, masters, layouts }) =>
    slides.some(({ showMasterAnimations, layout }) => showMasterAnimations === false && entryOf(masters, entryOf(layouts, layout)?.master ?? '')?.timing !== undefined)],
  ['Transitions are slow, medium or fast: other durations are left out', ({ slides }) => slides.some(({ transition }) => transition?.duration !== undefined)],
  ['Drawings in ink become pictures', (_, all) => all.some(({ type }) => type === 'ink')],
  ['Comments do not say any more which shape they are about', ({ slides }) => slides.some(({ comments = [] }) => comments.some(({ shape }) => shape !== undefined))],
  ['Comments do not say any more that they are resolved', ({ slides }) => slides.some(({ comments = [] }) => comments.some(({ resolved }) => resolved))],
  ['Titles of groups and embedded objects are left out, and that they are only decoration', (_, all) => all.some(({ type, title, decorative }) => (type === 'group' || type === 'object') && (title !== undefined || decorative))],
  ['Answers to comments become comments', ({ slides }) => slides.some(({ comments = [] }: Slide) => comments.some(({ parent }) => parent !== undefined))],
  ['Formulas are only text to PowerPoint 2007 and older', (_, all) => all.some((drawing) => drawing.type === 'shape'
    && drawing.text?.blocks.some((block) => 'content' in block && block.content.some(({ embed }) => embed?.type === 'math')))],
];

export function lossesOf(presentation: Presentation): string[] {
  const all = presentation.slides.flatMap(({ shapes }) => drawings(shapes));
  return LOSSES.flatMap(([message, has]) => (has(presentation, all) ? [message] : []));
}
