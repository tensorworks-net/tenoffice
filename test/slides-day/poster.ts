// A poster: sixty shapes on one large slide, drawn, copied, aligned, distributed, colored and grouped.
import type { Hand, Point } from '../slides-day.browser.ts';
import { copyPicture } from './pitch.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WORK = ['Prune the apples', 'Order seeds', 'Turn the compost', 'Sow carrots', 'Plant potatoes', 'Water at dawn', 'Pick berries', 'Dry the herbs', 'Harvest apples', 'Dig up beets', 'Rake the leaves', 'Rest'];

export async function poster(me: Hand): Promise<void> {
  const shapes = async () => (await me.seen()).filter(({ type }) => type === 'shape'), count = async (): Promise<number> => (await me.seen()).length;
  await me.choose('Design', 'School');
  await me.button('Poster');
  await me.still();
  await me.look();
  await me.keys('Escape');
  await me.hand([[4, 4], [1680, 1187]]); // what the layout has on it goes
  await me.keys('Delete', 'Delete');
  await me.check('an empty sheet', 0, await count());

  // The heading, and a strip of color behind it.
  await me.choose('Shape', 'rect');
  await me.drag([0, 0], [1684, 170]);
  await me.type('The garden in twelve months');
  await me.keys('Control+a');
  for (let i = 0; i < 10; i++) await me.button('A+');
  await me.keys('Escape', 'Escape');
  await me.picture('1-heading');

  // One card: a box, a round for its number, a word, a line of text. Then all of it copied until there are twelve.
  await me.choose('Shape', 'roundRect');
  await me.drag([80, 230], [440, 450]);
  await me.choose('Fill', 'bg2');
  await me.choose('Outline', 'none');
  await me.keys('Escape');
  await me.choose('Shape', 'ellipse');
  await me.drag([100, 250], [170, 320], 'Shift');
  await me.type('1');
  await me.keys('Control+a', 'Control+b');
  for (let i = 0; i < 3; i++) await me.button('A-');
  await me.keys('Escape', 'Escape');
  await me.button('Text box');
  await me.drag([170, 255], [435, 300]);
  await me.type('January');
  await me.keys('Control+a', 'Control+b');
  for (let i = 0; i < 5; i++) await me.button('A+');
  await me.keys('Escape', 'Escape');
  await me.button('Text box');
  await me.drag([100, 340], [420, 380]);
  await me.type('Prune the apples');
  await me.keys('Control+a');
  for (let i = 0; i < 3; i++) await me.button('A+');
  await me.keys('Escape', 'Escape');
  await me.choose('Shape', 'star5');
  await me.drag([380, 390], [420, 430], 'Shift');
  await me.choose('Fill', 'accent2');
  await me.keys('Escape');
  await me.check('a heading and five for a card', 6, await count());
  await me.picture('2-card');
  await me.slow('making a card');

  await me.hand([[60, 200], [460, 470]]); // a frame around the card
  await me.drag([250, 420], [640, 420], 'Control');
  await me.keys('Control+d', 'Control+d');
  await me.check('four cards by copying', 21, await count());
  await me.keys('Escape');
  await me.hand([[60, 200], [1684, 470]]);
  await me.drag([250, 420], [250, 665], 'Control');
  await me.keys('Control+d');
  await me.check('three rows of them', 61, await count());
  await me.keys('Escape');
  await me.picture('3-copied');
  await me.slow('copying');

  // The words of each: a triple click takes the line that is there.
  const cards = (await shapes()).filter(({ name }) => /^Rounded/.test(name)).sort((a, b) => Math.round(a.y / 50) - Math.round(b.y / 50) || a.x - b.x);
  for (const [i, { x, y }] of cards.entries()) {
    if (!i) continue;
    const words: readonly (readonly [Point, string])[] = [[[x + 50, y + 50], String(i + 1)], [[x + 130, y + 45], MONTHS[i]!], [[x + 60, y + 130], WORK[i]!]];
    for (const [at, text] of words) {
      await me.click(at, 3);
      await me.type(text);
    }
  }
  await me.keys('Escape', 'Escape');
  await me.picture('4-written');
  await me.slow('writing in all');
  const said = new Set((await shapes()).map(({ text }) => text));
  await me.check('every word is there', [], [...MONTHS, ...WORK, '12'].filter((text) => !said.has(text)));

  // Colors by the season: the rounds of three cards each, chosen with Shift.
  const rounds = (await shapes()).filter(({ name }) => /^Oval|^Ellipse/.test(name)).sort((a, b) => Number(a.text) - Number(b.text));
  for (const [season, color] of ['accent3', 'accent1', 'accent2', 'accent4'].entries()) {
    for (let i = 0; i < 3; i++) {
      const { x, y, width } = rounds[(season * 3 + 11 + i) % 12]!;
      if (i) await me.page.keyboard.down('Shift');
      await me.click([x + width / 2, y + 6]);
      if (i) await me.page.keyboard.up('Shift');
    }
    await me.choose('Fill', color);
    await me.keys('Escape');
  }
  await me.picture('5-seasons');

  // One card is pushed out of line and put back by aligning and distributing; then each is a group.
  for (const [i, { x, y }] of cards.entries()) {
    await me.hand([[x - 12, y - 12], [x + 372, y + 232]]);
    await me.keys('Control+g');
    if (i === 1 || i === 6) await me.keys('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight');
    await me.keys('Escape');
  }
  await me.check('twelve groups below the heading', 13, await count());
  for (const y of [200, 445, 690]) {
    await me.hand([[50, y], [1684, y + 270]]);
    await me.choose('Align', 'top');
    await me.choose('Distribute', 'horizontal');
    await me.keys('Escape');
  }
  const groups = (await me.seen()).filter(({ type }) => type === 'group').sort((a, b) => Math.round(a.y / 50) - Math.round(b.y / 50) || a.x - b.x), gaps = groups.slice(0, 4).map(({ x }) => x);
  await me.check('each row stands on one line', 3, new Set(groups.map(({ y }) => Math.round(y * 10))).size);
  await me.check('and the rows below each other', 4, new Set(groups.map(({ x }) => Math.round(x))).size);
  await me.check('with the same room between them', true, Math.abs(gaps[1]! - gaps[0]! - (gaps[3]! - gaps[2]!)) < 0.5);
  await me.picture('6-grouped');
  await me.slow('grouping and aligning');

  // A picture below, and a word within a group is corrected.
  await copyPicture(me.page, 'woods.jpg');
  await me.keys('Control+v');
  await me.page.waitForFunction(`app.seen().some(({ type }) => type === 'picture')`);
  const photo = await me.find(({ type }) => type === 'picture');
  await me.drag([photo.x + 1, photo.y + 1], [photo.x + photo.width * 0.7, photo.y + photo.height * 0.7]);
  await me.drag(await me.middle(({ type }) => type === 'picture'), [1420, 1060]);
  await me.button('Back');
  await me.keys('Escape');
  await me.click([groups[11]!.x + 60, groups[11]!.y + 130]);
  await me.click([groups[11]!.x + 60, groups[11]!.y + 130], 3);
  await me.type('Rest, and read');
  await me.keys('Escape', 'Escape', 'Escape');
  await me.picture('7-done');
  await me.slow('the end');
}
