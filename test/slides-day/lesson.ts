// A lesson: equations in texts, in boxes of their own and in the cells of a table, a video, a chart and marks by hand.
import type { Hand, Point } from '../slides-day.browser.ts';

// Two seconds of a stone that falls, recorded by the browser itself.
const film = async (me: Hand): Promise<{ readonly name: string; readonly mimeType: string; readonly buffer: Buffer }> => {
  const { type, bytes } = await me.page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), context = canvas.getContext('2d')!, parts: Blob[] = [], recorder = new MediaRecorder(canvas.captureStream(30));
    recorder.ondataavailable = ({ data }) => parts.push(data);
    const over = new Promise((done) => { recorder.onstop = done; }), start = performance.now();
    recorder.start();
    for (let at = 0; at < 2; at = (performance.now() - start) / 1000) {
      context.fillStyle = '#d8e6ef';
      context.fillRect(0, 0, 640, 360);
      context.fillStyle = '#7a6a58';
      context.fillRect(0, 330, 640, 30);
      context.beginPath();
      context.arc(320, 30 + 72 * at * at, 16, 0, 7);
      context.fill();
      await new Promise(requestAnimationFrame);
    }
    recorder.stop();
    await over;
    const blob = new Blob(parts, { type: recorder.mimeType });
    return { type: blob.type.split(';')[0]!, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
  });
  return { name: `stone.${type.split('/')[1]}`, mimeType: type, buffer: Buffer.from(bytes) };
};

