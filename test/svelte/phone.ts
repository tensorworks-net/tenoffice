// Everything on the screen of a phone: 390 pixels, fingers, and a keyboard that takes half of it.
import type { Browser, Page } from 'playwright';
import { fingersOn, type Fingers, type Place } from '../fingers.ts';
import type { Trial } from './trial.ts';

const WIDTH = 390, HEIGHT = 844, KEYBOARD = 380;
export const PHONE = { viewport: { width: WIDTH, height: HEIGHT }, hasTouch: true, deviceScaleFactor: 2 } satisfies Parameters<Browser['newContext']>[0];

interface OnPhone { readonly page: Page; readonly fingers: Fingers; readonly says: (what: string, isRight: boolean, seen?: unknown) => void }

export async function tryPhone(trial: Trial): Promise<void> {
  const page = await trial.open('letter.docx');
  const hasFingers = trial.browser === 'chromium' || await page.evaluate(() => typeof TouchEvent === 'function' && typeof Touch === 'function');
  await page.close();
  if (!hasFingers) return trial.say(`       ${trial.name}: this browser has no fingers here`);
  for (const [file, work] of [['letter.docx', letter], ['budget.xlsx', budget], ['company.pptx', company]] as const) {
    const page = await trial.open(file), says: OnPhone['says'] = (what, isRight, seen) => { trial.check(`${trial.name}, ${file} on a phone: ${what}`, isRight, seen); };
    await page.waitForTimeout(500);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    says('nothing is wider than the screen', wide <= WIDTH, wide);
    await work({ page, fingers: await fingersOn(page, trial.browser), says }, trial);
    await page.close();
  }
}

const shows = (page: Page, text: string, isThere = true): Promise<boolean> =>
  page.waitForFunction(([text, isThere]) => (document.querySelector('.all')?.textContent ?? '').includes(text) === isThere, [text, isThere] as const, { timeout: 10_000 }).then(() => true, () => false);
const isWriting = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement as HTMLElement).role === 'textbox' ? (document.activeElement as HTMLElement).inputMode : 'nothing');

// Where the caret is, or else the field, which is there too, and whether that is in the part that is scrolled.
const caretOf = (page: Page): Promise<readonly [middle: Place, isSeen: boolean]> => page.evaluate(() => {
  const { left, top, bottom } = (document.querySelector('.caret') ?? document.querySelector('[role=textbox]')!).getBoundingClientRect(), seen = document.querySelector('.window')!.getBoundingClientRect();
  return [[left, (top + bottom) / 2], top >= seen.top && bottom <= seen.bottom && bottom <= innerHeight] as const;
});

async function withKeyboard({ page, says }: OnPhone, work: () => Promise<void>): Promise<void> {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT - KEYBOARD });
  await page.waitForTimeout(400);
  const [at, isSeen] = await caretOf(page);
  says('the caret is seen above the keyboard', isSeen, at);
  await work();
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.waitForTimeout(300);
}

async function letter(phone: OnPhone, trial: Trial): Promise<void> {
  const { page, fingers, says } = phone, marks = (): Promise<readonly { x: number; y: number; width: number; height: number }[]> => page.evaluate(() => [...document.querySelectorAll('.marks i')].map((mark) => { const { x, y, width, height } = mark.getBoundingClientRect(); return { x, y, width, height }; }));
  const box = (await page.locator('.page').first().boundingBox())!;
  says('lines are as long as the screen is wide', box.width <= WIDTH && box.width > WIDTH - 40, box);
  await fingers.tap([200, 700]);
  says('a tap opens the keyboard', await isWriting(page) === 'text', await isWriting(page));
  await withKeyboard(phone, async () => {
    await page.keyboard.type('Zebra ');
    says('and one writes', await shows(page, 'Zebra'));
    await trial.picture(page, 'phone-word-keyboard');
    await page.locator('text=Undo').tap();
    says('Undo leaves the keyboard open', await shows(page, 'Zebra', false) && await isWriting(page) === 'text', await isWriting(page));
    await scrolls(phone, trial);
  });
  const [[x, y]] = await caretOf(page);
  await fingers.down([x + 20, y]);
  await page.waitForTimeout(700);
  await fingers.up();
  await page.waitForTimeout(200);
  const [word, ...more] = await marks();
  says('a finger that is held takes a word', word !== undefined && more.length === 0 && word.width < 200, word);
  await trial.picture(page, 'phone-word-selected');
  if (word) {
    const start: Place = [word.x, word.y + word.height + 7];
    await fingers.drag([start], [[start[0], start[1] - 60]]);
    await page.waitForTimeout(200);
    const taken = await marks(), last = taken.at(-1)!;
    says('and its start goes along with one', taken.length > 1 && Math.abs(last.x + last.width - word.x - word.width) < 1, taken);
  }
}

async function budget(phone: OnPhone, trial: Trial): Promise<void> {
  const { page, fingers, says } = phone;
  await fingers.tap([60, (await page.locator('.window').boundingBox())!.y + 342]); // between the table and the chart
  await page.waitForTimeout(200);
  await trial.picture(page, 'phone-sheet');
  await withKeyboard(phone, async () => {
    await page.keyboard.type('Zebra');
    await trial.picture(page, 'phone-sheet-keyboard');
    await page.keyboard.press('Enter');
    says('a cell is written in', await shows(page, 'Zebra'));
  });
  await scrolls(phone, trial);
}

async function company({ page, fingers, says }: OnPhone, trial: Trial): Promise<void> {
  const box = (await page.locator('.page').first().boundingBox())!, title: Place = [box.x + box.width * 0.35, box.y + box.height * 0.57];
  says('the slide is as wide as the screen', box.width <= WIDTH && box.width > WIDTH - 40, box);
  await fingers.tap(title);
  says('a tap takes a shape, without a keyboard', await isWriting(page) === 'none', await isWriting(page));
  await fingers.tap(title);
  says('and the next writes in it', await isWriting(page) === 'text', await isWriting(page));
  await page.keyboard.type('Zebra ');
  says('letters arrive', await shows(page, 'Zebra'));
  await trial.picture(page, 'phone-slide');
}

// Only the browser's own fingers scroll.
async function scrolls({ page, fingers, says }: OnPhone, { browser }: Trial): Promise<void> {
  if (browser !== 'chromium') return;
  const top = (): Promise<number> => page.evaluate(() => document.querySelector('.window')!.scrollTop), before = await top();
  const isFar = await page.evaluate(() => { const { scrollTop, scrollHeight, clientHeight } = document.querySelector('.window')!; return scrollTop > (scrollHeight - clientHeight) / 2; });
  const [from, to] = isFar ? [180, 420] : [420, 180]; // to where there is more
  await fingers.drag([[200, from]], [[200, to]]);
  await page.waitForTimeout(500);
  const after = await top();
  says('a finger scrolls', after !== before && Math.abs(after - before) > 50, [before, after]);
}
