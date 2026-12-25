// How the tools get from a document to its pages, with whatever an application's layout exports, in Node and in the viewer.
import type { OfficeDocument } from '../src/core/document/document.ts';
import { loadPresets } from '../src/core/drawing/geometry/presets.ts';
import type { PageEnvironment, Pages } from '../src/core/paint/pages.ts';
import type { Page } from '../src/core/paint/scene.ts';

type Prepare = (document: OfficeDocument, environment: PageEnvironment) => Promise<PageEnvironment>;

// Nothing if the layout has no pages yet.
export async function layOutWith({ pages, prepare }: Record<string, unknown>, document: OfficeDocument, environment: PageEnvironment): Promise<Iterable<Page> | undefined> {
  if (typeof pages !== 'function') return undefined;
  const full = { presets: await loadPresets(), ...environment };
  // Workbooks have formulas to calculate first.
  const ready = typeof prepare === 'function' ? await (prepare as Prepare)(document, full) : full;
  return (pages as Pages<OfficeDocument>)(document, ready);
}
