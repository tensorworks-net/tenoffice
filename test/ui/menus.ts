import type { Trying } from '../ui.browser.ts';

// Every row that opens something beside the menu under ⋯, and that its arrow says to which side before it does.
export async function arrows({ page, ask, check, press }: Trying): Promise<void> {
  const menu = page.locator('.to-flyout').first();
  await page.locator('.to-top').getByRole('button', { name: 'More', exact: true }).click();
  await check('arrows point to where menus open', 'matrix(-1, 0, 0, 1, 0, 0)', `getComputedStyle(document.querySelector('.to-flyout .to-way')).transform`);
  const seen: unknown[] = [], rows = menu.locator('.to-item[aria-haspopup]:has(.to-way):not([disabled])');
  for (const row of await rows.all()) {
    const shown = await row.locator('.to-way').evaluate((arrow) => getComputedStyle(arrow).transform.startsWith('matrix(-1') ? 'left' : 'right');
    await row.hover();
    await page.locator('.to-flyout').nth(1).waitFor();
    const at = await ask(`document.querySelectorAll('.to-flyout')[1].dataset.at`);
    if (at !== shown) seen.push([await row.textContent(), shown, at]);
    await press('Escape');
  }
  await check('each of them', [], JSON.stringify(seen));
  await press('Escape');
}
