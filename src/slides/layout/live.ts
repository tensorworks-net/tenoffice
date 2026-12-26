// What a reader of a PDF can open on a slide: the comments. For `pages`, whose caller brings it along.
import type { LiveParts } from '../../core/paint/pages.ts';
import type { Note, Page } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { plainText } from '../../core/text/text.ts';
import type { Presentation, Slide, SlideComment } from '../model.ts';
import { frameOf, sheetOf } from '../resolve/index.ts';

export type Live = (presentation: Presentation, slide: Slide, page: Page) => Page;

export const livePage = ({ notes }: LiveParts): Live => (presentation, slide, page) => {
  const { comments = [] } = slide, first = comments.filter(({ parent }) => parent === undefined);
  return notes && first.length ? { ...page, notes: first.map((comment, i) => noteOf(presentation, slide, comment, i, page)) } : page;
};

const STEP = 20;                           // from one that says no place to the next

function noteOf(presentation: Presentation, slide: Slide, { id, author, date, x, y, shape, text }: SlideComment, index: number, page: Page): Note {
  const nameOf = (id: string): string => entryOf(presentation.commentAuthors, id)?.name ?? '';
  const about = shape === undefined ? undefined : slide.shapes.find((one) => one.id === shape), frame = about && frameOf(about, sheetOf(presentation, slide));
  const answers = (slide.comments ?? []).filter(({ parent }) => parent === id).map((answer) => `${nameOf(answer.author)}: ${plainText(answer.text).trim()}`);
  const within = (value: number, length: number): number => Math.min(Math.max(0, value), length - STEP);
  return {
    text: [plainText(text).trim(), ...answers].join('\n\n'), author: nameOf(author), ...(date && { date }),
    x: within(x ?? frame?.x ?? 4 + index * STEP, page.width), y: within(y ?? frame?.y ?? 4, page.height),
  };
}
