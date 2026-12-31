import { writeXml, xml } from '../../core/package/xml.ts';
import type { VisioPage } from '../model.ts';

export const WINDOWS = '/visio/windows.xml';

// Some readers require this part even when no workspace was saved. A generated window can be
// reconstructed from the document, so a change to the top page will also move the window.
export function defaultWindows(pages: readonly VisioPage[], topPage: string | undefined): Uint8Array {
  const page = pages.find(({ id }) => id === topPage) ?? pages.find((one) => !one.background) ?? pages[0];
  const window = page && xml('vis:Window', { ID: '0', WindowType: 'Drawing', ContainerType: 'Page', Page: page.id, ViewScale: '-1' });
  const root = xml('vis:Windows', { 'xml:space': 'preserve' }, window);
  return new TextEncoder().encode(writeXml(root, { prefix: 'vis' }));
}
