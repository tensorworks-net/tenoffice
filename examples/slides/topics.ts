// Slides from a list of topics in Markdown, in a design of one's own. `node examples/slides/topics.ts` writes topics.pptx here.
import { readFile, writeFile } from 'node:fs/promises';
import { createPresentation, pictureFrom, write } from '@tensorworks-net/tenoffice/slides';
import { fromMarkdown } from '@tensorworks-net/tenoffice/slides/markdown';
import { design, theme } from './company.ts';

const file = (name: string) => readFile(new URL(name, import.meta.url));

export const topics = createPresentation({
  ...fromMarkdown(await file('topics.md'), { pictures: { 'pictures/harbor.jpg': pictureFrom(await file('pictures/harbor.jpg')) } }),
  theme, design, slideNumber: true, hideTitleFooters: true,
});

if (import.meta.main) await writeFile('topics.pptx', await write(topics));
