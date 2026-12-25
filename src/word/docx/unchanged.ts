// Whether a drawing is still the one that was read, so that it can be written in the words it had then.
import type { DrawingSource, InlineDrawing } from '../model.ts';

// The same for the same drawing at the same place, but for its ids and, unless they are `withTexts`, what its texts say.
export function digest(embed: InlineDrawing, withTexts = false): string {
  const text = JSON.stringify(embed, (key, value: unknown) => {
    if (key === 'id' || key === 'vml' || key === 'alternative' || key === 'canvas') return undefined;
    if (!withTexts && key === 'text' && typeof value === 'object') return true;
    return typeof value === 'object' && value && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
  });
  let hash = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

export const isUnchanged = (embed: InlineDrawing, source: DrawingSource, withTexts?: boolean): boolean => source.of === digest(embed, withTexts);
