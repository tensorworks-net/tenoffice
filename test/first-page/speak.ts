// The page for screen readers.
import { AccessLayer } from '@tensorworks-net/tenoffice/core/access';
import type { WordLayout } from '@tensorworks-net/tenoffice/word/layout';
import { accessPage } from '@tensorworks-net/tenoffice/word/layout/access';

export function speak(layout: WordLayout): void {
  const layer = new AccessLayer();
  document.body.append(layer.element);
  layer.show(accessPage(layout, 0), 1);
}
