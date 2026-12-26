// Shows the first page of a Word document.
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import { layoutDocument, loadPainters, paintPage, type WordLayout } from '@tensorworks-net/tenoffice/word/layout';
import type { open } from './open.ts';

export async function show({ document: content, web }: Awaited<ReturnType<typeof open>>): Promise<WordLayout> {
  const options = { hyphenate: web.hyphenate, ...await loadPainters(content) };
  layoutDocument(content, { fonts: web.fonts, ...options }).pageAt(0);
  await web.load();
  const layout = layoutDocument(content, { fonts: web.fonts, ...options }), page = layout.pageAt(0)!, canvas = document.createElement('canvas');
  document.body.append(canvas);
  await showPage(canvas, paintPage(layout.context, page), { media: content.media, fonts: web.fonts });
  return layout;
}
