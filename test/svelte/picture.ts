import type { Page } from 'playwright';
import type { Trial } from './trial.ts';

// A picture is pasted, taken somewhere else and made larger, by the elements above it for who does not see it.
export async function movePicture({ name: mode, check, picture }: Trial, page: Page, kind: string): Promise<void> {
  type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  const boxes = async (): Promise<Box[]> => (await Promise.all((await page.locator('.page [role=img]').all()).map((one) => one.boundingBox({ timeout: 1000 }).catch(() => null)))).filter((box) => box !== null);
  // The one that is as it should be, as soon as it is there: while developing much is loaded first.
  const find = async (is: (box: Box) => boolean): Promise<Box | undefined> => {
    for (let i = 0; i < 40; i++) {
      const found = (await boxes()).find(is);
      if (found) return found;
      await page.waitForTimeout(250);
    }
    return undefined;
  };
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 4, before = await boxes(), name = `${mode}, ${kind}`;
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 }), context = canvas.getContext('2d')!;
    context.fillStyle = '#d95f02';
    context.fillRect(0, 0, 160, 120);
    const file = new File([await new Promise<Blob>((done) => { canvas.toBlob((blob) => { done(blob!); }); })], 'orange.png', { type: 'image/png' }), clipboardData = new DataTransfer();
    clipboardData.items.add(file);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: clipboardData }); // which Firefox makes itself, with nothing in it
    document.querySelector('[contenteditable]')!.dispatchEvent(event);
  });
  const pasted = await find((box) => !before.some((old) => old.x === box.x && old.y === box.y));
  check(`${name}: a picture is pasted`, pasted !== undefined, pasted);
  if (!pasted) return;
  const { x, y, width, height } = pasted, middle = [x + width / 2, y + height / 2] as const;
  await page.mouse.click(...middle);
  await page.waitForTimeout(600);          // or it was a second click
  await picture(page, `${kind}-picture-selected`);
  await page.mouse.down();
  await page.mouse.move(middle[0] - 200, middle[1] + 90, { steps: 6 });
  await picture(page, `${kind}-picture-dragged`);
  await page.mouse.up();
  const moved = await find((box) => near(box.width, width) && near(box.height, height) && (!near(box.x, x) || !near(box.y, y)));
  check(`${name}: and dragged`, moved !== undefined, moved);
  if (!moved) return;
  await picture(page, `${kind}-picture`);
  await page.mouse.move(moved.x + width, moved.y + height);
  await page.mouse.down();
  await page.mouse.move(moved.x + width + 80, moved.y + height + 60, { steps: 6 });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { buttons: 0 }))); // let go of where nobody saw it
  await page.mouse.up();
  const larger = await find((box) => near(box.width, width + 80));
  check(`${name}: and made larger by its corner`, larger !== undefined && near(larger.height, height + 60), larger ?? await boxes());
  await page.keyboard.press('Control+z');
  check(`${name}: which undo takes back`, await find((box) => near(box.width, width) && near(box.x, moved.x)) !== undefined);
}
