// What is copied from pages, by browsers and by applications that are pages.
import { expect, test } from 'vitest';
import { isParagraph } from '../../src/core/text/text.ts';
import { textsIn } from '../../src/word/walk.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { outlineOfSheet, outlineOfSlide, outlineOfWord } from './outline.ts';
import { intoSheet, intoSlide, intoWord } from './paste.ts';
import { lines, pasted, sample } from './samples.ts';

test('Notion: headings, lists, tasks, a table, a quotation and code', async () => {
  expect(await pasted('notion')).toEqual({
    document: lines`
      # Trip to the lake
      Bring **warm** clothes and two tents.
      • Food
        o Bread
        o Cheese
      • Water
      1. Drive north
        1. Stop for lunch
      2. Turn left
       ☐ Book the boat
       ☒ Pay the camp site
      | **Day** | **Place** |
      | Monday | [North shore](https://example.com/shore) |
      Do not feed the ducks.
      for day in week:
          pack(day)`,
    sheet: lines`
      A1: **Trip to the lake**
      A2: Bring **warm** clothes and two tents.
      A3: Food
      A4:   Bread
      A5:   Cheese
      A6: Water
      A7: Drive north
      A8:   Stop for lunch
      A9: Turn left
      A10: ☐ Book the boat
      A11: ☒ Pay the camp site
      A12: **Day**
      B12: **Place**
      A13: Monday
      B13: [North shore](https://example.com/shore)
      A14: Do not feed the ducks.
      A15: for day in week:
      A16:     pack(day)`,
    slide: lines`
      **Trip to the lake**
      Bring **warm** clothes and two tents.
      • Food
        • Bread
        • Cheese
      • Water
      1. Drive north
        1. Stop for lunch
      2. Turn left
      ☐ Book the boat
      ☒ Pay the camp site
      ---
      | **Day** | **Place** |
      | Monday | [North shore](https://example.com/shore) |
      ---
      Do not feed the ducks.
      for day in week:\\
          pack(day)`,
  });
});

test('Confluence: a list in a list, a table with a list in it, and a panel', async () => {
  expect(await pasted('confluence')).toEqual({
    document: lines`
      ## Release notes
      Read this first.
      1. Stop the service.
        1. Tell the team.
      2. Install v2.1.
      | **Part** | **State** |
      | Server | DONE / • twice |
      See [https://example.com/wiki/x](https://example.com/wiki/x)`,
    sheet: lines`
      A1: **Release notes**
      A2: Read this first.
      A3: Stop the service.
      A4:   Tell the team.
      A5: Install v2.1.
      A6: **Part**
      B6: **State**
      A7: Server
      B7: DONE\\
      twice
      A8: [See https://example.com/wiki/x](https://example.com/wiki/x)`,
    slide: lines`
      **Release notes**
      Read this first.
      1. Stop the service.
        1. Tell the team.
      2. Install v2.1.
      ---
      | **Part** | **State** |
      | Server | DONE / • twice |
      ---
      See [https://example.com/wiki/x](https://example.com/wiki/x)`,
  });
});

test('Wikipedia: a heading, a note and a table with merged cells and a caption', async () => {
  expect(await pasted('wikipedia')).toEqual({
    document: lines`
      ## History[[edit](https://en.wikipedia.org/w/index.php?title=Paper_boat&action=edit&section=1)]
      A **paper boat** is a toy made of [paper](https://en.wikipedia.org/wiki/Paper).[^[1]^](https://en.wikipedia.org/wiki/Paper_boat#cite_note-1) It floats for a while.
      **Boats by size**
      | **Size** | **Sheet** (2×1) |
      | Small (1×2) | A5 | 148°mm |
      | ^ | A6 | 105°mm |`,
    sheet: lines`
      A1: [History[edit]](https://en.wikipedia.org/w/index.php?title=Paper_boat&action=edit&section=1)
      A2: [A **paper boat** is a toy made of paper.[1] It floats for a while.](https://en.wikipedia.org/wiki/Paper)
      A3: **Boats by size**
      A4: **Size**
      B4: **Sheet** (2×1)
      A5: Small (1×2)
      B5: A5
      C5: 148°mm
      B6: A6
      C6: 105°mm`,
    slide: lines`
      History[[edit](https://en.wikipedia.org/w/index.php?title=Paper_boat&action=edit&section=1)]
      A **paper boat** is a toy made of [paper](https://en.wikipedia.org/wiki/Paper).[^[1]^](https://en.wikipedia.org/wiki/Paper_boat#cite_note-1) It floats for a while.
      **Boats by size**
      ---
      | **Size** | **Sheet** (2×1) | ^ |
      | Small (1×2) | A5 | 148°mm |
      | ^ | A6 | 105°mm |`,
  });
});

