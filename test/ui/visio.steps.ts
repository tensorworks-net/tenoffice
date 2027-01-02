import type { Trying } from '../ui.browser.ts';
import { asFiles } from './file.ts';
import { arrows } from './menus.ts';
import { opens } from './opening.ts';
import { turns } from './turning.ts';
import { zooms } from './zooming.ts';

type Place = readonly [x: number, y: number];

export default async (trying: Trying): Promise<void> => {
  const { page, browser, ask, check, act, press, settle } = trying;
  const { keyboard, mouse } = page, top = page.locator('.to-top'), button = (label: string) => top.getByRole('button', { name: label, exact: true });
  const flyout = page.locator('.to-flyout').last(), dialog = page.locator('dialog'), tabs = page.locator('.to-tab');
  const at = async ([x, y]: Place): Promise<Place> => { await settle(); return await ask(`app.place(${x}, ${y})`); };
  const click = async (place: Place, { button: which = 'left', held }: { readonly button?: 'left' | 'right'; readonly held?: 'Shift' } = {}): Promise<void> => {
    const to = await at(place);
    if (held) await keyboard.down(held);
    await mouse.click(...to, { button: which });
    if (held) await keyboard.up(held);
    await settle();
  };
  const hold = async (from: Place, to: Place): Promise<void> => {
    const [a, b] = await at(from), [c, d] = await at(to);
    await mouse.move(a, b);
    await mouse.down();
    await mouse.move((a + c) / 2, (b + d) / 2, { steps: 3 });
    await mouse.move(c, d, { steps: 3 });
    await settle();
  };
  const drag = async (from: Place, to: Place): Promise<void> => { await hold(from, to); await mouse.up(); await settle(); };
  const rows = 'app.shapes().length', rounded = (what: string): string => `${what}.map((one) => Math.round(one))`;
  // The pointer is at whole pixels, which are more than a point where a page is seen smaller
  const near = (what: string, wanted: readonly number[]): string => `((is) => [${wanted.join(', ')}].every((one, i) => Math.abs(one - is[i]) < 2) || is)(${what})`;

  // ---- shapes, and what is written in them ----
  await button('Rectangle').click();
  await drag([540, 300], [684, 372]);
  await keyboard.type('Pack it');
  await press('Escape');
  await check('a shape as large as it was dragged, with what was typed', ['Pack it', true, 'shapes 8'], `[app.texts()[8], ${near('app.frames()[8]', [540, 300, 144, 72])}, app.chosen()]`);
  await button('Ellipse').click();
  await click([612, 450]);
  await check('one that is only put down is of the usual size, and in the middle of that', [612, 450], '((box) => [Math.round(box[0] + box[2] / 2), Math.round(box[1] + box[3] / 2)])(app.frames()[9])');
  await press('Control+z');
  await check('undone', 9, rows);
  await button('Arrow').click();
  await drag([612, 330], [612, 96]);
  await check('an arrow holds on to both', [10, 2], '[app.shapes().length, ui.sheet.connects.filter(({ from }) => from === app.shapes()[9].id).length]');
  const before = await ask<number[]>('app.frames()[9]');
  await press('Escape');
  await drag([560, 336], [460, 436]);
  await check('and goes along with one of them', [true, true], `[${near('app.frames()[8]', [440, 400, 144, 72])}, JSON.stringify(app.frames()[9]) !== '${JSON.stringify(before)}']`);
  const [left] = await ask<number[]>('app.frames()[8]');
  await press('ArrowRight');
  await check('a little, with the arrows', true, `((by) => by > 0 && by < 10)(app.frames()[8][0] - ${left!})`);

  // ---- how it looks ----
  await button('Fill').click();
  await flyout.getByRole('menuitemradio').nth(6).click();
  await check('a fill of the theme', true, `/^THEMEVAL|^THEMEGUARD|^#|THEME/.test(String(app.shapes()[8].cells.FillForegnd?.formula ?? app.shapes()[8].cells.FillForegnd?.value))`);
  await press('Escape');
  await click([500, 436]);
  await button('Text style').click();
  await flyout.getByRole('button', { name: 'Bold', exact: true }).click();
  await check('bold, from what folds away', true, `JSON.stringify([app.shapes()[8].text, app.shapes()[8].sections]).includes('"bold":true')`);
  await press('Escape');
  await click([500, 436]);
  await click([132, 96], { button: 'right' });
  await flyout.getByRole('menuitem', { name: 'Change shape' }).hover();
  await page.locator('.to-otherwise .to-other[aria-label="Hexagon"]').click();
  await check('another shape in its place, with its text and its lines', ['Order comes in', [60, 60, 144, 72], 'Hexagon', 1], `[app.texts()[0], ${rounded('app.frames()[0]')}, ui.document.masters.find(({ id }) => id === app.shapes()[0].master)?.name, ui.sheet.connects.filter(({ to }) => to === app.shapes()[0].id).length]`);

  // ---- several of them ----
  await click([600, 96]);
  await click([500, 436], { held: 'Shift' });
  await check('one more with Shift', 'shapes 2,8', 'app.chosen()');
  await button('Align left').click();
  await check('in line', true, 'Math.abs(app.frames()[2][0] - app.frames()[8][0]) < 0.5');
  await press('Control+g');
  await check('as one', [9, 'group'], `[${rows}, ui.picked[0].shape.type]`);
  await press('Control+Shift+g');
  await check('and on their own again', 10, rows);
  await press('Escape', 'Control+a', 'Delete');
  await check('all of it gone', 0, rows);
  await press('Control+z');
  await check('and back', 10, rows);

  // ---- operations on the selected paths ----
  await ask('app.open(app.chain())');
  await act('select-all');
  await act('merge');
  await flyout.getByRole('menuitem', { name: 'Join paths' }).click();
  await check('join the two lines at their common end', [1, 5], `[${rows}, Object.keys(app.shapes()[0].sections.Geometry1.rows).length]`);
  await press('Control+z');
  await check('undo the join', 2, rows);
  await ask('app.open()');
  await click([600, 96]);
  await act('merge');
  await flyout.getByRole('menuitem', { name: 'Lines beside the outline…' }).click();
  await dialog.getByLabel('Distance').fill('0.1');
  await press('Enter');
  await check('a line on either side of the outline', [10, 2], `[${rows}, ui.picked.length]`);
  await press('Control+a');
  await act('merge');
  await flyout.getByRole('menuitem', { name: 'Cut where lines meet' }).click();
  await check('cut where they meet', true, `${rows} > 10`);
  await press('Control+z', 'Control+z');
  await check('undo both', 8, rows);

  // ---- boxes that hold others, and what is known of a shape ----
  await ask('app.open()');
  await click([600, 96]);
  await act('containers');
  await flyout.getByRole('menuitem', { name: 'Container around it' }).click();
  await keyboard.type('Shipping');
  await press('Escape');
  await check('a container with its heading', true, `app.shapes().some((shape) => JSON.stringify(shape.text ?? shape.shapes?.map(({ text }) => text)).includes('Shipping'))`);
  await ask('app.open()');
  await click([600, 96]);
  await act('data-panel');
  await check('a panel beside it', ['Shape data'], `[...document.querySelectorAll('.to-side')].map((side) => side.getAttribute('aria-label'))`);
  await act('data-panel');
  await act('layers-panel');
  await check('one after the other', ['Layers'], `[...document.querySelectorAll('.to-side')].map((side) => side.getAttribute('aria-label'))`);
  await page.getByRole('button', { name: 'Add a layer' }).click();
  await dialog.getByLabel('Name').fill('Revision');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const layerMenu = page.getByRole('button', { name: 'More for Revision' });
  await layerMenu.click();
  await flyout.getByRole('menuitemcheckbox', { name: 'Snap to shapes' }).click();
  await layerMenu.click();
  await flyout.getByRole('menuitemcheckbox', { name: 'Glue to shapes' }).click();
  await layerMenu.click();
  await flyout.getByRole('menuitem', { name: 'Layer color' }).click();
  await dialog.getByText('Original shape colors').click();
  await flyout.getByRole('menuitemradio', { name: 'Dark red', exact: true }).click();
  await dialog.getByLabel('Transparency').fill('40');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await check('layer color, transparency and target settings', ['#c00000', 0.4, false, false], `ui.layers.filter(x => x.name === 'Revision').flatMap(x => [x.color.toLowerCase(), x.transparency, x.snap, x.glue])`);
  await press('Control+z');
  await check('both layer appearance settings undo together', true, `ui.layers.some(x => x.name === 'Revision' && !x.color && !x.transparency)`);
  const lockLayer = page.getByRole('button', { name: 'Lock Revision', exact: true });
  await lockLayer.click();
  await act('select-all');
  await check('locked layers stay out of Select All', 'shapes 0,1,3,4,5,6,7', 'app.chosen()');
  await lockLayer.click();
  await layerMenu.click();
  await flyout.getByRole('menuitem', { name: 'Delete layer' }).click();
  await dialog.getByLabel('Also delete shapes assigned only to this layer').check();
  await dialog.getByRole('button', { name: 'Delete layer' }).click();
  await check('remove both the layer and its exclusive shape', [0, 7, false], `[ui.layers.length, app.shapes().length, app.texts().includes('Send it')]`);
  await press('Control+z');
  await check('the layer, shape and connections return in one undo', [1, 8, 8], '[ui.layers.length, app.shapes().length, ui.sheet.connects.length]');
  await act('layers-panel');
  await ask('app.open()');

  // ---- the libraries ----
  await button('More shapes').click();
  await page.getByPlaceholder('Search shapes').fill('server');
  await page.locator('.to-master').first().waitFor();
  const [tile] = await ask<readonly Place[]>(`[...document.querySelectorAll('.to-master')].slice(0, 1).map((one) => { const { left, top, width } = one.getBoundingClientRect(); return [left + width / 2, top + 20]; })`), [x, y] = await at([400, 480]);
  await mouse.move(...tile!);
  await mouse.down();
  await mouse.move(x, y, { steps: 6 });
  await mouse.up();
  await check('a ready shape where it was let go of, and its master with the drawing', [9, 1, true], `[${rows}, ui.document.masters.length, Math.abs(app.frames()[8][0] + app.frames()[8][2] / 2 - 400) < 8]`);
  await page.getByRole('button', { name: 'Close shapes' }).click();
  await act('keep-shape');
  await dialog.locator('input').fill('Our server');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await check('one of our own', [2, 'Our server'], '[ui.document.masters.length, ui.document.masters[1].name]');
  await page.getByRole('button', { name: 'Close shapes' }).click();

  // A menu row groups child commands even when its own Action cell is empty.
  await ask(`(() => {
    const document = app.pair(), shape = document.pages[0].shapes[0];
    shape.sections = { ...shape.sections, Actions: { rows: {
      Size: { cells: { Menu: { value: 'Box size' } } },
      Small: { cells: { Menu: { value: 'Small box' }, FlyoutChild: { value: 1 }, Action: { formula: 'SETF(GetRef(Width),2)' } } },
    } } };
    return app.open(document);
  })()`);
  await click([210, 210]);
  await act('options');
  await flyout.getByRole('menuitem', { name: 'Box size' }).hover();
  await flyout.getByRole('menuitemcheckbox', { name: 'Small box' }).click();
  await check('a child command changes the selected shape', 144, 'app.frames()[0][2]');

  // The shortcut menu and the default action can lead to different pages.
  await ask(`(() => {
    const document = app.pair(), first = document.pages[0], shape = first.shapes[0];
    shape.sections = { ...shape.sections, Hyperlink: { rows: {
      Main: { cells: { Description: { value: 'Back to start' }, SubAddress: { value: first.name }, SortKey: { value: '10' } } },
      Hidden: { cells: { Description: { value: 'Hidden link' }, SubAddress: { value: 'Destination/Sea' }, Default: { value: 1 }, Invisible: { value: 1 } } },
      Other: { cells: { Description: { value: 'More notes' }, SubAddress: { value: 'Notes' }, SortKey: { value: '2' } } },
    } } };
    document.pages = [first, { ...first, id: '9', name: 'Map', universalName: 'Destination', shapes: [{ ...first.shapes[1], name: 'Sea' }] },
      { ...first, id: '10', name: 'Notes', shapes: [] }];
    return app.open(document);
  })()`);
  await keyboard.down('Control');
  await click([210, 210]);
  await keyboard.up('Control');
  await check('a Ctrl-click follows the default link to a shape on the renamed page', 1, 'ui.index');
  await tabs.nth(0).click();
  await click([210, 210], { button: 'right' });
  await check('the menu shows visible hyperlinks by sort key', ['More notes', 'Back to start'], `[...document.querySelectorAll('.to-flyout [role=menuitem]')].map(x => x.textContent.trim()).filter(t => ['More notes', 'Back to start', 'Hidden link'].includes(t))`);
  await flyout.getByRole('menuitem', { name: 'More notes' }).click();
  await check('the chosen hyperlink opens its own page', 2, 'ui.index');

  // ---- all at once ----
  await ask('app.open()');
  await act('theme');
  await flyout.getByRole('group', { name: 'Themes' }).getByRole('menuitemradio').nth(2).click();
  await check('a theme, and the panel stays for the next one', true, `document.querySelector('.to-themes') !== null && ui.document.themeParts.length > 0`);
  await press('Escape');
  await act('tidy');
  await flyout.getByRole('menuitem', { name: 'Top to bottom', exact: true }).click();
  await check('laid out from the top to the bottom', true, 'app.frames()[0][1] + app.frames()[0][3] < app.frames()[1][1] && app.frames()[1][1] + app.frames()[1][3] < app.frames()[2][1]');
  await ask('app.open()');
  await act('find');
  await page.getByRole('textbox', { name: 'Find' }).fill('counter');
  await press('Enter');
  await check('found on another page', 1, 'ui.index');
  await press('Escape');

  // ---- pages ----
  await ask('app.open()');
  await act('page-setup');
  await dialog.getByLabel('Which line jumps').selectOption('lower');
  await dialog.getByLabel('Jump style').selectOption('fiveSides');
  await dialog.getByLabel('Horizontal jumps').selectOption('down');
  await dialog.getByLabel('Vertical jumps').selectOption('right');
  await dialog.getByLabel('Horizontal size').fill('150');
  await dialog.getByLabel('Vertical size').fill('0');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  const jumps = "['LineJumpCode','LineJumpStyle','PageLineJumpDirX','PageLineJumpDirY','LineJumpFactorX','LineJumpFactorY'].map(k => ui.sheet.sheet.cells[k]?.value)";
  await check('which line jumps, its style, directions and independent sizes', [5, 7, 2, 2, 1.5, 0], jumps);
  await click([250, 96]);
  await act('connectors');
  await flyout.getByRole('menuitem', { name: 'Line jumps' }).hover();
  await flyout.getByRole('menuitemradio', { name: 'Other line jumps' }).click();
  await check('one connector can override the page', 3, 'app.shapes()[4].cells.ConLineJumpCode?.value');
  await press('Control+z');
  await check('undo the override and keep the page settings', [5, 7, 2, 2, 1.5, 0], jumps);
  await check('the line uses the page rule again', 0, 'app.shapes()[4].cells.ConLineJumpCode?.value ?? 0');
  await ask('app.open()');
  const addPage = page.getByRole('button', { name: 'Add a page' });
  await addPage.hover();
  await check('the plus has no tip', 0, `document.querySelectorAll('.to-tip').length`);
  await addPage.click();
  await check('a page more, which is seen', [3, 1, 0], `[ui.document.pages.length, ui.index, ${rows}]`);
  await tabs.nth(1).dblclick();
  await keyboard.type('Notes');
  await press('Enter');
  await check('with a name', 'Notes', 'ui.document.pages[1].name');
  await button('Rectangle').click();
  await click([300, 300]);
  await press('Escape');
  const size = await ask<number[]>('[ui.view.size.width, ui.view.size.height]'), [, seenAt] = await ask<readonly (readonly number[])[]>('[ui.view.placeOf([0, 0]), app.place(300, 300)]');
  await drag([300, 300], [size[0]! + 40, 300]);
  await check('it grows where something is put beside it', [Math.round(size[0]! * 2), Math.round(size[1]!)], '[ui.view.size.width, ui.view.size.height].map(Math.round)');
  await check('and is seen as it was', true, `Math.hypot(app.place(300, 300)[0] - ${seenAt![0]}, app.place(300, 300)[1] - ${seenAt![1]}) < 2`);
  await press('Delete');
  await check('Auto Size drops the empty sheet after deletion', [0, Math.round(size[0]!)], `[${rows}, Math.round(ui.view.size.width)]`);
  await press('Control+z');
  await check('undo restores the shape and the sheet together', [1, Math.round(size[0]! * 2)], `[${rows}, Math.round(ui.view.size.width)]`);
  await tabs.nth(0).click();
  await check('back to the first', [0, 8], `[ui.index, ${rows}]`);

  await arrows(trying);
  await opens(trying);
  await asFiles(trying, 'Drawing', [['PDF', 'pdf'], ['Visio', 'vsdx'], ['Excalidraw', 'excalidraw'], ['This page as a picture', 'png', 'picture'], ['This page as a vector picture', 'svg']]);

  // Ruler lines stay in page coordinates through panning, zooming and XML saves.
  await ask('app.open(app.pair())');
  await act('rulers');
  await settle();
  const ruler = page.getByRole('button', { name: 'Add horizontal guide' }), bar = (await ruler.boundingBox())!;
  const across = await at([480, 350]);
  await mouse.move(across[0], bar.y + bar.height / 2);
  await mouse.down();
  await mouse.move(...across, { steps: 6 });
  await mouse.up();
  await settle();
  await check('a ruler makes a saved horizontal guide', ['horizontal', true], `[(await app.guides())[0]?.[0], ${near('(await app.guides("vsdx"))[0]?.slice(1) ?? []', [480, 350])}]`);
  await drag([480, 350], [530, 400]);
  await check('only the perpendicular coordinate moves', true, near('(await app.guides("vdx"))[0].slice(1)', [480, 400]));
  const horizontal = page.getByRole('button', { name: /^Horizontal guide / });
  await horizontal.focus();
  await press('Shift+ArrowUp');
  await check('a selected guide can be nudged with the keyboard', true, near('(await app.guides())[0].slice(1)', [480, 390]));
  await press('Delete');
  await check('remove a guide without touching the shapes', [2, 0], `[${rows}, (await app.guides()).length]`);
  await press('Control+z');
  await check('restore a guide', 1, '(await app.guides()).length');
  await ask('(ui.zoom.set(1.1), ui.view.pan(22, -32))');
  await settle();
  const restored = (await horizontal.boundingBox())!, afterZoom = await at([480, 390]);
  await check('a guide stays over its place after a zoom and pan', true, `Math.abs(${restored.y + restored.height / 2} - ${afterZoom[1]}) < 3`);
  await page.getByRole('button', { name: 'Add guide point' }).focus();
  await press('Enter');
  await check('the ruler corner can insert a guide point by keyboard', ['point', 'horizontal'], '(await app.guides("vsdx")).map(one => one[0])');
  await act('guides');
  await check('hiding guides leaves the saved shapes intact', [0, 2], `[document.querySelectorAll('.to-guide').length, (await app.guides()).length]`);

  // ---- a sketch: letters choose what to draw with, and there is little else ----
  await ask('app.sketch()');
  await check('neither pages nor libraries', [0, 0], `[document.querySelectorAll('.to-tab').length, document.querySelectorAll('[aria-label="More shapes"]').length].map((count, i, all) => [...document.querySelectorAll(i ? '[aria-label="More shapes"]' : '.to-tab')].filter((one) => one.offsetParent).length)`);
  await ask('ui.focus()');
  await press('r');
  await drag([-200, -100], [-60, -20]);
  await press('o');
  await drag([60, -100], [200, -20]);
  await press('a');
  await drag([-130, -60], [130, -60]);
  await check('two shapes and an arrow that holds on to them', [3, 2], `[${rows}, ui.sheet.connects.length]`);
  await press('Escape', 'v');
  await drag([-130, -60], [-130, 60]);
  await check('a hollow shape is taken by its inside', true, near('app.frames()[0]', [-200, 20]));
  await press('p');
  await drag([0, 80], [120, 160]);
  await check('by hand', 4, rows);
  await press('Escape', 'e');
  await drag([60, 60], [60, 160]);
  await check('and rubbed out', 3, rows);
  await press('Escape', 't');
  await click([0, 200]);
  await keyboard.type('Written');
  await press('Escape');
  await check('a text', 'Written', 'app.texts()[3]');
  await check('all as Excalidraw has it', ['rectangle', 'ellipse', 'arrow', 'text'], 'JSON.parse(await app.excalidraw()).elements.map(({ type }) => type)');
  await act('import-mermaid');
  await dialog.locator('textarea').fill('flowchart TD\n  A[One] --> B{Two}');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await check('a flowchart, beside what is there', [7, true], `[${rows}, app.frames().slice(4, 6).every(([left]) => left > 200)]`);

  // The board's saved defaults also apply when the toolbar supplies the shape.
  await ask(`app.file(btoa(JSON.stringify({ type: 'excalidraw', version: 2, elements: [], files: {}, appState: {
    currentItemRoundness: 'round', currentItemArrowType: 'sharp', currentItemStrokeWidth: 3, currentItemFontSize: 32, currentItemStrokeColor: '#e03131'
  } })))`);
  await ask('ui.focus()');
  await press('r');
  await drag([-180, -100], [-60, -40]);
  await press('l');
  await drag([40, -100], [160, -40]);
  await press('a');
  await drag([-180, 10], [-60, 70]);
  await press('t');
  await click([40, 10]);
  await keyboard.type('Ink');
  await press('Escape');
  await check('board tools preserve the saved stroke, text size and independent arrow corners', [
    ['rectangle', '#e03131', 3, 3], ['line', '#e03131', 3, 2], ['arrow', '#e03131', 3, null], ['text', '#e03131', 32, null],
  ], 'JSON.parse(await app.excalidraw()).elements.map(e => [e.type, e.strokeColor, e.type === "text" ? e.fontSize : e.strokeWidth, e.roundness?.type ?? null])');

  // ---- two people ----
  await ask('app.together()');
  await ask('ui.focus()');
  await press('r');
  await drag([-150, -60], [-10, 20]);
  await press('Enter');                    // letters are for the tools of a sketch
  await keyboard.type('Ours');
  await check('what one draws and writes is there for the other', ['Ours'], 'app.texts(app.both[1])');
  await check('who is said to be writing', ['Ada is typing'], `[...document.querySelectorAll('#Bo .to-others [role=img]')].map((one) => one.getAttribute('aria-label'))`);
  await press('Escape');
  const framed = `parseFloat(document.querySelector('#Bo .to-others i').style.left)`, stood = await ask<number>(framed);
  await hold([-80, -45], [0, -45]);
  await check('and what is dragged goes along before it is let go of', true, `Math.abs(${framed} - ${stood} - ${80 * 96 / 72}) < 3`);
  await mouse.up();

  await ask('void (ui.onPlace = () => { app.both[1].goToPlace(JSON.parse(JSON.stringify(ui.place))); })');
  await ask('(ui.zoom.set(2), ui.view.show({ x: 300, y: 200, width: 10, height: 10 }))');
  await check('and the other sees the part that the first looks at', true, '((one, two) => two.x <= one.x + 2 && two.y <= one.y + 2 && two.x + two.width >= one.x + one.width - 2 && two.y + two.height >= one.y + one.height - 2 && two.width < one.width * 1.3)(ui.place, app.both[1].place)');

  // ---- fingers, which only one of the browsers can be told of ----
  if (browser === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: readonly Place[]): Promise<void> => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([left, down], id) => ({ x: left, y: down, id })) }); };
    const tap = async (place: Place): Promise<void> => { await touch('touchStart', place); await touch('touchEnd'); await page.waitForTimeout(400); };
    const slide = async ([a, b]: Place, [c, d]: Place): Promise<void> => {
      await touch('touchStart', [a, b]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', [a + ((c - a) * i) / 8, b + ((d - b) * i) / 8]);
      await touch('touchEnd');
      await page.waitForTimeout(900);      // it glides on
    };
    await page.setViewportSize({ width: 400, height: 760 });
    await ask('app.sketch()');
    const middleOf = async (label: string): Promise<Place> => { const { x: left, y: down, width, height } = (await page.getByRole('button', { name: label, exact: true }).boundingBox())!; return [left + width / 2, down + height / 2]; };
    await tap(await middleOf('Shapes'));
    await tap(await middleOf('Rectangle'));
    await check('what is chosen behind a button is not drawn there at once', 0, rows);
    await tap([200, 400]);
    await check('but where a finger comes down next', [200, 400], '((box) => app.place(box[0] + box[2] / 2, box[1] + box[3] / 2).map(Math.round))(app.frames()[0])');
    await ask('void ui.input.select({ shapes: [] })');
    const corner = await ask<number[]>('app.place(0, 0)');
    await tap([200, 400]);
    await slide([200, 400], [260, 460]);
    await check('a finger takes what is selected along, and not the page', [[260, 460], corner], '[((box) => app.place(box[0] + box[2] / 2, box[1] + box[3] / 2).map(Math.round))(app.frames()[0]), app.place(0, 0)]');
    await slide([100, 650], [60, 600]);
    await check('and the page where there is nothing', true, `app.place(0, 0)[0] < ${corner[0]! - 20}`);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  // ---- nobody who may change it ----
  await ask('app.open(undefined, { readOnly: true, page: 2 })');
  await check('it is opened at a page', [2, 1], '[ui.page, ui.index]');
  await ask('void (ui.isReadOnly = false)');
  await check('it is below the toolbars once it may be changed', true, "ui.view.placeOf([0, 0])[1] >= document.querySelector('.to-top').offsetHeight");
  await ask('void (ui.isReadOnly = true)');
  await press('Control+a', 'Delete');
  await check('nothing is deleted when it is only to be read', 1, rows);
  await ask('ui.go(0)');
  await turns(trying, 'drawings', ['order comes', 2]);

  // ---- how large it is seen, on a desk that is moved about ----
  await ask('app.open()');
  await act('zoom-width');
  await page.locator('.to-said > *').waitFor({ state: 'attached' });
  await page.setViewportSize({ width: 1000, height: 480 });
  await settle();
  await check('the screen reader layer follows the paper on resize without widening the viewport', true, `(() => {
    const text = document.querySelector('.to-said > *').getBoundingClientRect(), sheet = document.querySelector('.to-paper').getBoundingClientRect(), view = document.querySelector('.to-view');
    return view.scrollWidth === view.clientWidth && ['width','height','x','y'].every((key) => Math.abs(text[key] - sheet[key]) < 1);
  })()`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await zooms(trying, (options) => ask(`app.open(undefined, ${options})`));
  await ask('app.open()');
  const seen = `(({ x, y }) => [Math.round(x), Math.round(y)])(document.querySelector('.to-paper').getBoundingClientRect())`, placed = await ask(seen);
  await ask('void ui.view.pan(150, 90)');
  await settle();
  await check('a page that was moved away is not as it fits', false, 'ui.zoom.state.fits.page');
  await act('zoom-page');
  await check('and is put back though it gets no larger', [placed, true], `[${seen}, ui.zoom.state.fits.page]`);
  await act('zoom-width');
  await ask('void ui.view.pan(40, -20)');
  await settle();
  const down = `Math.round(ui.view.middle[1])`, middle = await ask(down);
  await page.setViewportSize({ width: 1100, height: 800 });
  await settle();
  await check('one as wide as the window stays at what is read of it when that changes', [true, true, true], `[ui.zoom.wish === 'width', Math.abs(${down} - ${middle}) <= 1, ((paper) => Math.abs(paper.left + paper.right - innerWidth) <= 2)(document.querySelector('.to-paper').getBoundingClientRect())]`);
  await page.setViewportSize({ width: 1280, height: 800 });
};
