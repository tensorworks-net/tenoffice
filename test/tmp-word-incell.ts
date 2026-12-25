// Temporary: which counted files have something in a cell that text goes around.
import { readFileSync, writeFileSync } from 'node:fs';
import { readZip } from '../src/core/package/zip.ts';
const lab = `${process.env['HOME']}/tenoffice/tmp/word-layout`, kept = JSON.parse(readFileSync(`${lab}/counted.json`, 'utf8')) as string[], found: string[] = [];
for (const path of kept) {
  try {
    const xml = new TextDecoder().decode(readZip(readFileSync(`${process.env.HOME}/tenoffice/corpus/${path}`)).get('word/document.xml')?.read());
    if (!xml.includes('<w:tc>') || !/<wp:wrap(Square|Tight|Through|TopAndBottom)/.test(xml)) continue;
    let depth = 0, box = 0, hit = '';
    for (const [token, closing, name] of xml.matchAll(/<(\/?)(w:tc|w:txbxContent|wp:wrapSquare|wp:wrapTight|wp:wrapThrough|wp:wrapTopAndBottom)(?=[\s/>])[^>]*>/g)) {
      if (name === 'w:tc') depth += closing ? -1 : 1; else if (name === 'w:txbxContent') box += closing ? -1 : 1;
      else if (!closing && depth > 0 && box === 0) hit = token;
    }
    if (hit) found.push(`${path}`);
  } catch (error) { if (!found.length && path === kept[0]) console.log(path, error); }
}
writeFileSync(`${lab}/incell.txt`, found.join('\n') + '\n');
console.log(kept.length, found.length, 'files');
