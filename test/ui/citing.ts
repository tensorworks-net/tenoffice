// Sources: a new one is cited, another is added to it, they are changed, and listed.
import type { Trying } from '../ui.browser.ts';
import { fromMenu, pick } from './menus.ts';

export async function cites(trying: Trying): Promise<void> {
  const { page, ask, check, press } = trying, dialog = page.locator('dialog'), flyouts = page.locator('.to-flyout');
  const texts = `ui.document.body.blocks.filter(({ content }) => content).map(({ content }) => content.map(({ text }) => text ?? '').join(''))`, sources = `ui.document.bibliography.sources`;
  const fill = async (fields: Readonly<Record<string, string>>): Promise<void> => { for (const [label, text] of Object.entries(fields)) await dialog.getByLabel(label, { exact: true }).fill(text); };
  await ask('app.blank()');
  await ask('ui.focus()');
  await page.keyboard.type('As is known ');
  await pick(trying, 'References', 'Citation', 'New source');
  await fill({ Authors: 'Kramer, James; Chen, Ada', Title: 'How to Write', Year: '2006', City: 'Chicago', Publisher: 'Adventure Works' });
  await dialog.getByRole('button', { name: 'Cite' }).click();
  await check('a new source is cited', ['As is known (Kramer & Chen, 2006)', 'Kra06', [{ last: 'Kramer', first: 'James' }, { last: 'Chen', first: 'Ada' }]], `[${texts}[0], ${sources}[0].tag, ${sources}[0].people.author]`);
  await page.keyboard.type('.');
  await check('and one goes on writing behind it', 'As is known (Kramer & Chen, 2006).', `${texts}[0]`);
  await press('Enter');
  await page.keyboard.type('Also ');

  await pick(trying, 'References', 'Citation', 'New source');
  await dialog.getByLabel('Kind').selectOption({ label: 'Website' });
  await check('a website is asked for other things', ['Kind', 'Authors', 'An organization', 'Title', 'Website', 'Web address', 'Year', 'Month and day', 'Visited on'], `[...document.querySelectorAll('dialog label')].map((label) => label.firstChild.nodeType === 3 ? label.firstChild.data : label.textContent)`);
  await fill({ Authors: 'The Royal Society', Title: 'On Trees', Year: '2024', 'Month and day': 'March 5', 'Web address': 'example.com', 'Visited on': '2026-02-01' });
  await dialog.getByLabel('An organization').check();
  await dialog.getByRole('button', { name: 'Cite' }).click();
  await check('an organization is one name', ['Also (The Royal Society, 2024)', 'The Royal Society', 'March', '5', '2026', 'February', '1'], `[${texts}[1], ${sources}[1].people.author, ${sources}[1].month, ${sources}[1].day, ${sources}[1].yearAccessed, ${sources}[1].monthAccessed, ${sources}[1].dayAccessed]`);
  await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft');
  await pick(trying, 'References', 'Citation', 'How to Write');
  await check('in a citation another is added to it', 'Also (The Royal Society, 2024; Kramer & Chen, 2006)', `${texts}[1]`);

  const inside = async (label: string): Promise<void> => {
    const [x, y] = await ask<[number, number]>(`(() => { const { left, top, height } = document.querySelector('.to-caret').getBoundingClientRect(); return [left, top + height / 2]; })()`);
    await page.mouse.click(x, y, { button: 'right' });
    await fromMenu(flyouts, [label]);
    await dialog.waitFor();
  };
  await inside('Edit citation');
  await dialog.getByLabel('The Royal Society, 2024').uncheck();
  await dialog.getByLabel('Pages').last().fill('7-9');
  await dialog.getByLabel('Without the author').last().check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await check('or taken away, and it says the pages', 'Also (2006, pp. 7-9)', `${texts}[1]`);
  await inside('Edit source');
  await check('the form has what is known', ['Kramer, James; Chen, Ada', 'How to Write', '2006'], `['Authors', 'Title', 'Year'].map((name) => [...document.querySelectorAll('dialog label')].find((label) => label.firstChild.data === name).querySelector('input').value)`);
  await fill({ Year: '2010' });
  await dialog.getByRole('button', { name: 'Change' }).click();
  await check('a source is changed wherever it is cited', ['As is known (Kramer & Chen, 2010).', 'Also (2010, pp. 7-9)'], texts);

  await press('Control+End', 'Enter');
  await pick(trying, 'References', 'Bibliography');
  await check('the list of them has a title of its own', ['References', 'Kramer, J., & Chen, A. (2010). How to Write. Chicago: Adventure Works.'], `${texts}.slice(2, 4)`);
  await pick(trying, 'References', 'Citation style', 'MLA');
  await check('in another style all of it is another', ['As is known (Kramer and Chen).', true], `[${texts}[0], ${texts}[3].startsWith('Kramer, James and Ada Chen. How to Write.')]`);
  await pick(trying, 'References', 'Citation', 'Edit sources');
  await dialog.waitFor();
  await check('who is cited stays', [['Remove On Trees', false], ['Remove How to Write', true]].sort(), `[...document.querySelectorAll('dialog .to-b')].map((button) => [button.getAttribute('aria-label'), button.disabled]).sort()`);
  await dialog.getByRole('button', { name: 'Remove On Trees' }).click();
  await check('who is not is removed, also from the list', [1, false], `[${sources}.length, ${texts}.some((text) => text.includes('On Trees'))]`);
  await press('Escape');
}
