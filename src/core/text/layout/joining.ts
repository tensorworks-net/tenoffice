// Letters of Arabic and its relatives join with those beside them, also where a line of text is drawn in several parts
// because one word has two colors or its beginning is bold. Each part is given the sign that says that its first or last
// letter goes on, which is not seen itself.
import { joins } from '../../fonts/arabic.ts';

const JOINER = '\u200d', FIRST = 0x600, LAST = 0x2e7f; // nearly all that join are in between, and no letter of East Asia

// Whether a stroke goes over the place `at`.
export function joinsAt(text: string, at: number): boolean {
  const before = text.charCodeAt(at - 1), after = text.charCodeAt(at);
  return before >= FIRST && after >= FIRST && before <= LAST && after <= LAST && joins(text, at);
}

// A part of a text as it has to be drawn or measured by itself.
export function partJoined(text: string, start: number, end: number): string {
  const part = text.slice(start, end);
  if (part.charCodeAt(0) < FIRST && part.charCodeAt(part.length - 1) < FIRST) return part;
  return `${joinsAt(text, start) ? JOINER : ''}${part}${joinsAt(text, end) ? JOINER : ''}`;
}

// The first letters of such a part.
export const beginningOf = (drawn: string, text: string, count: number): string => `${drawn.startsWith(JOINER) && !text.startsWith(JOINER) ? JOINER : ''}${partJoined(text, 0, count)}`;
