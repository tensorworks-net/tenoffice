import type { Download, Locator } from 'playwright';
import type { Trying } from '../ui.browser.ts';

// What is not right in the menus that are open: a switch has a box, with a check in it while it is on, and nothing else has one; and
// rows that are on and touch are one shape, with no corners between them.
const WRONG = `[...document.querySelectorAll('.to-flyout .to-item')].flatMap((row) => {
  const isOn = row.getAttribute('aria-checked') === 'true', box = row.querySelector('.to-box'), next = row.nextElementSibling, style = getComputedStyle(row), wrong = [];
  if ((row.getAttribute('role') === 'menuitemcheckbox') !== (box !== null)) wrong.push('box');
  if (box && (getComputedStyle(box.firstChild).visibility === 'visible') !== isOn) wrong.push('check');
  if (box && (box.offsetWidth !== 20 || box.offsetHeight !== 20)) wrong.push('size');
  if (isOn && !row.disabled && next?.getAttribute('aria-checked') === 'true' && !next.disabled) {
    const below = getComputedStyle(next), corners = [style.borderBottomLeftRadius, style.borderBottomRightRadius, below.borderTopLeftRadius, below.borderTopRightRadius];
    if (corners.some((corner) => corner !== '0px') || row.getBoundingClientRect().bottom !== next.getBoundingClientRect().top) wrong.push('notch');
  }
  return wrong.map((what) => row.textContent + ': ' + what);
})`;

// Every row that opens something beside the menu under ⋯, and that its arrow says to which side before it does.
export async function arrows({ page, ask, check, press }: Trying): Promise<void> {
  const menu = page.locator('.to-flyout').first();
  await check('More starts the toolbar beside the other tools', ['More', 0, 8], `(() => {
    const row = document.querySelector('.to-top .to-row'), [first, next] = [...row.children].filter((bar) => !bar.hidden);
    const box = first.getBoundingClientRect();
    return [first.querySelector('button').getAttribute('aria-label'), box.left - row.getBoundingClientRect().left, next.getBoundingClientRect().left - box.right];
  })()`);
  await page.locator('.to-top').getByRole('button', { name: 'More', exact: true }).click();
  await check('arrows point to where menus open', 'none', `getComputedStyle(document.querySelector('.to-flyout .to-way')).transform`);
  const seen: unknown[] = [], wrong: unknown[] = await ask(WRONG), rows = menu.locator('.to-item[aria-haspopup]:has(.to-way):not([disabled])');
  for (const row of await rows.all()) {
    const shown = await row.locator('.to-way').evaluate((arrow) => getComputedStyle(arrow).transform.startsWith('matrix(-1') ? 'left' : 'right');
    await row.hover();
    await page.locator('.to-flyout').nth(1).waitFor();
    const at = await ask(`document.querySelectorAll('.to-flyout')[1].dataset.at`);
    if (at !== shown) seen.push([await row.textContent(), shown, at]);
    wrong.push(...await ask<unknown[]>(WRONG));
    await press('Escape');
  }
  await check('each of them', [], JSON.stringify(seen));
  await check('switches have boxes, and rows that are on touch', [], JSON.stringify(wrong));
  await press('Escape');
}

// Two switches of a menu, one below the other: both on they are one shape, and turned off the lower one keeps its box.
export async function switches({ page, act, check, press }: Trying, open: () => Promise<void>, upper: readonly [id: string, label: string], lower: readonly [id: string, label: string]): Promise<void> {
  const row = (label: string) => `[...document.querySelectorAll('.to-flyout .to-item')].find((row) => row.querySelector('span').textContent === '${label}')`;
  const look = `[${row(upper[1])}, ${row(lower[1])}].map((row) => [row.getAttribute('aria-checked'), getComputedStyle(row).borderRadius, getComputedStyle(row.querySelector('.to-box > svg')).visibility])`;
  const boxes = `[${row(upper[1])}, ${row(lower[1])}].map((row) => { const { width, height, right } = row.querySelector('.to-box').getBoundingClientRect(); return [width, height, right - row.getBoundingClientRect().right]; })`;
  await open();
  await page.mouse.move(5, 795);
  await check('two that are on are one shape', [['true', '4px 4px 0px 0px', 'visible'], ['true', '0px 0px 4px 4px', 'visible']], look);
  await check('their boxes one below the other', [[20, 20, -8], [20, 20, -8]], boxes);
  await press('Escape', 'Escape');
  await act(lower[0]);
  await open();
  await page.mouse.move(5, 795);
  await check('one that is off has an empty box', [['true', '4px', 'visible'], ['false', '4px', 'hidden']], look);
  await check('in the same place', [[20, 20, -8], [20, 20, -8]], boxes);
  await press('Escape', 'Escape');
  await act(lower[0]);
}

// Something of the menu under ⋯, gone to as somebody does: ('Review', 'Compare').
export async function pick({ page }: Trying, ...labels: readonly string[]): Promise<void> {
  await page.locator('.to-top').getByRole('button', { name: 'More', exact: true }).click();
  await fromMenu(page.locator('.to-flyout'), labels);
}
export async function fromMenu(flyouts: Locator, labels: readonly string[]): Promise<void> {
  for (const [i, label] of labels.entries()) {
    const row = flyouts.nth(i).locator('.to-item', { has: flyouts.page().locator(`span:text-is(${JSON.stringify(label)})`) }).first();
    await (i < labels.length - 1 ? row.hover() : row.click());
  }
}
// The same for what asks for a file, which it gets.
export async function pickWith(trying: Trying, file: { readonly name: string; readonly data: Uint8Array }, ...labels: readonly string[]): Promise<void> {
  const [chooser] = await Promise.all([trying.page.waitForEvent('filechooser'), pick(trying, ...labels)]);
  await chooser.setFiles({ name: file.name, mimeType: '', buffer: Buffer.from(file.data) });
}

// What a file is called that is downloaded. The WebKit there is for tests writes `_` for a space.
export const fileName = (download: Download): string => download.suggestedFilename().replaceAll('_', ' ');
