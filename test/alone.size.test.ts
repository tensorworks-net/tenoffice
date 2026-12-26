// Whoever edits alone loads nothing that is only for several, also if the page has that in another part, for when somebody shares
// the document. With Vite, for that is what most use.
import { join, relative } from 'node:path';
import { build, type Rolldown } from 'vite';
import { expect, test } from 'vitest';

const source = join(import.meta.dirname, '../src');
const EDITORS: Readonly<Record<string, readonly [alone: string, shared: string]>> = {
  'core/edit': ['editAlone', 'Editor'], 'word/edit': ['editDocumentAlone', 'editDocument'],
  'sheets/edit': ['editWorkbookAlone', 'editWorkbook'], 'slides/edit': ['editPresentationAlone', 'editPresentation'],
};
const ONLY_FOR_SEVERAL = /^core\/edit\/(replica|history|sequence|check|editor|shapes\/)|^(word|sheets|slides)\/edit\/(fits|shared|canonical|editor)/;

test.for(Object.entries(EDITORS))('%s', { timeout: 60_000 }, async ([entry, [alone, shared]]) => {
  const parts: Readonly<Record<string, string>> = {
    'page.js': `import { ${alone} } from './${entry}/index.ts'; ${alone}({}); window.share = async () => (await import('./later.js')).run();`,
    'later.js': `import { ${shared} } from './${entry}/index.ts'; export const run = () => ${shared};`,
  };
  const { output } = await build({
    configFile: false, logLevel: 'error', root: source, build: { write: false, modulePreload: false, rolldownOptions: { input: 'page.js' } },
    plugins: [{ name: 'parts', resolveId: (id) => (parts[id.replace('./', '')] ? join(source, id) : undefined), load: (id) => parts[relative(source, id)] }],
  }) as Rolldown.RolldownOutput;
  const [page, later] = [true, false].map((isEntry) => output.flatMap((one) => (one.type === 'chunk' && one.isEntry === isEntry ? one.moduleIds.map((id) => relative(source, id)) : [])).filter((name) => ONLY_FOR_SEVERAL.test(name)));
  expect(page).toEqual([]);
  expect(later).toContain('core/edit/replica.ts');
});
