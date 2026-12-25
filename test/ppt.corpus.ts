// Reads every .ppt, .pps and .pot of the corpus: how many can be read, how long it takes, what is warned about.
//   node test/ppt.corpus.ts [part of the path]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { read } from '../src/slides/ppt/read.ts';
import { DocumentError } from '../src/core/error.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const [, , part = ''] = process.argv;
const documents = (await corpus()).filter(({ path }) => /\.(ppt|pps|pot)$/i.test(path) && path.includes(part));

const outcomes = new Map<string, string[]>(), warnings = new Map<string, string[]>(), slow: [number, string][] = [];
const note = (map: Map<string, string[]>, key: string, path: string): void => void map.set(key, [...map.get(key) ?? [], path]);
let slides = 0, shapes = 0, characters = 0;
for (const { path, password } of documents) {
  const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), start = performance.now();
  try {
    const found = new Set<string>(), result = read(data, { ...(password !== undefined && { password }), onWarning: ({ message }) => found.add(message.replace(/\d+/g, 'N')) });
    for (const message of found) note(warnings, message, path);
    slides += result.slides.length;
    for (const slide of result.slides) for (const shape of slide.shapes) {
      shapes++;
      if (shape.type === 'shape') for (const block of shape.text?.blocks ?? []) if ('content' in block) for (const { text = '' } of block.content) characters += text.length;
    }
    note(outcomes, result.slides.length ? 'read' : 'read, but without slides', path);
  } catch (error) {
    if (error instanceof DocumentError) note(outcomes, `refused: ${error.message}`, path);
    else note(outcomes, `FAILED: ${error instanceof Error ? error.stack?.split('\n').slice(0, 3).join(' ') : error}`, path);
  }
  slow.push([performance.now() - start, path]);
}
const list = (map: Map<string, string[]>, most = 4): string => [...map].sort((a, b) => b[1].length - a[1].length).map(([key, paths]) => `${String(paths.length).padStart(5)} ${key}${paths.length > 60 ? '' : `\n        ${paths.slice(0, most).join(', ')}`}`).join('\n');
console.log(`${documents.length} files, ${slides} slides, ${shapes} shapes, ${characters} characters\n${list(outcomes)}\n\nwarnings\n${list(warnings)}\n\nslowest`);
for (const [time, path] of slow.sort((a, b) => b[0] - a[0]).slice(0, 5)) console.log(`${time.toFixed(0).padStart(6)} ms  ${path}`);
