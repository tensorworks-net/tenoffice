// A pitch of twelve slides.
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright';
import type { Hand, Point } from '../slides-day.browser.ts';

// Another program has put a picture on the clipboard.
export async function copyPicture(page: Page, name: string): Promise<void> {
  const data = (await readFile(new URL(`../../examples/slides/pictures/${name}`, import.meta.url))).toString('base64');
  await page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob()), canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvas.convertToBlob({ type: 'image/png' }) })]);
  }, data);
}

export async function pitch(me: Hand): Promise<void> {
  const title: Point = [480, 160], heading: Point = [480, 60];

  // 1: the title
  await me.choose('Design', 'Harbor');
  await me.click(title);
  await me.type('The Harbor Bench');
  await me.click([480, 340]);
  await me.type('Lindqvist & Daughters\nSpring 2027');
  await me.notes('Start with the photo of the old station.');
  await me.picture('01-title');
  await me.slow('writing the title');

  // 2: bullets on two levels, typed on from the title with the keys alone
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('Nobody likes the seat they wait on');
  await me.keys('Control+Enter');
  await me.type('Stations, clinics and ferries are being rebuilt');
  await me.keys('Enter', 'Tab');
  await me.type('412 people asked in a week\nTwo of three stand rather than sit');
  await me.keys('Enter', 'Shift+Tab');
  await me.type('What they buy is made of steel -- and lasts nine years');
  await me.keys('Shift+Control+ArrowLeft', 'Shift+Control+ArrowLeft', 'Control+b');
  await me.keys('Escape');
  await me.choose('Animation', 'fade');
  await me.notes('The figure is from our own count at the ferry terminal.');
  await me.picture('02-bullets');

  // 3: two texts beside each other
  await me.choose('New slide', 'Two Content');
  await me.click(heading);
  await me.type('A bench that is worth the wait');
  await me.keys('Control+Enter');
  await me.type('Ash, bent over steam\nWarm in winter\nRoom for a bag between two');
  await me.keys('Control+Enter');
  await me.type('Forty years, not nine\nEvery part can be replaced\nBolted down in ten minutes');
  await me.picture('03-two');

  // 4: a picture from the clipboard, cropped
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('First in Gothenburg');
  await me.keys('Escape', 'Escape');
  await copyPicture(me.page, 'harbor.jpg');
  await me.keys('Control+v');
  await me.page.waitForFunction(`app.seen().some(({ type }) => type === 'picture')`);
  const photo = ({ type }: { type: string }): boolean => type === 'picture';
  let own = await me.find(photo);
  await me.drag([own.x + 1, own.y + 1], [own.x + own.width * 0.34, own.y + own.height * 0.34]); // it came as large as the slide
  await me.drag(await me.middle(photo), [420, 330]);
  await me.button('Crop');
  own = await me.find(photo);
  await me.drag([own.x + own.width, own.y + own.height / 2], [own.x + own.width * 0.75, own.y + own.height / 2]);
  await me.keys('Escape');
  own = await me.find(photo);
  await me.drag([own.x + own.width, own.y + own.height], [own.x + own.width - 45, own.y + own.height - 30]);
  await me.button('Text box');
  await me.drag([700, 220], [910, 300]);
  await me.type('Twelve benches stand at the ferry terminal since August.');
  await me.picture('04-picture');
  await me.slow('working on the picture');

  // 5: a table: a row more by Tab, the first column wider, numbers to the right
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('What it costs over forty years');
  await me.keys('Escape');
  await me.button('Table');
  const grid = ({ type }: { type: string }): boolean => type === 'table';
  let own5 = await me.find(grid);
  await me.click([own5.x + 40, own5.y + 15]);
  for (const cell of ['', 'Steel bench', 'Harbor Bench', 'Price', '$480', '$1,250', 'Replaced', '4 times', 'never', 'Repairs', '$60 a year', '$15 a year', 'In all', '$4,800', '$1,850']) {
    if (cell) await me.type(cell);
    if (cell !== '$1,850') await me.keys('Tab');
  }
  own5 = await me.find(grid);
  await me.drag([own5.x + own5.width / 3, own5.y + 15], [own5.x + own5.width / 2, own5.y + 15]);
  await me.drag([own5.x + own5.width / 2 + 20, own5.y + 15], [own5.x + own5.width - 20, own5.y + own5.height - 15]);
  await me.button('Right');
  await me.click([own5.x + 20, own5.y + own5.height - 15], 3);
  await me.keys('Control+b');
  await me.says('the table', 'Steel bench | Harbor Bench', 'Price | $480 | $1,250', 'Repairs | $60 a year | $15 a year', 'In all | $4,800 | $1,850');
  await me.picture('05-table');
  await me.slow('working on the table');

  // 6: a chart, whose data is typed in
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('Orders grow with every terminal');
  await me.keys('Escape');
  await me.choose('Chart', 'column');
  await me.button('Data');
  await me.still();
  const cells = me.page.locator('#data input'), wide = await me.page.locator('#data div').first().locator('input').count();
  const rows = [['', 'Ordered', 'Delivered'], ['Q3 2026', '12', '8'], ['Q4 2026', '38', '31'], ['Q1 2027', '74', '60'], ['Q2 2027', '120', '104']];
  for (const [row, texts] of rows.entries()) for (const [column, text] of texts.entries()) {
    await cells.nth(row * wide + column).click({ clickCount: 3 });
    await me.page.keyboard.type(text);
    await me.keys('Tab');
  }
  await me.picture('06-data');
  await me.button('Data');
  const plot = await me.find(({ type }) => type === 'chart'), third: Point = [plot.x + plot.width * 0.922, plot.y + plot.height * 0.825];
  await me.click(third); // the third series is not wanted: a click on one of its columns, and Delete
  await me.check('a column of the third series is clicked', { element: 'series', series: 2 }, await me.page.evaluate('app.part()'));
  await me.keys('Delete', 'Escape');
  await me.picture('06-chart');
  await me.slow('working on the chart');

  // 7: SmartArt, written in on the slide
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('How it is made');
  await me.keys('Escape', 'Escape');
  await me.page.locator('#bar select[name="SmartArt"]').selectOption({ index: 2 });
  await me.still();
  const art = await me.find(({ type }) => type === 'diagram');
  await me.click([art.x + art.width / 6, art.y + art.height / 2]);
  await me.type('Bend');
  await me.picture('07-smartart-begun');
  await me.keys('ArrowDown');
  await me.type('Join');
  await me.keys('ArrowDown');
  await me.type('Oil\nDeliver');
  await me.picture('07-smartart');
  await me.slow('writing SmartArt');

  // 8: a diagram of ten shapes, connected, then arranged anew
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('Who does what');
  await me.keys('Escape', 'Escape');
  await me.choose('Shape', 'roundRect');
  await me.drag([60, 140], [200, 190]);
  await me.type('Customer');
  await me.keys('Escape');
  await me.drag([90, 165], [290, 165], 'Control');
  await me.keys('Control+d', 'Control+d');
  await me.keys('Escape');
  const boxes = async () => (await me.seen()).filter(({ type, name }) => type === 'shape' && !name.startsWith('Title') && !/onnector/.test(name));
  await me.check('three more by copying', 4, (await boxes()).length);
  await me.picture('08-copied');
  await me.hand([[40, 120], [900, 200]]); // a frame around all of the first row
  await me.drag([90, 165], [90, 305], 'Control');
  await me.keys('Escape');
  await me.check('and a second row of them', 8, (await boxes()).length);
  await me.choose('Shapes', 'ellipse');
  await me.drag([250, 420], [400, 480]);
  await me.drag([550, 420], [700, 480]);
  await me.button('Pointer');
  await me.keys('Escape');
  await me.check('ten shapes', 10, (await boxes()).length);
  const names = ['Customer', 'Sales', 'Office', 'Bank', 'Workshop', 'Steam box', 'Oil', 'Truck', 'Forest', 'Sawmill'];
  for (const [i, shape] of (await boxes()).entries()) {
    await me.click([shape.x + shape.width / 2, shape.y + shape.height / 2], shape.text ? 2 : 1); // the word that is there, to write over it
    await me.type(names[i]!);
    await me.keys('Escape', 'Escape');
  }
  await me.picture('08-named');
  await me.button('Connector');
  const right = async (what: string): Promise<Point> => { const { x, y, width, height } = await me.find(what); return [x + width, y + height / 2]; };
  const left = async (what: string): Promise<Point> => { const { x, y, height } = await me.find(what); return [x, y + height / 2]; };
  const top = async (what: string): Promise<Point> => { const { x, y, width } = await me.find(what); return [x + width / 2, y]; };
  const below = async (what: string): Promise<Point> => { const { x, y, width, height } = await me.find(what); return [x + width / 2, y + height]; };
  const lead = async (from: Point, to: Point): Promise<void> => { await me.hand([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to]); };
  await lead(await right('Customer'), await left('Sales'));
  await lead(await right('Sales'), await left('Office'));
  await lead(await right('Office'), await left('Bank'));
  await lead(await below('Sales'), await top('Workshop'));
  await lead(await right('Workshop'), await left('Steam box'));
  await lead(await right('Steam box'), await left('Oil'));
  await lead(await right('Oil'), await left('Truck'));
  await lead(await right('Forest'), await left('Sawmill'));
  await lead(await top('Sawmill'), await below('Steam box'));
  await me.button('Pointer');
  await me.keys('Escape');
  await me.check('all connectors hold on to two shapes', 9, (await me.document()).slides[7]!.shapes.filter((shape) => shape.type === 'shape' && shape.connector?.start && shape.connector.end).length);
  await me.picture('08-connected');
  // Now anew: the second row further down, the ellipses to the left, then aligned and distributed.
  await me.hand([[30, 262], [900, 370]]);
  await me.drag(await me.middle('Steam box'), [(await me.middle('Steam box'))[0] + 20, 330]);
  await me.keys('Escape');
  await me.drag(await me.middle('Forest'), [150, 452]);
  await me.keys('Escape');
  for (const row of [['Customer', 'Sales', 'Office', 'Bank'], ['Workshop', 'Steam box', 'Oil', 'Truck']]) {
    for (const [i, name] of row.entries()) {
      if (i) await me.page.keyboard.down('Shift');
      const { x, y } = await me.find(name);
      await me.click([x + 8, y + 8]);
      if (i) await me.page.keyboard.up('Shift');
    }
    await me.choose('Align', 'middle');
    await me.choose('Distribute', 'horizontal');
    await me.choose('Fill', row[0] === 'Customer' ? 'accent1' : 'accent2');
    await me.keys('Escape');
  }
  await me.picture('08-arranged');
  await me.slow('working on the diagram');

  // 9: what somebody said
  await me.choose('New slide', 'Section Header');
  await me.click([480, 220]);
  await me.type('"I missed my ferry, and did not mind."');
  await me.keys('Control+a', 'Control+i');
  await me.keys('Control+Enter');
  await me.type('A passenger in Gothenburg, August 2026');
  await me.picture('09-quote');

  // 10: three numbers, copied and aligned
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('A good year');
  await me.keys('Escape', 'Escape');
  await me.button('Text box');
  await me.drag([80, 200], [320, 290]);
  await me.type('94%');
  await me.keys('Shift+Home');
  for (let i = 0; i < 8; i++) await me.button('A+');
  await me.keys('Control+b');
  await me.choose('Letters', 'accent2');
  await me.keys('Escape');
  await me.keys('Control+c', 'Control+v');
  await me.page.waitForFunction(`app.seen().length === 3`);
  await me.picture('10-pasted');
  const byEdge = async (what: (seen: { text: string; x: number }) => boolean, x: number): Promise<void> => { const own = await me.find(what); await me.drag([own.x + 20, own.y], [x + 20, own.y - 4]); };
  await byEdge(({ text, x }) => text === '94%' && x > 85, 360);
  await me.keys('Control+v');
  await me.page.waitForFunction(`app.seen().length === 4`);
  await byEdge(({ text, x }) => text === '94%' && x > 85 && x < 300, 640);
  for (const [text, x] of [['120', 480], ['2 h', 760]] as const) {
    const own = await me.find((seen) => seen.text === '94%' && Math.abs(seen.x + 120 - x) < 60);
    await me.click([own.x + 40, own.y + 30], 3);
    await me.type(text);
    await me.keys('Escape', 'Escape');
  }
  await me.hand([[40, 170], [930, 330]]);
  await me.choose('Align', 'top');
  await me.keys('Escape');
  await me.picture('10-numbers');

  // 11: the same slide once more, and marks by hand on it
  await me.slideInList(9);
  await me.keys('Control+d');
  await me.still();
  await me.check('the copy is behind it', 10, await me.page.evaluate('app.index'));
  await me.button('Highlighter');
  await me.hand([[90, 225], [180, 222], [300, 228]]);
  await me.button('Pen');
  await me.hand(Array.from({ length: 24 }, (_, i): Point => [200 + 110 * Math.cos(i / 3.6), 240 + 60 * Math.sin(i / 3.6)]));
  await me.hand([[320, 300], [420, 380], [440, 372]]);
  await me.hand([[420, 380], [424, 356]]);
  await me.button('Eraser');
  await me.hand([[415, 350], [432, 362]]);
  await me.button('Pointer');
  await me.picture('11-ink');
  await me.slow('drawing by hand');

  // 12: the end
  await me.choose('New slide', 'Title Slide');
  await me.click(title);
  await me.type('Please, have a seat');
  await me.keys('Control+Enter');
  await me.type('anna@example.com\nhttps://example.com/bench ');
  await me.picture('12-end');

  // What concerns all slides: chosen in the list, moved, numbered, and how they come.
  await me.button('Numbers');
  await me.choose('Transition', 'push');
  await me.button('To all');
  await me.slideInList(8);
  const goal = await me.page.evaluate<number>(`84 + 2 * 88 + 4 - document.querySelector('#list').scrollTop`);
  const from = await me.page.evaluate<number>(`84 + 8 * 88 + 44 - document.querySelector('#list').scrollTop`);
  await me.page.mouse.move(80, from);
  await me.page.mouse.down();
  await me.page.mouse.move(80, (from + goal) / 2, { steps: 4 });
  await me.page.mouse.move(80, goal, { steps: 4 });
  await me.page.mouse.up();
  await me.still();
  const { slides } = await me.document();
  await me.check('twelve slides, each of which comes by push', [12, 12], [slides.length, slides.filter(({ transition }) => transition?.type === 'push').length]);
  await me.slow('working on the list');
}
