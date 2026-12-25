import { writeFileSync } from 'node:fs';
import { findDocuments, readDocument } from '../tools/documents.ts';
import { layOut, pdfOf, picturesOf } from '../tools/compare/ours.ts';
const opened = await readDocument((await findDocuments('govdocs1/005/005/005256.pps'))[0]!), pages = await layOut(opened, 5), images = await picturesOf(opened, pages);
const walk = (items: readonly any[], path: string): void => { for (const [i, item] of items.entries()) { const here = `${path}/${item.type}${item.effects ? `[${item.effects.map((e: any) => e.type)}]` : ''}${item.opacity ?? ''}${item.clip ? ' clip' : ''}`; if (item.type === 'text' && /SPERM|WHALES/.test(item.text)) console.log(here, JSON.stringify(item).slice(0, 700)); if (item.items) walk(item.items, here); } };
walk(pages[4]!.scene, '');
writeFileSync('/home/tw/tenoffice/tmp/paint/x.pdf', pdfOf([pages[4]!], images));