test('a shop: a table with pictures, links and prices', async () => {
  expect(await pasted('shop')).toEqual({
    document: lines`
      | **Item** | **Price** | **In stock** |
      | [![Blue mug 36×18]](https://example.com/p/mug) / [**Blue mug**](https://example.com/p/mug) / 0.3 l, stoneware | ~~\$12.00~~ **\$9.50** | 12 |
      | [Plate](https://example.com/p/plate) | \$1,250.00 | 0 |
      Add to cart`,
    sheet: lines`
      A1: **Item**
      B1: **Price**
      C1: **In stock**
      A2: [**Blue mug**\\
      0.3 l, stoneware](https://example.com/p/mug)
      B2: ~~\$12.00~~ **\$9.50**
      C2: 12
      A3: [Plate](https://example.com/p/plate)
      B3: \$1,250.00 
      C3: 0
      A4: Add to cart
      ![Blue mug 36×18]`,
    slide: lines`
      | **Item** | **Price** | **In stock** |
      | [**Blue mug**](https://example.com/p/mug) / 0.3 l, stoneware | ~~\$12.00~~ **\$9.50** | 12 |
      | [Plate](https://example.com/p/plate) | \$1,250.00 | 0 |`,
  });
});

test('ChatGPT on a dark page: a heading, a list in a list and a table', async () => {
  expect(await pasted('chatgpt-dark')).toEqual({
    document: lines`
      ### How to boil an egg
      Use a **small pot** and see [this table](https://example.com/eggs):
      1. Boil the water.
        • With some salt.
      2. Add the egg.
      | **Minutes** | **Yolk** |
      | 6 | soft |
      | 10 | hard |`,
    sheet: lines`
      A1: **How to boil an egg**
      A2: [Use a **small pot** and see __this table__:](https://example.com/eggs)
      A3: Boil the water.
      A4:   With some salt.
      A5: Add the egg.
      A6: **Minutes**
      B6: **Yolk**
      A7: 6
      B7: soft
      A8: 10
      B8: hard`,
    slide: lines`
      **How to boil an egg**
      Use a **small pot** and see [this table](https://example.com/eggs):
      1. Boil the water.
        • With some salt.
      2. Add the egg.
      ---
      | **Minutes** | **Yolk** |
      | 6 | soft |
      | 10 | hard |`,
  });
});

