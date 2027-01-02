import type { Trying } from '../ui.browser.ts';
import { asFiles } from './file.ts';
import { arrows, switches } from './menus.ts';
import { opens } from './opening.ts';
import { traces } from './tracing.ts';
import { turns } from './turning.ts';
import { zooms } from './zooming.ts';

export default async (trying: Trying): Promise<void> => {
  const { page, ask, check, act, press, settle } = trying;
  const { keyboard, mouse } = page, top = page.locator('.to-top'), button = (label: string) => top.getByRole('button', { name: label, exact: true });
  const flyout = page.locator('.to-flyout'), dialog = page.locator('.to-dialog'), tab = (name: string) => page.getByRole('tab', { name, exact: true });
  // The middle of a cell in the window, or a part of it: [0.5, 0] is the middle of its upper edge.
  const placeOf = async (cell: string, [across, down] = [0.5, 0.5]): Promise<[number, number]> => {
    await settle();
    return ask(`(() => { const [, letters, row] = /([A-Z]+)(\\d+)/.exec('${cell}'), column = letters.charCodeAt(0) - 65, box = ui.view.boxOf({ top: row - 1, bottom: row - 1, left: column, right: column }), { left, top } = ui.view.seen.getBoundingClientRect(); return [left + box.x + box.width * ${across}, top + box.y + box.height * ${down}]; })()`);
  };
  const click = async (cell: string, options = {}): Promise<void> => { await mouse.click(...await placeOf(cell), options); };
  const drag = async (from: readonly [number, number], to: readonly [number, number]): Promise<void> => {
    await mouse.move(...from as [number, number]);
    await mouse.down();
    await mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await mouse.move(...to as [number, number], { steps: 4 });
    await mouse.up();
  };
  const select = async (from: string, to: string): Promise<void> => { await drag(await placeOf(from), await placeOf(to)); };

  // ---- writing ----
  await ask('app.blank()');
  await ask('ui.focus()');
  await keyboard.type('12');
  await press('Enter');
  await keyboard.type('30');
  await press('Enter');
  await keyboard.type('=SU');
  await check('functions are offered', 'SUM', `document.querySelector('.to-typing .to-item span')?.textContent`);
  await press('Tab');
  await select('A1', 'A2');
  await check('cells are taken by the pointer', '=SUM(A1:A2', 'ui.input.editing.text');
  await check('and seen in the bar, too', '=SUM(A1:A2', `document.querySelector('.to-bar-text').textContent`);
  await keyboard.type(')');
  await press('Enter');
  await check('the formula is calculated', 42, `app.value('A3')`);
  await click('A1');
  await keyboard.type('13');
  await press('Enter');
  await check('and again when something changes', 43, `app.value('A3')`);
  await press('Control+z');
  await check('undone', 42, `app.value('A3')`);

  await click('A5');
  await keyboard.type('gone');
  await press('Enter');
  await check('the bar is empty for an empty cell', '', `document.querySelector('.to-bar-text').textContent.replace('\u200b', '')`);
  await press('Control+z');

  // ---- the bar ----
  await click('A3');
  await check('the bar has the formula', '=SUM(A1:A2)', `document.querySelector('.to-bar-text').textContent`);
  await page.locator('.to-bar-text').click({ position: { x: 300, y: 12 } });
  await keyboard.type('*2');
  await check('the cell has what is typed there', '=SUM(A1:A2)*2', `document.querySelector('.to-cell')?.textContent`);
  await press('Enter');
  await check('and is changed', 84, `app.value('A3')`);
  const name = page.getByRole('textbox', { name: 'Name of the cells' });
  await name.click();
  await keyboard.type('B2:C4');
  await press('Enter');
  await check('going to cells', 'B2:C4', 'app.selected()');
  await name.click();
  await keyboard.type('Prices');
  await press('Enter');
  await check('giving them a name', [['Prices', 'Sheet1!$B$2:$C$4']], 'ui.document.names.map(({ name, formula }) => [name, formula])');
  await click('A1');
  await name.click();
  await keyboard.type('prices');
  await press('Enter');
  await check('and going there', 'B2:C4', 'app.selected()');

  // ---- how cells look ----
  await ask('app.open()');
  await select('B2', 'C4');
  await check('what they come to is said', 'Sum $36,870', `document.querySelector('.to-below .to-foot').textContent.split('\\u2003')[0]`);
  await button('Bold').click();
  await check('bold', [true, true, undefined], `['B2', 'C4', 'D5'].map((cell) => app.format(cell).font?.bold)`);
  await top.getByRole('button', { name: /Fill color/ }).last().click();
  await flyout.getByRole('menuitemradio', { name: 'Red', exact: true }).click();
  await check('a color', 'FF0000', `app.format('C3').fill.color.rgb`);
  await button('Borders').click();
  await flyout.getByRole('button', { name: 'Outside', exact: true }).click();
  await check('lines around them', ['thin', null], `[app.format('B2').borders?.top?.style, app.format('B3').borders?.top?.style ?? null]`);
  await top.getByRole('combobox', { name: 'Number format' }).click();
  await flyout.getByRole('option', { name: /^Percent 25/ }).click();
  await check('a format for numbers', '0%', `app.format('B2').number`);
  await button('More decimals').click();
  await check('with decimals', '0.0%', `app.format('B2').number`);
  await button('Merge cells').click();
  await check('merged', ['B2:C4'], 'ui.sheet.merges');
  await button('Merge cells').click();
  await check('and not', 0, 'ui.sheet.merges?.length ?? 0');

  // ---- sorting, filtering, finding ----
  await ask('app.open()');
  await tab('Orders').click();
  await check('another sheet', 1, 'ui.index');
  await click('B4');
  await act('sort-up');
  await check('sorted', ['Bench', 'Bench'], `['B2', 'B3'].map(app.value)`);
  await mouse.click(...await placeOf('C1', [0.9, 0.5]));
  await flyout.getByRole('textbox', { name: 'Search' }).fill('Oslo');
  await flyout.getByRole('button', { name: 'Apply' }).click();
  await check('only one shop is shown', ['Oslo'], `[...new Set(Array.from({ length: 60 }, (_, i) => i + 2).filter((row) => !ui.sheet.grid.row(row - 1)?.hidden).map((row) => app.value('C' + row)))]`);
  await act('filter-clear');
  await press('Control+f');
  await page.locator('.to-float input').first().fill('1042');
  await check('found', 1042, 'ui.calculation.value(ui.index, ui.selected.active.row, 0)');
  await press('Escape', 'Escape');

  // ---- sheets ----
  const addSheet = page.getByRole('button', { name: 'Add a sheet' });
  await addSheet.hover();
  await check('the plus has no tip', 0, `document.querySelectorAll('.to-tip').length`);
  await addSheet.click();
  await check('a new sheet', ['Sales', 'Orders', 'Sheet4', 'Notes'], 'app.names()');
  await tab('Sheet4').dblclick();
  await keyboard.type('Plan');
  await press('Enter');
  await check('called something else', ['Sales', 'Orders', 'Plan', 'Notes'], 'app.names()');
  await tab('Plan').click({ button: 'right' });
  await flyout.getByRole('menuitem', { name: 'Duplicate' }).click();
  await check('twice', ['Sales', 'Orders', 'Plan', 'Plan (2)', 'Notes'], 'app.names()');
  await tab('Plan (2)').click({ button: 'right' });
  await flyout.getByRole('menuitem', { name: 'Delete' }).click();
  await check('and once', ['Sales', 'Orders', 'Plan', 'Notes'], 'app.names()');
  const [from, to] = [await tab('Plan').boundingBox(), await tab('Sales').boundingBox()];
  await drag([from!.x + 20, from!.y + 12], [to!.x + 6, to!.y + 12]);
  await check('dragged to the front', ['Plan', 'Sales', 'Orders', 'Notes'], 'app.names()');
  await tab('Orders').click();

  // ---- rows and columns ----
  await tab('Sales').click();
  const edge = await placeOf('B2', [1, 0]), width = await ask<number>('ui.sheet.grid.column(1).width'), heading = 12;
  await drag([edge[0], edge[1] - 20 - heading], [edge[0] + 60, edge[1] - 20 - heading]);
  await check('a column is made wider', true, `ui.sheet.grid.column(1).width > ${width} + 5`);
  await click('A3', { button: 'right' });
  await flyout.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await flyout.getByRole('menuitem', { name: 'Insert rows', exact: true }).click();
  await check('a row more', [null, 'February'], `['A3', 'A4'].map(app.value)`);
  await press('Control+z');
  await check('and gone again', 'February', `app.value('A3')`);

  // ---- a menu and its button are one shape ----
  const radii = (of: string, ...corners: string[]): string => `[${corners.map((corner) => `getComputedStyle(document.querySelector('${of}')).border${corner}Radius`).join()}]`, row = flyout.getByRole('menuitem', { name: 'Rows and columns' });
  await button('Undo').hover();
  await check('Undo still shows its shortcut', true, `!!document.querySelector('.to-tip kbd')`);
  await button('More').hover();
  await check('the ellipsis has no tip', 0, `document.querySelectorAll('.to-tip').length`);
  await button('More').click();
  await check('a button is square where its menu hangs from it', ['0px', '0px', '7px'], radii('[data-joined="0"]', 'BottomLeft', 'BottomRight', 'TopLeft'));
  await check('the menu too, and round elsewhere', ['0px', '8px', '8px'], radii('.to-flyout', 'TopLeft', 'TopRight', 'BottomLeft'));
  await check('and the corner between them curves in', ['top right'], `[...document.querySelectorAll('.to-curve')].map((curve) => curve.style.getPropertyValue('--around'))`);
  await row.hover();
  await check('a row is square where a menu goes on from it', ['0px', '0px', '4px'], radii('[data-joined="1"]', 'TopRight', 'BottomRight', 'TopLeft'));
  await press('Escape');
  await press('Escape');
  await check('and is what it was once that is closed', [0, 0], `['.to-curve', '[data-square]'].map((of) => document.querySelectorAll(of).length)`);
  await page.setViewportSize({ width: 330, height: 780 });
  await button('More').focus();
  await press('End');
  await check('More stays at the left while the toolbar scrolls', true, `(() => {
    const row = document.querySelector('.to-top .to-row');
    return row.scrollLeft > 0 && row.firstElementChild.getBoundingClientRect().left === row.getBoundingClientRect().left;
  })()`);
  await press('Home', 'ArrowRight');
  await check('the next button is clear of More', true, `document.activeElement.getBoundingClientRect().left > document.querySelector('.to-top [aria-label="More"]').getBoundingClientRect().right`);
  await button('More').click();
  await row.hover();
  await page.waitForTimeout(100);
  await check('in a narrow window nothing opens over what the pointer is on', 1, `document.querySelectorAll('.to-flyout').length`);
  await row.click();
  await check('until that is pressed', 2, `document.querySelectorAll('.to-flyout').length`);
  await press('Escape');
  await press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });

  // ---- scrolling ----
  await page.mouse.move(400, 400);
  await mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  await check('scrolled, and it stays there', true, 'ui.view.window.panes.at(-1).cells.top > 20');
  await press('ArrowDown');
  await check('until somebody goes on where they were', true, 'ui.view.window.panes.at(-1).cells.top < 20');
  await press('Control+Home');

  // By its bar, which must not get smaller in the hand of whoever drags it. (A phone's has no room of its own, and nobody drags it.)
  const bar = await ask<{ x: number; top: number; bottom: number; width: number }>(`(({ right, top, bottom }, width) => ({ x: right - width / 2, top, bottom, width }))(ui.view.scroller.getBoundingClientRect(), ui.view.scroller.offsetWidth - ui.view.scroller.clientWidth)`);
  if (bar.width) {
    const long = 'ui.view.scroller.scrollHeight', before = await ask<number>(long), seen: unknown[] = [];
    await mouse.move(bar.x, bar.top + 24);
    await mouse.down();
    for (let y = bar.top + 24; y < bar.bottom + 60; y += 40) {
      await mouse.move(bar.x, y);
      await settle();
      seen.push(await ask(long));
    }
    await check('the sheet is as long as before while its bar is dragged', [before], JSON.stringify([...new Set(seen)]));
    await check('down to the end of it', true, 'ui.view.scroller.scrollTop + ui.view.scroller.clientHeight >= ui.view.scroller.scrollHeight - 1');
    await mouse.up();
    await mouse.move(400, 400);
    await check('and there is more once it is let go of', true, `${long} > ${before}`);
    await press('Control+Home');
    await check('the keys go on where they were', 0, 'ui.view.scroller.scrollTop');
  }

  // ---- the clipboard ----
  await select('A2', 'B3');
  await press('Control+c');
  await click('A20');
  await press('Control+v');
  await check('copied', ['January', 4200, 'February', 4510], `['A20', 'B20', 'A21', 'B21'].map(app.value)`);
  await click('E2');
  await press('Control+c');
  await click('E20');
  await act('paste-special');
  await flyout.getByRole('menuitem', { name: 'Values', exact: true }).click();
  await check('only the value', [13400, null], `[app.value('E20'), app.formula('E20')]`);

  await select('B2', 'B3');
  await page.locator('.to-foot button').filter({ hasText: 'Sum' }).click();
  await flyout.getByRole('menuitem', { name: /^Sum/ }).click();
  await check('the sum is copied', 'Copied', `document.querySelector('.to-toast')?.textContent`);
  await click('G20');
  await press('Control+v');
  await check('and pasted', 8710, `app.value('G20')`);

  // ---- charts, comments, rules ----
  await select('A1', 'B5');
  await button('Insert').click();          // where there is no room for all of it
  await flyout.getByRole('button', { name: 'Chart', exact: true }).click();
  await flyout.getByRole('button', { name: /^Columns?/ }).first().click();
  await check('a chart of the cells', 2, 'ui.sheet.drawings.length');
  await press('Delete');
  await check('deleted', 1, 'ui.sheet.drawings.length');
  await click('B3');
  await button('Insert').click();
  await flyout.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.getByRole('textbox', { name: 'Comment on B3' }).fill('Really?');
  await press('Enter');
  await check('a comment', ['B3', 'Ada'], '(ui.sheet.comments ?? []).flatMap(({ cell, author }) => [cell, ui.document.people[author]])');
  await ask(`ui.shell.closeSide('comments')`);
  await click('A25');
  await act('validation');
  await dialog.getByLabel('Values, or the cells with them').fill('Yes, No');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await check('a cell with a list', '"Yes,No"', 'ui.sheet.validations?.[0]?.formulas[0] ?? null');
  await keyboard.type('Maybe');
  await press('Enter');
  await check('takes nothing else', true, 'ui.input.editing?.problem !== undefined');
  await press('Escape');
  await press('Alt+ArrowDown');
  await mouse.click(...await placeOf('A25', [1.06, 0.5]));
  await flyout.getByRole('option', { name: 'No', exact: true }).click();
  await check('and one of these', 'No', `app.value('A25')`);

  await click('B6');
  await keyboard.type('=1+2');
  await act('fit-columns');
  await check('what is written is entered before anything else is done', [3, false], `[app.value('B6'), ui.input.editing !== undefined]`);
  await click('A22');
  await press('Control+k');
  await dialog.getByRole('textbox').first().fill('tensor.works');
  await press('Enter');
  await check('a link', 1, 'ui.sheet.links.length');

  // ---- tables, pivot tables ----
  await tab('Orders').click();
  await click('B3');
  await check('a table has tools of its own', true, `[...document.querySelectorAll('.to-top [role=group], .to-top .to-bar')].some((bar) => bar.getAttribute('aria-label') === 'Table')`);
  await act('pivot');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await check('a pivot table on a sheet of its own', [1, 5], '[ui.sheet.pivots.length, app.names().length]');
  await tab('Sales').click();

  // ---- what may not be changed ----
  await act('protect');
  await dialog.getByRole('button', { name: 'Protect' }).click();
  await click('B4');
  await keyboard.type('5');
  await press('Enter');
  await check('a protected sheet stays as it is', 4820, `app.value('B4')`);
  await act('protect');
  await click('B4');
  await keyboard.type('5');
  await press('Enter');
  await check('until it is opened', 5, `app.value('B4')`);
  await arrows(trying);
  await act('gridlines');
  await switches(trying, async () => {
    await page.locator('.to-top').getByRole('button', { name: 'More', exact: true }).click();
    await page.locator('.to-flyout').getByRole('menuitem', { name: 'View', exact: true }).hover();
    await page.locator('.to-flyout').nth(1).waitFor();
  }, ['headings', 'Headings'], ['zeros', 'Zeros']);
  await act('gridlines');
  await opens(trying);
  await traces(trying);
  await asFiles(trying, 'Spreadsheet', [['PDF', 'pdf'], ['Excel', 'xlsx'], ['OpenDocument', 'ods']]);
  await ask('app.open(undefined, { readOnly: true })');
  await click('B4');
  await keyboard.type('5');
  await press('Enter');
  await check('nor does one that is only to be read', 4820, `app.value('B4')`);
  await turns(trying, 'sheets', ['benches, norwich OSLO', 20]);
  await check('a found cell stands out', [1, 0], '(ui.found = [{ sheet: 0, row: 1, column: 0 }, { sheet: 1, row: 1, column: 0 }], [ui.foundHere.length, ui.foundHere[0].left])');
  await ask('void (ui.found = [])');
  await click('B4');
  await keyboard.type('77');
  await ask('void (ui.isReadOnly = true)');
  await check('what was being typed is entered', 77, `app.value('B4')`);
  await press('Control+z');
  await keyboard.type('6');
  await press('Enter');
  await check('and nothing is changed from then on, nor undone', 77, `app.value('B4')`);
  await ask('ui.input.select({ drawings: [{ path: ["sheets", 0, "drawings", 0, "drawing"] }] })');
  await check('no drawing is taken by anything', 0, `ui.view.over.look().over.length`);
  await ask('void (ui.isReadOnly = false)');
  await ask('ui.focus()');
  await press('Escape', 'Control+z');
  await check('until it may be changed again', 4820, `app.value('B4')`);
  await zooms(trying, (options) => ask(`app.open(undefined, ${options})`), { hasPages: false });

  // ---- two people ----
  await page.setViewportSize({ width: 1440, height: 800 });
  await ask('app.together()');
  await ask('ui.focus()');
  await ask('ui.goTo(0, "B4:C5")');
  await check('the cells that one has selected are framed for the other', ['Ada i span'], `[...document.querySelectorAll('#Bo .to-others [role=img]')].map((one) => [one.getAttribute('aria-label'), ...[...one.children].map(({ tagName }) => tagName.toLowerCase())].join(' '))`);
  await ask('ui.goTo(0, "B4")');
  await keyboard.type('41');
  await press('Enter');
  await check('what one enters is there for the other', 41, 'app.both[1].document.sheets[0].grid.cell(3, 1).value');
  await ask('ui.show(1)');
  await ask('ui.focus()');
  await settle();
  await ask('void (ui.view.scroll = { row: 21, column: 1 })');
  await check('the other goes to the same sheet, and as far down', [1, 21, 1], '[app.both[1].index, app.both[1].view.scroll.row, app.both[1].view.scroll.column]');
  await ask('app.together("1fr 420px")');
  await ask('ui.zoom.set(1)');
  await ask('void (ui.view.scroll = { row: 5, column: 0 })');
  await check('and sees all that is seen, smaller if there is less room', [true, 5], '[app.both[1].zoom.now < 0.7, app.both[1].view.scroll.row]');
};
