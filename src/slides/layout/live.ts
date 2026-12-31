// What a reader of a PDF can open on a slide: the comments. For `pages`, whose caller brings it along.
import type { LiveParts } from '../../core/paint/pages.ts';
import type { Note, Page } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { plainText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import { sheetOf } from '../resolve/index.ts';
import { commentsOn } from './comments.ts';
import { placeOf } from './text.ts';

export type Live = (presentation: Presentation, slide: Slide, page: Page) => Page;

export const livePage = ({ notes }: LiveParts): Live => (presentation, slide, page) => {
  const index = notes && commentsOn(slide);
  if (!index) return page;
  const comments = slide.comments!, sheet = sheetOf(presentation, slide);
  const nameOf = (id: string): string => entryOf(presentation.commentAuthors, id)?.name ?? '';
  const within = (value: number, length: number): number => Math.max(0, Math.min(value, length - STEP));
  const entries = index.threads.map(({ index: at, replies }, i): Note => {
    const { author, date, x, y, shape, text } = comments[at]!;
    const about = shape === undefined ? undefined : index.places.get(shape), frame = about && placeOf(about, sheet);
    const answers = replies.map((reply) => {
      const answer = comments[reply]!;
      return `${nameOf(answer.author)}: ${plainText(answer.text).trim()}`;
    });
    return {
      text: [plainText(text).trim(), ...answers].join('\n\n'), author: nameOf(author), ...(date && { date }),
      x: within(x ?? frame?.x ?? 4 + i * STEP, page.width), y: within(y ?? frame?.y ?? 4, page.height),
    };
  });
  return { ...page, notes: entries };
};

const STEP = 20;                           // from one that says no place to the next
