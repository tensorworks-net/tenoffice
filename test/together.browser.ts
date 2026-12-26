// The page of examples/together in a real browser: two people write, the network goes, the server is killed, the page is
// closed in the middle of a word and opened again.
//
//   ./dev node test/together.browser.ts [--browser firefox (or webkit)] [--picture out.png]
import { parseArgs } from 'node:util';
import type { Page } from 'playwright';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { Program } from './together.ts';

const { values: { browser: name, picture } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, picture: { type: 'string' } } });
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

try {
  const context = await browser.newContext({ viewport: { width: 1700, height: 700 } });
  const open = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
    await page.goto(program.url);
    await until(page, 'both have the document', `document.querySelectorAll('canvas').length > 1 && ${SAID}.join()`, 'Saved,Saved');
    return page;
  };
  let page = await open();
  const field = (person: number) => page.locator('section').nth(person).locator('.all > :last-child');
  const write = async (person: number, text: string): Promise<void> => { await field(person).focus(); await page.keyboard.type(text, { delay: 10 }); };

  await until(page, 'the title', SEEN, both('Two people, one page'));
  await write(0, 'Ann: ');
  await until(page, 'what Ann writes Bob sees', SEEN, both('Ann: Two people, one page'));
  await page.locator('section').nth(1).locator('canvas').first().click({ position: { x: 300, y: 300 } });
  await until(page, 'Ann sees where Bob is, and Bob where Ann is', `[...document.querySelectorAll('.caret b')].map(({ textContent }) => textContent).sort()`, ['Ann', 'Bob']);
  if (picture) await page.screenshot({ path: picture });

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
  if (program.said.length) { failed++; console.log('the server says', program.said.join('')); }
} finally {
  await browser.close();
  await program.end();
}
console.log(failed ? `${failed} WRONG` : 'all is well');
process.exitCode = failed ? 1 : 0;
