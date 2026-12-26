// The page of examples/together in a real browser: two people write, the network goes, the server is killed, the page is
// closed in the middle of a word and opened again. Then the same page with a workbook and a presentation.
//
//   ./dev node test/together.browser.ts [--browser firefox (or webkit)] [--pictures <directory>]
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from 'playwright';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { Program } from './together.ts';

const { values: { browser: name, pictures } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, pictures: { type: 'string' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const program = await Program.start(), browser = await openBrowser(name);
let failed = 0;

// What is in the first paragraph for each of the two, and what is said beside their names.
const SEEN = `links.map(({ editor }) => editor?.document.body.blocks[0].content.map(({ text }) => text).join(''))`;
const SAID = `[...document.querySelectorAll('output')].map(({ textContent }) => textContent)`;
async function until(page: Page, what: string, code: string, wanted: unknown): Promise<void> {
  let is: unknown;
  for (const end = Date.now() + 30_000; Date.now() < end; await page.waitForTimeout(50)) {
    is = await page.evaluate(code).catch(String);
    if (JSON.stringify(is) === JSON.stringify(wanted)) return console.log('as it should be:', what);
  }
  failed++;
  console.log('WRONG:', what, '\n  wanted', JSON.stringify(wanted), '\n  is    ', JSON.stringify(is));
}
const both = (text: string): string[] => [text, text];
const picture = async (page: Page, name: string): Promise<void> => { if (pictures) await page.screenshot({ path: join(pictures, `${name}.png`) }); };
const NAMES = `[...document.querySelectorAll('.caret b')].map(({ textContent }) => textContent).sort()`; // of others where they are

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 700 } });
  const open = async (name = ''): Promise<Page> => {
    const page = await context.newPage();
    page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(`${program.url}/${name}`);
    await until(page, `both have ${name || 'the document'}`, `document.querySelectorAll('canvas').length > 1 && ${SAID}.join()`, 'Saved,Saved');
    return page;
  };
  let page = await open();
  const field = (person: number) => page.locator('section').nth(person).locator('.all > :last-child');
  const write = async (person: number, text: string): Promise<void> => { await field(person).focus(); await page.keyboard.type(text, { delay: 10 }); };

  await until(page, 'the title', SEEN, both('Two people, one page'));
  await write(0, 'Ann: ');
  await until(page, 'what Ann writes Bob sees', SEEN, both('Ann: Two people, one page'));
  await page.locator('section').nth(1).locator('canvas').first().click({ position: { x: 300, y: 300 } });
  await until(page, 'Ann sees where Bob is, and Bob where Ann is', NAMES, ['Ann', 'Bob']);
  await picture(page, 'word');

  await page.getByRole('checkbox').first().uncheck();
  await write(0, 'so ');
  await until(page, 'without a network it is kept here', SAID, ['Saved in this browser', 'Saved']);
  await until(page, 'and Bob does not have it', SEEN, ['Ann: so Two people, one page', 'Ann: Two people, one page']);
  await page.getByRole('checkbox').first().check();
  await until(page, 'until there is one', SEEN, both('Ann: so Two people, one page'));

  await program.kill();
  await write(0, 'far ');
  await until(page, 'without a server it is kept as well', SAID, ['Saved in this browser', 'Saved']);
  await page.evaluate('links[0].flush()'); // a few milliseconds. What was written in the last of them would be lost
  await page.close();
  await program.start();
  page = await open();
  await until(page, 'and the next page brings it', SEEN, both('Ann: so far Two people, one page'));

  const second = await open(), first = page;
  page = second;
  await write(1, 'x');
  await until(first, 'a second window of the same two', `${SEEN}.map((text) => text.includes('x'))`, [true, true]);
  for (const each of [first, second]) await each.close();

  // ---- a workbook ----

  page = await open('plan.xlsx');
  const CELLS = (cell: string): string => `links.map(({ editor }) => { const { value, formula } = editor.document.sheets[0].grid.cell(${cell}) ?? {}; return formula ?? value ?? null; })`;
  const press = async (person: number, ...keys: string[]): Promise<void> => { await field(person).focus(); for (const key of keys) await page.keyboard.press(key); };
  await press(0, 'ArrowDown', 'ArrowRight');
  await write(0, '15');
  await until(page, 'what is not entered yet nobody else has', CELLS('1, 1'), [12, 12]);
  await press(0, 'Enter');
  await until(page, 'a number that Ann writes Bob has', CELLS('1, 1'), [15, 15]);
  await page.locator('section').nth(1).locator('canvas').click({ position: { x: 250, y: 90 } });
  await page.keyboard.type('=B2*2\n');
  await until(page, 'and she a formula of his', `links.map(({ editor }) => [...editor.document.sheets[0].grid.cells()].some(([, , { formula }]) => formula === 'B2*2'))`, [true, true]);
  await until(page, 'each sees where the other is', NAMES, ['Ann', 'Bob']);
  await page.evaluate(`links[1].editor.apply({ path: ['sheets', 0, 'grid'], edit: { insert: 'rows', at: 1, count: 1 } })`);
  await until(page, 'when a row comes in, the formulas of both go along', CELLS('2, 3'), both('B3*C3'));
  await page.getByRole('button', { name: 'Bold' }).first().click();
  await until(page, 'a button', `links.map(({ editor }) => [...editor.document.sheets[0].grid.cells()].filter(([, , { format }]) => format?.font?.bold).length)`, [1, 1]);
  await picture(page, 'sheets');
  await page.close();

  // ---- a presentation ----

  page = await open('plan.pptx');
  const SHAPES = `links.map(({ editor }) => editor.document.slides[0].shapes.length)`, slide = (person: number) => page.locator('section').nth(person).locator('canvas');
  const box = (await slide(0).boundingBox())!, at = (x: number, y: number) => ({ position: { x: box.width * x, y: box.height * y } });
  await page.getByRole('button', { name: 'Shape' }).first().click();
  await until(page, 'a shape of Ann is with Bob', SHAPES, [3, 3]);
  await slide(1).click(at(0.5, 0.43)); // in the title
  await page.keyboard.type('Hey! ');
  await until(page, 'what Bob writes is with Ann', `links.map(({ editor }) => JSON.stringify(editor.document.slides[0].shapes).includes('Hey! '))`, [true, true]);
  await until(page, 'and she sees him there', NAMES, ['Bob']);
  await picture(page, 'slides');
  await page.locator('nav').first().getByRole('button', { name: '2' }).click();
  await until(page, 'until she is on another slide', NAMES, []);
  await page.close();
  await program.kill();
  await program.start();
  page = await open('plan.pptx');
  await until(page, 'it is all there after the server has started again', SHAPES, [3, 3]);
  await page.close();
  if (program.said.length) { failed++; console.log('the server says', program.said.join('')); }
} finally {
  await browser.close();
  await program.end();
}
console.log(failed ? `${failed} WRONG` : 'all is well');
process.exitCode = failed ? 1 : 0;
