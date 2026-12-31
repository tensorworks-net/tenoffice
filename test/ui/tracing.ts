// Arrows from cells to the formulas that use them.
import type { Trying } from '../ui.browser.ts';
import { fromMenu, pick } from './menus.ts';

export async function traces(trying: Trying): Promise<void> {
  const { page, ask, check, press, settle } = trying, flyouts = page.locator('.to-flyout');
  // How many there are, blue and red: every arrow is one line.
  const count = `[...document.querySelectorAll('.to-traces:not([hidden]) .line')].map((line) => (line.getAttribute('d')?.match(/M/g) ?? []).length)`, away = `[...document.querySelectorAll('.to-traces:not([hidden]) .to-away button')].map(({ textContent }) => textContent)`;
  const put = (cells: Readonly<Record<string, string>>): Promise<unknown> => ask(`(async () => { for (const [cell, text] of Object.entries(${JSON.stringify(cells)})) { ui.goTo(ui.index, cell); ui.input.write({ text, from: text.length, to: text.length }); ui.input.finish(); } })()`);
  const at = async (cell: string): Promise<void> => { await ask(`ui.goTo(ui.index, '${cell}')`); await settle(); };
  await ask('app.blank()');
  await put({ A1: '1', A2: '2', B1: '=SUM(A1:A2)', C1: '=B1*2', C3: '=B1/0', D3: '=C3+1' });
  await at('C1');
  await pick(trying, 'Data', 'Trace', 'What this formula uses');
  await check('an arrow to a formula from what it uses', [1, 0], count);
  await pick(trying, 'Data', 'Trace', 'What this formula uses');
  await check('and once more from what that uses, with a frame around several cells', [2, 0, true], `[...${count}, document.querySelector('.to-traces .frame').getAttribute('d').length > 0]`);
  await pick(trying, 'Data', 'Trace', 'What this formula uses');
  await check('until there is no more', [2, 0, 'There is nothing more that it uses'], `[...${count}, document.querySelector('.to-toast').textContent]`);
  await at('B1');
  await pick(trying, 'Data', 'Trace', 'What uses this cell');
  await check('from a cell to all that use it, of which one is there already', [2, 0], `(${count}).map((lines, i) => i ? lines : lines - 1)`);
  await pick(trying, 'Data', 'Trace', 'Remove the arrows');
  await check('and away', [], count);

  await at('D3');
  await pick(trying, 'Data', 'Trace', 'Where the error comes from');
  await check('errors are followed in red', [0, 1], count);
  const line = `document.querySelector('.to-traces .wrong .line').getAttribute('d')`, before = await ask<string>(line);
  await ask(`ui.goTo(0, 'A1')`);
  await ask(`ui.shell.act('insert-rows')`);
  await check('arrows go along with their cells', true, `(() => { const y = (path) => Number(/M\\S+ ([\\d.]+)/.exec(path)[1]); return y(${line}) > y(${JSON.stringify(before)}) + 10; })()`);
  await press('Control+z');
  await put({ C3: '=B1/2' });
  await check('and are gone with what they were for', [], count);

  await ask('app.open()');
  await ask('ui.show(2)');
  await put({ B2: '=Sales!E14+Orders!D2' });
  await at('B2');
  const [x, y] = await ask<[number, number]>(`(() => { const box = ui.view.boxOf({ top: 1, bottom: 1, left: 1, right: 1 }), { left, top } = ui.view.seen.getBoundingClientRect(); return [left + box.x + 20, top + box.y + 8]; })()`);
  await page.mouse.click(x, y, { button: 'right' });
  await fromMenu(flyouts, ['Trace', 'What this formula uses']);
  await check('what is on other sheets is named beside the cell', ['Sales!E14', 'Orders!D2'], away);
  await page.locator('.to-away button').first().click();
  await check('and a press goes there', [0, 'E14', ['Notes!B2']], `[ui.index, app.selected(), ${away}]`);
}
