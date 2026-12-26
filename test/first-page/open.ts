// Reads the document and gets the fonts, whatever kind it is.
import { read } from '@tensorworks-net/tenoffice';
import { webFonts } from '@tensorworks-net/tenoffice/core/fonts/web';

export async function open() {
  const data = new Uint8Array(await (await fetch('/document.docx')).arrayBuffer());
  const [document, web] = await Promise.all([read(data, { name: 'document.docx' }), webFonts('/fonts/')]);
  if (document.kind !== 'word') throw new Error('This is no Word document');
  return { document, web };
}