export async function lesson(me: Hand): Promise<void> {
  const heading: Point = [480, 60];

  // 1: the title
  await me.choose('Design', 'School');
  await me.click([480, 160]);
  await me.type('How long does a stone fall?');
  await me.keys('Control+Enter');
  await me.type('Physics, grade 9');
  await me.picture('01-title');

  // 2: equations among words, by the keys alone
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('It gets faster all the time');
  await me.keys('Control+Enter');
  await me.type('After one second it falls at ');
  await me.keys('Alt+=');
  await me.type('9.81 m/s ');
  await me.keys('ArrowRight');
  await me.type(', after two at twice that\nSo its speed is ');
  await me.keys('Alt+=');
  await me.type('v=g*t');
  await me.keys('ArrowRight');
  await me.type('\nAnd the way ');
  await me.keys('Alt+=');
  await me.type('s=1/2 g*t^2 ');
  await me.keys('ArrowRight');
  await me.type(', a parabola');
  await me.picture('02-words');
  await me.says('the equations are among the words', 'it falls at [9.81 m/s]', 'So its speed is [v=g*t]', 'And the way [');
  await me.slow('writing equations among words');

  // 3: a derivation, each step in a box of its own; the third is a copy of the second, changed
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('How high is the tower?');
  await me.keys('Escape', 'Escape');
  const place = async (text: string, at: Point): Promise<void> => {
    await me.button('Equation');
    await me.still();
    await me.type(text);
    await me.keys('Escape');
    const { x, y } = (await me.seen()).at(-1)!;
    await me.drag([x + 20, y], [at[0] + 20, at[1]]);
    await me.keys('Escape');
  };
  await place('s=1/2 g*t^2 ', [120, 150]);
  await place('t=\\sqrt((2s)/g) ', [120, 250]);
  await place('s=\\int_0^T g*t \\delta t ', [120, 360]);
  await me.picture('03-boxes');
  await me.slow('making boxes of equations');
  await me.button('Text box');
  await me.drag([480, 150], [860, 200]);
  await me.type('What we know');
  await me.keys('Escape');
  await me.drag([500, 150], [500, 250], 'Control');
  await me.keys('Control+d');
  await me.keys('Escape');
  for (const text of ['or summed up over all of it', 'solved for the time']) {
    const next = (await me.seen()).findLast((seen) => seen.text === 'What we know')!;
    await me.click([next.x + 40, next.y + next.height / 2], 3);
    await me.type(text);
    await me.keys('Escape', 'Escape');
  }
  await me.picture('03-explained');

  // 4: the video
  await me.choose('New slide', 'Title Only');
  await me.click(heading);
  await me.type('See for yourself');
  await me.keys('Escape', 'Escape');
  if (await me.page.evaluate(`typeof MediaRecorder === 'undefined'`)) console.log('lesson: without a video, for this browser cannot make one');
  else {
    await me.file('Video', await film(me));
    const video = ({ type }: { type: string }): boolean => type === 'picture';
    await me.page.waitForFunction(`app.seen().some(({ type }) => type === 'picture')`);
    let own = await me.find(video);
    await me.drag([own.x + 1, own.y + 1], [own.x + own.width * 0.25, own.y + own.height * 0.25]);
    own = await me.find(video);
    await me.drag([own.x + own.width / 2, own.y + own.height / 2], [480, 320]);
    await me.keys('Escape');
  }
  await me.picture('04-video');
  await me.slow('putting in the video');

  // 5: exercises in a table, with equations in its cells
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('Your turn');
  await me.keys('Escape');
  await me.button('Table');
  const grid = await me.find(({ type }) => type === 'table');
  await me.click([grid.x + 40, grid.y + 15]);
  for (const cell of ['Height', 'How long?', 'How fast at the end?', '5 m', '=t=\\sqrt(10/9.81) ', '', '20 m', '=t=\\sqrt(40/9.81) ', '', '45 m', '', '=v=\\sqrt(2g*s) ']) {
    if (cell.startsWith('=')) {
      await me.keys('Alt+=');
      await me.type(cell.slice(1));
      await me.keys('ArrowRight');
    } else if (cell) await me.type(cell);
    if (!cell.startsWith('=v')) await me.keys('Tab');
  }
  await me.picture('05-table');
  await me.says('the cells have equations', '5 m | [t=√(10/9.81)] | ', '45 m |  | [v=√(2g*s)]');
  await me.slow('writing equations in cells');

  // 6: a chart of the way, drawn on by hand
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('The curve');
  await me.keys('Escape');
  await me.choose('Chart', 'line');
  await me.button('Data');
  await me.still();
  const cells = me.page.locator('#data input'), wide = await me.page.locator('#data div').first().locator('input').count();
  for (const [row, texts] of [['', 'Way', 'Speed'], ['0 s', '0', '0'], ['1 s', '4.9', '9.8'], ['2 s', '19.6', '19.6'], ['3 s', '44.1', '29.4']].entries()) for (const [column, text] of texts.entries()) {
    await cells.nth(row * wide + column).click({ clickCount: 3 });
    await me.page.keyboard.type(text);
    await me.keys('Tab');
  }
  await me.button('Data');
  const plot = await me.find(({ type }) => type === 'chart');
  await me.click([plot.x + plot.width * 0.85, plot.y + plot.height * 0.757]); // the last point of the third series, which is not wanted
  await me.check('the third series is clicked', { element: 'series', series: 2 }, await me.page.evaluate('app.part()'));
  await me.keys('Delete', 'Escape');
  await me.button('Pen');
  await me.hand([[600, 200], [660, 230], [720, 240], [780, 220]]);
  await me.hand([[760, 214], [782, 220], [770, 240]]);
  await me.button('Pointer');
  await me.picture('06-curve');
  await me.slow('working on the chart');

  // 7: questions that come one after the other
  await me.choose('New slide', 'Title and Content');
  await me.click(heading);
  await me.type('What do you think?');
  await me.keys('Control+Enter');
  await me.type('Does a heavy stone fall faster?\nWhat of a feather?\nAnd on the moon, where ');
  await me.keys('Alt+=');
  await me.type('g=1.62 m/s^2 ');
  await me.keys('ArrowRight');
  await me.type('?');
  await me.keys('Escape');
  await me.choose('Animation', 'appear');
  await me.keys('Escape');
  await me.choose('Shape', 'wedgeRoundRectCallout');
  await me.drag([600, 330], [860, 440]);
  await me.type('Try it with a sheet of paper, flat and crumpled');
  await me.keys('Escape');
  await me.choose('Fill', 'accent2');
  await me.keys('Escape');
  await me.picture('07-questions');

  // What was wrong is corrected at the end: into the equation of the second slide, by the pointer.
  await me.slideInList(1);
  await me.still();
  await me.click([480, 300]);
  await me.keys('Control+Home', 'End');
  await me.type('!');
  await me.keys('Control+z');
  await me.check('seven slides', 7, (await me.document()).slides.length);
}
