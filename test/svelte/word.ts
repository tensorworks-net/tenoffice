// A document of 300 pages: scrolled, and written in.
import { movePicture } from './picture.ts';
import { click, compose, profiled, scroll, type Trial } from './trial.ts';

export async function tryWord(trial: Trial): Promise<void> {
  const { name, check, say, picture } = trial, page = await trial.open('book.docx');
  const text = async (): Promise<string> => await page.locator('.page').first().textContent() ?? '';
  const says = async (what: string, words: string, isThere = true): Promise<void> => {
    await page.waitForFunction(([words, isThere]) => (document.querySelector('.page')?.textContent ?? '').includes(words) === isThere, [words, isThere] as const, { timeout: 10_000 }).catch(() => undefined);
    const now = await text();
    check(`${name}: ${what}`, now.includes(words) === isThere, now.slice(0, 60));
  };
  await page.waitForFunction(() => document.querySelector('.all')!.clientHeight > 300 * 1000, undefined, { timeout: 120_000 });
  await picture(page, 'word');
  const frames = await profiled(trial, page, () => scroll(page, 5000, 80));
  check(`${name}: 300 pages scroll, and only those in sight are drawn`, frames.canvases <= 4 && frames.end > 300_000 && frames.median < (trial.browser === 'chromium' ? 50 : 100), frames);
  await picture(page, 'word-scrolled');
  await page.evaluate(() => { document.querySelector('.window')!.scrollTop = 0; });
  await page.waitForTimeout(300);

  const first = (await page.locator('.page').first().boundingBox())!, at = (x: number, y: number): [number, number] => [first.x + x, first.y + y];
  await click(page, ...at(96, 104));       // before the first letter of the heading
  await page.keyboard.press('Home');
  await page.keyboard.type('Hello ');
  await says('a click and typing', 'Hello Chapter 1');
  await page.waitForTimeout(1100);         // what is typed within a second is one step
  await compose(page, trial, ['k', 'か', 'かn', 'かん', '漢字'], '漢字', () => picture(page, 'word-composing'));
  await says('an input method', 'Hello 漢字Chapter 1');
  await page.keyboard.press('Control+z');
  await says('undo', 'Hello Chapter 1');
  await page.keyboard.press('Control+z');
  await says('undo again', 'Hello', false);
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  await says('redo', 'Hello 漢字Chapter 1');

  await movePicture(trial, page, 'word');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z'); // that it was dragged, and pasted
  await page.waitForFunction(() => !document.querySelector('.page [role=img]'), undefined, { timeout: 10_000 }).catch(() => undefined);
  check(`${name}, word: and all of it is gone again`, await page.locator('.page [role=img]').count() === 0 && (await text()).includes('Hello 漢字Chapter 1'));

  await page.mouse.move(...at(150, 200));
  await page.mouse.down();
  await page.mouse.move(first.x + 200, 899, { steps: 3 });
  await page.waitForTimeout(1500);
  const beyond = await page.evaluate(() => document.querySelector('.window')!.scrollTop);
  check(`${name}: held at the lower edge it goes on`, beyond > 300, beyond);
  await page.mouse.up();
  await page.evaluate(() => { document.querySelector('.window')!.scrollTop = 0; });
  await page.waitForTimeout(300);
  await page.mouse.move(...at(150, 200));
  await page.mouse.down();
  await page.mouse.move(...at(400, 300), { steps: 5 });
  await page.mouse.up();
  const marked = await page.locator('.marks i').count();
  check(`${name}: dragging selects lines`, marked > 1, marked);
  await picture(page, 'word-selected');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+End');
  await page.waitForFunction(() => document.querySelector('.window')!.scrollTop > 300_000, undefined, { timeout: 15_000 }).catch(() => undefined);
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(1000);
  const last = await page.locator('.page').last().textContent() ?? '', low = await page.evaluate(() => document.querySelector('.window')!.scrollTop);
  check(`${name}: copied, to the end, and pasted there`, low > 300_000 && last.includes('quick brown fox'), [low, last.slice(-60)]);
  await picture(page, 'word-end');
  const times: number[] = [];
  for (const letter of 'nobody minds') {
    const start = performance.now();
    await page.keyboard.type(letter);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    times.push(performance.now() - start);
  }
  say(`       ${name}: a letter on the last page takes ${Math.round(times.toSorted((a, b) => a - b)[6]!)} ms, at most ${Math.round(Math.max(...times))}`);
  await page.close();
}
