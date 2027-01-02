import type { VisioDocument } from '../model.ts';
import { says } from './text.ts';
import { withoutStaleThumbnail } from './thumbnail.ts';

// Most drawings have no letters that look other than their rows say, and need nothing of what that takes.
export async function withOwnRows(given: VisioDocument): Promise<VisioDocument> {
  const drawing = withoutStaleThumbnail(given);
  return [...drawing.pages, ...drawing.masters].some(({ shapes }) => says(shapes)) ? (await import('./rows.ts')).withRows(drawing) : drawing;
}
