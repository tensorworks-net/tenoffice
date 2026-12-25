// Temporary: how many documents use something layout does not do yet, by patterns in their parts.
import { readFileSync, readdirSync } from 'node:fs';
import { readZip } from '../src/core/package/zip.ts';
const root = `${process.env.HOME}/tenoffice/corpus`, uses: Record<string, [RegExp, RegExp]> = {
  vertical: [/document\.xml$/, /<w:sectPr(?:(?!<\/w:sectPr>)[^])*?<w:textDirection w:val="(?!lrTb)[^"]*"/], chapter: [/document\.xml$/, /<w:pgNumType[^>]*w:chapStyle/],
  notice: [/(foot|end)notes\.xml$/, /w:type="continuationNotice"[^>]*>(?:(?!<\/w:(?:foot|end)note>)[^])*?<w:t[ >]/], rows: [/document\.xml$/, /<w:trPr>(?:(?!<\/w:trPr>)[^])*?<w:(?:ins|del) /],
  cells: [/document\.xml$/, /<w:cell(?:Ins|Del|Merge) /], math: [/document\.xml$/, /<m:oMath[ >]/], characters: [/document\.xml$/, /<w:docGrid[^>]*w:type="(?:linesAndChars|snapToChars)"/],
  hyphenation: [/settings\.xml$/, /<w:autoHyphenation(?:\/| w:val="(?:1|true|on)")/], pageref: [/document\.xml$/, /PAGEREF/],
};
const found: Record<string, string[]> = Object.fromEntries(Object.keys(uses).map((key) => [key, []]));
let count = 0;
for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
  if (!/\.(docx|docm|dotx)$/i.test(path)) continue;
  try {
    const parts = readZip(new Uint8Array(readFileSync(`${root}/${path}`)));
    count++;
    const texts = new Map<string, string>();
    for (const [key, [part, pattern]] of Object.entries(uses)) {
      for (const [name, entry] of parts) {
        if (!part.test(name)) continue;
        if (!texts.has(name)) texts.set(name, new TextDecoder().decode((entry as unknown as { read(): Uint8Array }).read()));
        if (pattern.test(texts.get(name)!)) { found[key]!.push(path); break; }
      }
    }
  } catch { /* damaged on purpose */ }
}
console.log(count, 'read');
for (const [key, paths] of Object.entries(found)) console.log(`${key}: ${paths.length}   ${paths.sort((a, b) => a.length - b.length).slice(0, 14).join(' | ')}`);
