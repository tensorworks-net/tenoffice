// Writing in a real browser: keys, input methods, corrections and the clipboard, on the page in test/input.
//
//   ./dev node test/input.browser.ts [--browser firefox (or webkit)] [--log]
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { equal } from '../src/core/equal.ts';
import { paragraph, run, type RichText } from '../src/core/text/text.ts';
import { createDocument } from '../src/word/create.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { table } from '../src/word/edit/testing.ts';

const { values: { browser: name, log } } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' }, log: { type: 'boolean', default: false } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const { outputFiles } = await build({
  entryPoints: { app: join(import.meta.dirname, 'input/page.ts') }, bundle: true, splitting: true, write: false, format: 'esm', platform: 'browser', target: 'es2023', outdir: '/', conditions: ['source'], logLevel: 'error',
});
const scripts = new Map(outputFiles.map(({ path, contents }) => [path, contents]));
const server = createServer(({ url = '/' }, response) => {
  const script = scripts.get(url);
  if (script) response.setHeader('content-type', 'text/javascript').end(script);
  else response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset=utf-8><body><script type=module src=/app.js></script>');
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await openBrowser(name);
let failed = 0, tried = 0;
try {
  const context = await browser.newContext(name === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}), page = await context.newPage(), { keyboard } = page;
  page.on('pageerror', (error) => { failed++; console.log('error in the page:', error.stack ?? error.message); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.waitForFunction('globalThis.app');
  const ask = <T>(code: string): Promise<T> => page.evaluate(`app.${code}`) as Promise<T>, open = (content: unknown, from: number, to = from, letters?: number): Promise<void> => ask(`open(${JSON.stringify(content)}, ${from}, ${to}, ${letters})`);
  const press = async (...keys: readonly string[]): Promise<void> => { for (const key of keys) await keyboard.press(key); };
  const check = async (what: string, wanted: unknown, got?: unknown): Promise<void> => {
    const is = got ?? await ask('said()');
    tried++;
    if (!equal(is, wanted)) failed++;
    if (log || !equal(is, wanted)) console.log(equal(is, wanted) ? 'as it should be' : 'WRONG', what, '\n  wanted', JSON.stringify(wanted), '\n  is    ', JSON.stringify(is), '\n  ', (await ask<string[]>('log')).join('\n   '));
  };
  const looks = async (index: number): Promise<unknown> => ((await ask<RichText>('body()')).blocks[index] as ReturnType<typeof paragraph>).content.map(({ text, props }) => [text, Object.keys(props).join()]);

  // ---- keys ----
  await open('', 0);
  await keyboard.type('Hello world.', { delay: 5 });
  await press('Enter');
  await keyboard.type('Two');
  await check('letters and Enter', 'Hello world.\nTwo|');
  await press('Backspace', 'Backspace', 'Backspace', 'Backspace', 'Control+Backspace');
  await check('Backspace up to the paragraph before, and by words', 'Hello world|');
  await press('Control+z');
  await press('Shift+Enter');
  await check('undo, and a new line', 'Hello world.\v|');
  await open([paragraph('one two')], 4);
  await press('Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Control+b');
  await check('bold', [['one ', ''], ['two', 'bold,boldComplex']], await looks(0));
  await keyboard.type('x y');
  await check('what is selected is replaced', 'one x y|');
  await open([paragraph('a')], 1);
  await press('Enter');
  await keyboard.type('* item');
  await check('a list by its sign', 'a\nitem|');
  await open([paragraph('ab'), table([['c', 'd']]), paragraph('e')], 0, 5);
  await keyboard.type('new');
  await check('everything is replaced, a table with it', 'new|');
  await open('one\ntwo', 4);
  await press('Delete', 'Backspace');
  await check('paragraphs are joined', 'one|wo');

  // ---- lines that end on the page without a sign ----
  const lined = async (what: string, wanted: string, lines: readonly string[]): Promise<void> => {
    await check(what, wanted);
    await check(`${what}, in its lines`, lines, await ask('lines()'));
    await check(`${what}, with the caret in sight`, true, await ask('caretWithin()'));
  };
  await open('one two three four', 8, 8, 8);
  await lined('at the start of a line', 'one two |three four', ['one two ', 'three ', 'four\n']);
  await keyboard.type('x');
  await lined('a letter there', 'one two x|three four', ['one two ', 'xthree ', 'four\n']);
  await press('Backspace', 'Backspace', 'Backspace');
  await lined('letters are taken away over the end of a line', 'one tw|three four', ['one ', 'twthree ', 'four\n']);
  await open('one two three four', 7, 7, 8);
  await keyboard.type('s and', { delay: 5 });
  await lined('writing on to the next line', 'one twos and| three four', ['one twos ', 'and ', 'three ', 'four\n']);
  await open('one two three four', 8, 14, 8);
  await press('Backspace');
  await lined('all letters of a line', 'one two |four', ['one two ', 'four\n']);
  await press('Control+Backspace', 'Control+Backspace');
  await lined('words over the ends of lines', '|four', ['four\n']);

  await open('one two\tthree\t', 14, 14, 8);
  await keyboard.type('xyz');
  await check('after a tab at the end of the second line', 'one two\tthree\txyz|');
  await open('one two\tthree four', 8, 8, 8);
  await keyboard.type('xyz');
  await check('and after one at the end of the first', 'one two\txyz|three four');
  await open('one\ttwo three', 4, 4, 8);
  await keyboard.type('xyz');
  await press('Backspace', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
  await keyboard.type('ab');
  await check('on both sides of one', 'oneab|\txytwo three');

  // ---- the clipboard ----
  const rich = [paragraph([run('A '), run('bold', { bold: true, boldComplex: true }), run(' word')]), table([['x', 'y'], ['1', '2']]), paragraph('end')];
  await open(rich, 0);
  await press('Control+a', 'Control+c', 'ArrowRight', 'Control+v');
  await ask('pasted()');
  const { body } = createDocument(rich as never);
  await check('all of it is copied and pasted', JSON.stringify([...body.blocks.slice(0, 2), ...body.blocks].map((block) => block.type)), JSON.stringify((await ask<RichText>('body()')).blocks.map((block) => block.type)));
  await ask('onlyHtml()');
  await open('', 0);
  await press('Control+v');
  await ask('pasted()');
  const { blocks } = await ask<RichText>('body()');
  await check('the same by way of HTML', ['paragraph', 'table', 'paragraph'], blocks.map((block) => block.type));
  await check('and the bold word still is', [['A ', false], ['bold', true], [' word', false]], (blocks[0] as ReturnType<typeof paragraph>).content.map(({ text, props }) => [text, props.bold ?? false]));
  await open('one two', 0, 3);
  await press('Control+x');
  await check('cut', '| two');

  // ---- input methods ----
  if (name === 'chromium') {
    const devtools = await context.newCDPSession(page), commit = async (text: string): Promise<void> => { await devtools.send('Input.insertText', { text }); };
    const compose = async (text: string, more: object = {}): Promise<void> => { await devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, ...more }); };
    await open('', 0);
    for (const text of ['k', '\u304b', '\u304bn', '\u304b\u3093', '\u304b\u3093j', '\u304b\u3093\u3058', '\u6f22\u5b57']) await compose(text);
    await check('Japanese, while it is being composed', '\u6f22\u5b57|');
    await commit('\u6f22\u5b57');
    await keyboard.type('!');
    await check('and after', '\u6f22\u5b57!|');
    await press('Control+z');
    await check('it is one step', '|');
    await open([paragraph([run('one '), run('helo', { bold: true })]), paragraph('two')], 8);
    await compose('hello', { replacementStart: 4, replacementEnd: 8 });
    await check('a word that is there is composed anew', 'one hello|\ntwo');
    await commit('hello ');
    await check('and done with', 'one hello |\ntwo');
    await check('and looks as it did', [['one ', ''], ['hello ', 'bold']], await looks(0));
    await compose('\u00b4');
    await commit('\u00e9');
    await check('an accent', 'one hello \u00e9|\ntwo');
    await open('one two three', 13);
    await page.evaluate(() => {
      // A correction, as from the menu of the spelling checker: a word further back is selected and replaced by the browser.
      const element = document.activeElement!, node = element.firstChild!, selection = getSelection()!;
      selection.setBaseAndExtent(node, 4, node, 7);
      document.execCommand('insertText', false, 'deux');
    });
    await check('a word is corrected', 'one deux| three');

    // The same where lines end.
    await open('one two three four', 8, 8, 8);
    for (const text of ['k', '\u304b', '\u304bn', '\u304b\u3093']) await compose(text);
    await check('composed at the start of a line', 'one two \u304b\u3093|three four');
    await commit('\u611f');
    await lined('and done with', 'one two \u611f|three four', ['one two ', '\u611fthree ', 'four\n']);
    await open('one two three four', 7, 7, 8);
    for (const text of ['k', '\u304b', '\u304bn', '\u304b\u3093']) await compose(text);
    await commit('\u611f\u3058\u308b');
    await lined('composed at the end of a line, which is too long then', 'one two\u611f\u3058\u308b| three four', ['one ', 'two\u611f\u3058\u308b ', 'three ', 'four\n']);
    await open('abcdefghijkl mn', 12, 12, 8);
    await compose('ABCDEFGHIJKL', { replacementStart: 0, replacementEnd: 13 });
    await commit('ABCDEFGHIJKLM');
    await lined('a word that the end of a line divides is composed anew', 'ABCDEFGHIJKLM| mn', ['ABCDEFGH', 'IJKLM mn\n']);
    await open('one two three four', 18, 18, 8);
    await page.evaluate(() => {
      const node = document.activeElement!.childNodes[1]!.firstChild!;
      getSelection()!.setBaseAndExtent(node, 0, node, 5);
      document.execCommand('insertText', false, 'drei');
    });
    await lined('a word on another line is corrected', 'one two drei| four', ['one two ', 'drei ', 'four\n']);
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${name}: ${tried} tried, ${failed} wrong`);
process.exitCode = failed ? 1 : 0;