test('VS Code: code in a dark theme', async () => {
  expect(await pasted('vscode-dark')).toEqual({
    document: lines`
      **## 📱 iOS alpha four**

      Biggest alpha update!

      - Animate on sending message and delete
      - Set online/offline
      - Show all users when @ is typed
      - Swipe to reply (fixing its bugs in a patch tomorrow)
      - Improved colors for chat bubbles
      - Added tabs for direct messages and threads
      - Fixed emoji messages to be bigger
      - Fixed rendering code and hashtags
      - Added support for forwarded messages and nudges

      [Get it from TestFlight.](__https://testflight.apple.com/join/yKKmzbhD__)

      **## Smaller improvements**`,
    sheet: lines`
      A1: **## 📱 iOS alpha four**
      A2: Biggest alpha update!
      A3: - Animate on sending message and delete
      A4: - Set online/offline
      A5: - Show all users when @ is typed
      A6: - Swipe to reply (fixing its bugs in a patch tomorrow)
      A7: - Improved colors for chat bubbles
      A8: - Added tabs for direct messages and threads
      A9: - Fixed emoji messages to be bigger
      A10: - Fixed rendering code and hashtags
      A11: - Added support for forwarded messages and nudges
      A12: [Get it from TestFlight.](__https://testflight.apple.com/join/yKKmzbhD__)
      A13: **## Smaller improvements**`,
    slide: lines`
      **## 📱 iOS alpha four**

      Biggest alpha update!

      - Animate on sending message and delete
      - Set online/offline
      - Show all users when @ is typed
      - Swipe to reply (fixing its bugs in a patch tomorrow)
      - Improved colors for chat bubbles
      - Added tabs for direct messages and threads
      - Fixed emoji messages to be bigger
      - Fixed rendering code and hashtags
      - Added support for forwarded messages and nudges

      [Get it from TestFlight.](__https://testflight.apple.com/join/yKKmzbhD__)

      **## Smaller improvements**`,
  });
});

// ---- colors ----

// All that text says of colors, its own and those behind it.
const colorsIn = ({ body }: WordDocument): string[] => [...new Set([...textsIn(body)].flatMap(({ blocks }) => blocks.filter(isParagraph)).flatMap(({ props, content }) =>
  [props.shading?.fill, ...content.flatMap(({ props: { color, highlight, shading } }) => [color, highlight, shading?.fill])]).flatMap((color) => (color && 'rgb' in color ? [color.rgb] : [])))].sort();

test('the colors of a page stay there: text has those of the document, and only what stood out has its own', async () => {
  expect(colorsIn(await intoWord(sample('chatgpt-dark')))).toEqual(['0563C1']);
  expect(colorsIn(await intoWord(sample('gmail')))).toEqual(['1155CC']);
  expect(colorsIn(await intoWord(sample('shop')))).toEqual(['0563C1', '111827', '6B7280', 'DC2626']); // of links, of the head of the table, which has a ground of its own, of remarks and of a new price;
  expect((await intoSheet(sample('chatgpt-dark'))).sheets[0]!.grid.cell(0, 0)?.format?.fill).toBeUndefined();
});

test('code keeps its colors with the dark ground that they are made for, but in cells it has neither', async () => {
  expect(colorsIn(await intoWord(sample('vscode-dark')))).toContain('1F1F1F');
  expect((await intoSheet(sample('vscode-dark'))).sheets[0]!.grid.cell(1, 0)?.format).toEqual({ font: { font: { latin: 'Menlo' }, size: 9, color: { theme: 'dk1' } } });
});

// ---- without a page ----

test('a PDF reader only has lines', async () => {
  const { document, sheet, slide } = await pasted('pdf'), text = sample('pdf')['text/plain']!.replaceAll('\r\n', '\n').trimEnd();
  expect(document).toBe(text);
  expect(sheet).toBe(lines`
      A1: Annual report
      A3: The year was good for the garden. We planted
      A4: beans and sold most of them at the market in
      A5: the village.
      A7: • Beans: 120 kg
      A8: • Peas: 40 kg`);
  expect(slide.trimEnd()).toBe(text);
});

test('"Copy image" in a browser: the picture itself, and not the page that says where it is', async () => {
  const page = { 'text/html': '<meta charset="utf-8"><img src="https://example.com/boat.gif" alt="A boat">' };
  const file = new File([Uint8Array.from(atob('R0lGODlhBAACAIAAAP8AAAAA/ywAAAAABAACAAACAwRuBQA7'), (letter) => letter.charCodeAt(0))], 'image.gif', { type: 'image/gif' });
  expect(outlineOfWord(await intoWord(page, undefined, [file])).trim()).toBe('![picture 3×2]');
  expect(outlineOfSheet(await intoSheet(page, [file]))).toBe('![picture 3×2]');
  expect(outlineOfSlide(await intoSlide(page, undefined, [file]))).toBe('![picture 3×2]');
});
