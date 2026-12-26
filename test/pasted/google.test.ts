// What Google's applications put on the clipboard.
import { expect, test } from 'vitest';
import { lines, pasted } from './samples.ts';

test('Google Docs: a list to be ticked off, of three levels, and one with bullets', async () => {
  expect(await pasted('google-docs')).toEqual({
    document: lines`
      **Heading in bold**
       ☐ Level 1
         ☐ Level 2
         ☐ Level 2
         ~~☒ Level 2~~
         ☐ Level 2
       ☐ Level 1
         ☐ Level 2
         ~~☒ Level 2~~
           ☐ Level 3
           ☐ Level 3
           ☐ Level 3
       ☐ Level 1
         ☐ Level 2
       ☐ Level 1
         ☐ Level 2

      **Simple bullet list**
      • Bullet list
      • Bullet list
      • Bullet list
        o Nested list
        o Nested
        o Nested
          • Nested 3rd level
      • Bullet list`,
    sheet: lines`
      A1: **Heading in bold**
      A2: ☐ Level 1
      A3:   ☐ Level 2
      A4:   ☐ Level 2
      A5:   ~~☒ Level 2~~
      A6:   ☐ Level 2
      A7: ☐ Level 1
      A8:   ☐ Level 2
      A9:   ~~☒ Level 2~~
      A10:     ☐ Level 3
      A11:     ☐ Level 3
      A12:     ☐ Level 3
      A13: ☐ Level 1
      A14:   ☐ Level 2
      A15: ☐ Level 1
      A16:   ☐ Level 2
      A17: **Simple bullet list**
      A18: Bullet list
      A19: Bullet list
      A20: Bullet list
      A21:   Nested list
      A22:   Nested
      A23:   Nested
      A24:     Nested 3rd level
      A25: Bullet list`,
    slide: lines`
      **Heading in bold**
      ☐ Level 1
        ☐ Level 2
        ☐ Level 2
        ☒~~ Level 2~~
        ☐ Level 2
      ☐ Level 1
        ☐ Level 2
        ☒~~ Level 2~~
          ☐ Level 3
          ☐ Level 3
          ☐ Level 3
      ☐ Level 1
        ☐ Level 2
      ☐ Level 1
        ☐ Level 2

      **Simple bullet list**
      • Bullet list
      • Bullet list
      • Bullet list
        ○ Nested list
        ○ Nested
        ○ Nested
          ▪ Nested 3rd level
      • Bullet list`,
  });
});

test('Google Sheets: numbers with their formats, text that looks like a number, merged cells and a link', async () => {
  expect(await pasted('google-sheets')).toEqual({
    document: lines`
      | **Fruit** | **Boxes** | **Price** |
      | Apples | 1200 | \$1.50 |
      | Total (2×1) | \$1,800.00 |
      | 007 | TRUE | [Shop](https://example.com/shop) |`,
    sheet: lines`
      A1: **Fruit**
      B1: **Boxes**
      C1: **Price**
      A2: Apples
      B2: 1200
      C2: \$1.50
      A3: Total (2×1)
      C3: \$1,800.00
      A4: 007
      B4: TRUE
      C4: [__Shop__](https://example.com/shop)`,
    slide: lines`
      | **Fruit** | **Boxes** | **Price** |
      | Apples | 1200 | \$1.50 |
      | Total (2×1) | ^ | \$1,800.00 |
      | 007 | TRUE | [Shop](https://example.com/shop) |`,
  });
});

test('Google Slides: a text of two levels', async () => {
  expect(await pasted('google-slides')).toEqual({
    document: lines`
      **Our plan**
      • Grow the garden
        o More beans`,
    sheet: lines`
      A1: **Our plan**
      A2: Grow the garden
      A3:   More beans`,
    slide: lines`
      **Our plan**
      • Grow the garden
        ○ More beans`,
  });
});

test('Gmail: lines, a list, and what stands below', async () => {
  expect(await pasted('gmail')).toEqual({
    document: lines`
      Hi all,

      please look at [the plan](https://example.com/plan):
      • the *first* part
      • the second part
      --
      **Sam Example**
      Sales`,
    sheet: lines`
      A1: Hi all,
      A2: [please look at the plan:](https://example.com/plan)
      A3: the *first* part
      A4: the second part
      A5: --
      A6: **Sam Example**
      A7: Sales`,
    slide: lines`
      Hi all,

      please look at [the plan](https://example.com/plan):
      • the *first* part
      • the second part
      --
      **Sam Example**
      Sales`,
  });
});
