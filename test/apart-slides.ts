// A deck that people work on for days (apart.ts): slides are added, moved and deleted, points are written on them, shapes put there, dragged
// about, colored, taken away. What is on a slide says on which.
import * as drawing from '../src/core/drawing/edit/index.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import type { Edit } from '../src/core/document/op.ts';
import { blockStarts, plainText, type RichText } from '../src/core/text/text.ts';
import * as word from '../src/core/text/edit/index.ts';
import * as slides from '../src/slides/edit/index.ts';
import { bullets, createPresentation, type Presentation } from '../src/slides/index.ts';
import { readWords, twice, wordsOf, type Person, type Trade } from './apart.ts';

const SLIDES = 60, POINTS = 4, COLORS = ['accent1', 'accent2', 'accent3', 'accent4'] as const;
const original = (): Presentation => createPresentation({ slides: Array.from({ length: SLIDES }, (_, i) =>
  ({ title: `s${i}`, content: bullets(Array.from({ length: POINTS }, (_, j) => wordsOf(`s${i}p${j}x0`, 6).join(' '))) })) });

type Author = Person<Presentation>;
const textIn = (one: Drawing | undefined): RichText | undefined => (one?.type === 'shape' ? one.text : undefined);
const isTitle = (one: Drawing): boolean => one.type === 'shape' && /title/i.test(one.placeholder?.type ?? '');
const isBody = (one: Drawing): boolean => one.type === 'shape' && one.placeholder !== undefined && !isTitle(one);
const said = (one: Drawing | undefined): string => plainText(textIn(one) ?? { blocks: [] });
const titleOf = ({ shapes }: Presentation['slides'][number]): string => said(shapes.find(isTitle));

// Somewhere on a slide, by where it is in the list of its shapes.
const slide = (who: Author): number => who.roll(who.document.slides.length);
const shapeOf = (who: Author, index: number, isMeant: (one: Drawing) => boolean): (string | number)[] | undefined => {
  const at = who.pick(who.document.slides[index]!.shapes.flatMap((one, i) => (isMeant(one) ? i : [])));
  return at === undefined ? undefined : ['slides', index, 'shapes', at];
};
const put = <S>(who: Author, edit: Edit<S>): S => {
  const { ops, selection } = slides.settled(who.document, edit);
  who.do({ ops });
  return selection;
};
const type = (who: Author, path: readonly (string | number)[], offset: number, text: string): void => {
  let at = offset;
  for (const part of text.split(/(?<=\s)/)) {
    put(who, word.typeText(who.document, word.select(path, at), part));
    at += part.length;
  }
};
const onOne = (act: (who: Author, selection: drawing.DrawingSelection, options: drawing.LookOptions) => Edit<unknown>) => (who: Author): void => {
  const path = shapeOf(who, slide(who), (one) => !isTitle(one) && !isBody(one));
  if (path) put(who, act(who, { drawings: [{ path }] }, slides.onSlides(who.document)));
};

export const presenting: Trade<Presentation> = {
  original, edit: (document, options) => slides.editPresentation(document, options),
  habits: {
    'a point': [25, (who) => {
      const index = slide(who), path = shapeOf(who, index, isBody);
      if (!path) return;
      const text = textIn(drawing.drawingAt(who.document, path))!, at = blockStarts(text)[1 + who.roll(text.blocks.length)]! - 1;
      put(who, word.splitParagraph(who.document, word.select([...path, 'text'], at)));
      type(who, [...path, 'text'], at + 1, wordsOf(`${titleOf(who.document.slides[index]!)}p${who.thing()}`, 3 + who.roll(5)).join(' '));
    }],
    'a shape': [15, (who) => {
      const index = slide(who), name = `${titleOf(who.document.slides[index]!)}/${who.thing()}`;
      put(who, slides.insertDrawing(who.document, ['slides', index, 'shapes'], drawing.shape('rect', { x: who.roll(600), y: who.roll(300), width: 90, height: 40 }, { text: name })));
    }],
    'a shape elsewhere': [15, onOne((who, selection, options) => drawing.move(who.document, selection, [who.roll(80) - 40, who.roll(80) - 40], options))],
    'another color': [10, onOne((who, selection, options) => drawing.setLook(who.document, selection, { fill: { type: 'solid', color: { theme: who.pick(COLORS)! } } }, options))],
    'in front of all': [3, onOne((who, selection) => drawing.reorder(who.document, selection, 'front'))],
    'a shape gone': [4, onOne((who, selection) => slides.removeDrawings(who.document, selection))],
    'a slide': [5, (who) => {
      const index = slide(who), title = `s${who.thing()}`;
      put(who, slides.addSlide(who.document, slides.selectSlides(index)));
      const path = shapeOf(who, index + 1, isTitle);
      if (path) type(who, [...path, 'text'], 0, title);
    }],
    'a slide elsewhere': [5, (who) => put(who, slides.moveSlides(who.document, slides.selectSlides(slide(who)), slide(who)))],
    'a slide gone': [2, (who) => { if (who.document.slides.length > 10) put(who, slides.removeSlides(who.document, slides.selectSlides(slide(who)))); }],
    'undone': [5, (who) => who.undo()],
  },
  // What is on a slide goes with it, whoever deletes that.
  things: (document) => document.slides.flatMap((one) => [titleOf(one), ...one.shapes.filter((one) => !isTitle(one) && !isBody(one)).map(said)].filter(Boolean)),
  odd(document) {
    const all = document.slides.map((one) => ({ title: titleOf(one), id: one.id, shapes: one.shapes })), points = all.flatMap(({ title, shapes }) => shapes.filter(isBody).flatMap((one) => said(one).split('\n').map((line) => ({ title, line }))));
    const told = ({ title, line }: (typeof points)[number]): string => `${title}: ${line}`;
    return {
      'on a slide that it is not about': [
        ...all.flatMap(({ title, shapes }) => shapes.filter((one) => !isTitle(one) && !isBody(one) && !said(one).startsWith(`${title}/`)).map((one) => `${title}: ${said(one)}`)),
        ...points.filter(({ title, line }) => line && !line.startsWith(`${title}p`)).map(told),
      ],
      'points of which something is missing, or in one with others': points.filter(({ line }) => { const words = readWords(line); return words.some(({ thing, at }, i) => at !== i || thing !== words[0]!.thing); }).map(told),
      'words twice': twice(points.flatMap(({ line }) => readWords(line).map(({ text }) => text))),
      'slides without a title': all.flatMap(({ title, id }) => (title ? [] : id)),
      'slides with two titles, or two texts': all.filter(({ shapes }) => shapes.filter(isTitle).length > 1 || shapes.filter(isBody).length > 1).map(({ title }) => title),
      'numbers of shapes twice': all.flatMap(({ title, shapes }) => twice(shapes.map(({ id }) => String(id))).map((id) => `${title}: ${id}`)),
    };
  },
};
