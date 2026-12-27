// The examples in README.md run as they stand there, and what it says of sizes is about right.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { entrySize } from '../tools/size.ts';

const root = join(import.meta.dirname, '..'), readme = readFileSync(join(root, 'README.md'), 'utf8');
const examples = new Map([...readme.matchAll(/^## (.+?)\n(?:(?!^## ).*\n)*?```ts\n([\s\S]*?)```/gm)].map(([, title, code]) => [title!, code!]));

// With a line of our own at its end, which prints what came of it.
function run(title: string, result: string): string {
  const { stdout, stderr, status } = spawnSync('node', ['--conditions=source', '--no-warnings', '--import', './test/readme-browser.ts', '--input-type=module-typescript', '-e', `${examples.get(title)}\nconsole.log(${result});`],
    { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
  if (status !== 0) throw new Error(stderr);
  return stdout.trim();
}

const RESULTS: Readonly<Record<string, readonly [result: string, printed: RegExp]>> = {
  'Open and show': ['canvases.length > 1 && canvases.every(({ width, height }) => width > 700 && height > 1000)', /^true$/],
  Make: ['docx.length', /^\d{4,}$/],
  Edit: ['JSON.stringify(editor.document.body.blocks[0].content)', /^Dear Mrs. Brook,\nDear Mrs. Brook,\nDear Mrs. Brook,\n\[\{"text":"Dear Mrs. Brook,","props":\{\}\}\]$/],
  Together: ['""', /^zero one two three = zero one two three$/],
  Save: ['xlsx.length > 1000, new TextDecoder().decode(pdf.subarray(0, 5))', /^true %PDF-$/],
};

const IN_BROWSERS = ['With an interface']; // test/ui.browser.ts does what that does

test('every example is tried', () => { expect([...examples.keys()].filter((title) => !IN_BROWSERS.includes(title))).toEqual(Object.keys(RESULTS)); });

test.for(Object.entries(RESULTS))('%s', { timeout: 60_000 }, ([title, [result, printed]]) => {
  expect(run(title, result)).toMatch(printed);
  expect(examples.get(title)!.trim().split('\n').length).toBeLessThanOrEqual(13);
});

test('the sizes in the table are not off by more than a tenth', { timeout: 120_000 }, async () => {
  const wrong: string[] = [];
  for (const [, names, sizes] of readme.matchAll(/^\| (`\/.+?|\(the package itself\)) \| ([\d, ]+) \|/gm)) {
    const entries = names!.startsWith('(') ? [''] : [...names!.matchAll(/`\/(.+?)`/g)].map(([, entry]) => entry!), said = sizes!.split(', ').map(Number);
    for (const [i, entry] of entries.entries()) {
      const { initial } = await entrySize(entry), size = initial / 1000;
      if (Math.abs(size - said[i]!) > Math.max(2, size / 10)) wrong.push(`${entry || 'the package itself'}: ${Math.round(size)}, not ${said[i]}`);
    }
  }
  expect(wrong).toEqual([]);
});
