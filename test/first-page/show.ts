// What an application needs to show a Word document and nothing else: see test/first-page.browser.ts.
import { read } from '@tensorworks-net/tenoffice';
import { AccessLayer } from '@tensorworks-net/tenoffice/core/access';
import { webFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';

const data = new Uint8Array(await (await fetch('/document.docx')).arrayBuffer());
const [document_, web] = await Promise.all([read(data, { name: 'document.docx' }), webFonts('/fonts/')]);
if (document_.kind !== 'word') throw new Error('This is no Word document');
const [{ layoutDocument, loadPainters, paintPage }, { accessPage }] = await Promise.all([import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/word/layout/access')]);
const painters = await loadPainters(document_);
layoutDocument(document_, { fonts: web.fonts, hyphenate: web.hyphenate, ...painters }).pageAt(0);
await web.load();
const layout = layoutDocument(document_, { fonts: web.fonts, hyphenate: web.hyphenate, ...painters }), page = layout.pageAt(0)!, layer = new AccessLayer();
document.body.append(layer.element, document.createElement('canvas'));
await showPage(document.querySelector('canvas')!, paintPage(layout.context, page), { media: document_.media, fonts: web.fonts });
layer.show(accessPage(layout, 0), 1);
Object.assign(globalThis, { shown: true, layout });
