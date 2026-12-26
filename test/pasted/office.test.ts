// What the programs of an office put on the clipboard. Look at them with `node test/pasted.browser.ts test/pasted/files`.
import { expect, test } from 'vitest';
import { lines, pasted } from './samples.ts';

test('Word on Windows: a list of several levels, whose signs are letters of Symbol and Wingdings', async () => {
  expect(await pasted('word-windows')).toEqual({
    document: lines`
      • Desktop Outlook
        o Compose window
        o Received message
          • Expanded reading pane
          • Pop-out window`,
    sheet: lines`
      A1: Desktop Outlook
      A2:   Compose window
      A3:   Received message
      A4:     Expanded reading pane
      A5:     Pop-out window`,
    slide: lines`
      • Desktop Outlook
        ○ Compose window
        ○ Received message
          ▪ Expanded reading pane
          ▪ Pop-out window`,
  });
});

test('Word on a Mac: numbers, an outline of numbers and letters, and bullets', async () => {
  expect(await pasted('word-mac')).toEqual({
    document: lines`
      This is normal text
      1. Numbered list 1
      2. Numbered list 2
      3. Numbered list 3
      4. Numbered list 4

      1) Outline numbered 1
        a) Outline numbered 1.a
        b) Outline numbered 1.b
      2) Outline numbered 2

      • Bulleted list 1
      • Bulleted list 2`,
    sheet: lines`
      A1: This is normal text
      A2: 1. Numbered list 1
      A3: 2. Numbered list 2
      A4: 3. Numbered list 3
      A5: 4. Numbered list 4
      A6: 1) Outline numbered 1
      A7:   a) Outline numbered 1.a
      A8:   b) Outline numbered 1.b
      A9: 2) Outline numbered 2
      A10: Bulleted list 1
      A11: Bulleted list 2`,
    slide: lines`
      This is normal text
      1. Numbered list 1
      2. Numbered list 2
      3. Numbered list 3
      4. Numbered list 4

      1) Outline numbered 1
        a) Outline numbered 1.a
        b) Outline numbered 1.b
      2) Outline numbered 2

      • Bulleted list 1
      • Bulleted list 2`,
  });
});

test('Word on the web: headings with numbers of several levels, each in a list of its own', async () => {
  expect(await pasted('word-web')).toEqual({
    document: lines`
      1 Summary
      Plain introduction
      2 Details
        2.1 Teams data
          2.1.1 **Scorecard**
          2.1.2 **Velocity**
        2.2 Shared knowledge
      7 Separate list
        7.1 Separate subsection
        2.3 Work IQ
      Plain body`,
    sheet: lines`
      A1: Summary
      A2: Plain introduction
      A3: Details
      A4:   Teams data
      A5:     **Scorecard**
      A6:     **Velocity**
      A7:   Shared knowledge
      A8: Separate list
      A9:   Separate subsection
      A10:   Work IQ
      A11: Plain body`,
    slide: lines`
      1 Summary
      Plain introduction
      2 Details
        2.1→Teams data
          **2.1.1→Scorecard**
          **2.1.2→Velocity**
        2.2→Shared knowledge
      7 Separate list
        7.1→Separate subsection
        2.3→Work IQ
      Plain body`,
  });
});

test('Outlook: a list that begins at 3', async () => {
  expect(await pasted('outlook')).toEqual({
    document: lines`
      **From:** Sam Example <[sam@example.com](mailto:sam@example.com)>\\
      **Subject:** Lunch

        Pick one:
      3) Soup
      4) Bread`,
    sheet: lines`
      A1: [**From:** Sam Example <__sam@example.com__>](mailto:sam@example.com)
      A2: **Subject:** Lunch
      A3: Pick one:
      A4: 3) Soup
      A5: 4) Bread`,
    slide: lines`
      **From:** Sam Example <[sam@example.com](mailto:sam@example.com)>\\
      **Subject:** Lunch

      Pick one:
      3) Soup
      4) Bread`,
  });
});

test('Outlook on the web: a row of a table', async () => {
  expect(await pasted('outlook-web')).toEqual({
    document: lines`
      | **No.** | **ID** | **Work Item Type** |`,
    sheet: lines`
      A1: **No.**
      B1: **ID**
      C1: **Work Item Type**`,
    slide: lines`
      | **No.** | **ID** | **Work Item Type** |`,
  });
});

test('OneNote: an outline with numbers of three kinds', async () => {
  expect(await pasted('onenote')).toEqual({
    document: lines`
      Meeting recording:

      Participants:


      Agenda

      1. Topic 1
        a. Status
          i. Status 1
          ii. Status 2
        b. Next steps
          i. Step 1
          ii. Step 2
        c. Help needed
          i. Help 1
          ii. Help 2
      2. Topic 2
        a. Status
          i. Status 1
          ii. Status 2
        b. Next steps
          i. Step 1
          ii. Step 2
        c. Help needed
          i. Help 1
          ii. Help 2`,
    sheet: lines`
      A1: Meeting recording:
      A2: Participants:
      A3: Agenda
      A4: Topic 1
      A5:   Status
      A6:     Status 1
      A7:     Status 2
      A8:   Next steps
      A9:     Step 1
      A10:     Step 2
      A11:   Help needed
      A12:     Help 1
      A13:     Help 2
      A14: Topic 2
      A15:   Status
      A16:     Status 1
      A17:     Status 2
      A18:   Next steps
      A19:     Step 1
      A20:     Step 2
      A21:   Help needed
      A22:     Help 1
      A23:     Help 2`,
    slide: lines`
      Meeting recording:

      Participants:


      Agenda

      1. Topic 1
        a. Status
          i. Status 1
          ii. Status 2
        b. Next steps
          i. Step 1
          ii. Step 2
        c. Help needed
          i. Help 1
          ii. Help 2
      2. Topic 2
        a. Status
          i. Status 1
          ii. Status 2
        b. Next steps
          i. Step 1
          ii. Step 2
        c. Help needed
          i. Help 1
          ii. Help 2`,
  });
});

test('Excel on Windows: cells with links and lines', async () => {
  expect(await pasted('excel-windows')).toEqual({
    document: lines`
      | **No.** | **ID** | **Work Item Type** |
      | 1 | [link](http://www.microsoft.com/) | Bug |
      | 2 | [link](http://www.microsoft.com/) | Bug |
      | 3 | [link](http://www.microsoft.com/) | Bug |
      | 4 | [link](http://www.microsoft.com/) | Bug |
      | 5 | [link](http://www.microsoft.com/) | Bug |
      | 6 | [link](http://www.microsoft.com/) | Bug |
      | 7 | [link](http://www.microsoft.com/) | Bug |`,
    sheet: lines`
      A1: **No.**
      B1: **ID**
      C1: **Work Item Type**
      A2: 1
      B2: [__link__](http://www.microsoft.com/)
      C2: Bug
      A3: 2
      B3: [__link__](http://www.microsoft.com/)
      C3: Bug
      A4: 3
      B4: [__link__](http://www.microsoft.com/)
      C4: Bug
      A5: 4
      B5: [__link__](http://www.microsoft.com/)
      C5: Bug
      A6: 5
      B6: [__link__](http://www.microsoft.com/)
      C6: Bug
      A7: 6
      B7: [__link__](http://www.microsoft.com/)
      C7: Bug
      A8: 7
      B8: [__link__](http://www.microsoft.com/)
      C8: Bug`,
    slide: lines`
      | **No.** | **ID** | **Work Item Type** |
      | 1 | [link](http://www.microsoft.com/) | Bug |
      | 2 | [link](http://www.microsoft.com/) | Bug |
      | 3 | [link](http://www.microsoft.com/) | Bug |
      | 4 | [link](http://www.microsoft.com/) | Bug |
      | 5 | [link](http://www.microsoft.com/) | Bug |
      | 6 | [link](http://www.microsoft.com/) | Bug |
      | 7 | [link](http://www.microsoft.com/) | Bug |`,
  });
});

test('Excel on a Mac: numbers, dates, a text of digits, merged cells and a cell of several looks', async () => {
  expect(await pasted('excel-mac')).toEqual({
    document: lines`
      | **Task** | **Due** | **Done** | **Code** |
      | Paint\\
      the fence (1×2) | 3/1/26 | 50% | 0042 |
      | ^ | 3/4/26 | 0% | two **red** words |`,
    sheet: lines`
      A1: **Task**
      B1: **Due**
      C1: **Done**
      D1: **Code**
      A2: Paint\\
      the fence (1×2)
      B2: 3/1/26
      C2: 50%
      D2: 0042
      B3: 3/4/26
      C3: 0%
      D3: two **red** words`,
    slide: lines`
      | **Task** | **Due** | **Done** | **Code** |
      | Paint\\ / the fence (1×2) | 3/1/26 | 50% | 0042 |
      | ^ | 3/4/26 | 0% | two **red** words |`,
  });
});

test('Excel on the web: the same cells without a style sheet', async () => {
  expect(await pasted('excel-web')).toEqual({
    document: lines`
      | **No.** | **ID** | **Work Item Type** |
      | 1 | [link](http://www.microsoft.com/) | Bug |
      | 2 | [link](http://www.microsoft.com/) | Bug |
      | 3 | [link](http://www.microsoft.com/) | Bug |
      | 4 | [link](http://www.microsoft.com/) | Bug |
      | 5 | [link](http://www.microsoft.com/) | Bug |
      | 6 | [link](http://www.microsoft.com/) | Bug |
      | 7 | [link](http://www.microsoft.com/) | Bug |`,
    sheet: lines`
      A1: **No.**
      B1: **ID**
      C1: **Work Item Type**
      A2: 1
      B2: [__link__](http://www.microsoft.com/)
      C2: Bug
      A3: 2
      B3: [__link__](http://www.microsoft.com/)
      C3: Bug
      A4: 3
      B4: [__link__](http://www.microsoft.com/)
      C4: Bug
      A5: 4
      B5: [__link__](http://www.microsoft.com/)
      C5: Bug
      A6: 5
      B6: [__link__](http://www.microsoft.com/)
      C6: Bug
      A7: 6
      B7: [__link__](http://www.microsoft.com/)
      C7: Bug
      A8: 7
      B8: [__link__](http://www.microsoft.com/)
      C8: Bug`,
    slide: lines`
      | **No.** | **ID** | **Work Item Type** |
      | 1 | [link](http://www.microsoft.com/) | Bug |
      | 2 | [link](http://www.microsoft.com/) | Bug |
      | 3 | [link](http://www.microsoft.com/) | Bug |
      | 4 | [link](http://www.microsoft.com/) | Bug |
      | 5 | [link](http://www.microsoft.com/) | Bug |
      | 6 | [link](http://www.microsoft.com/) | Bug |
      | 7 | [link](http://www.microsoft.com/) | Bug |`,
  });
});

test('PowerPoint: a text with bullets of its own', async () => {
  expect(await pasted('powerpoint')).toEqual({
    document: lines`
      • **Quiet and Comfortable Space**
      • Finding a quiet and comfortable space is essential for a successful meditation practice, helping you focus and relax.
      • **Guided Meditations**
      • Using guided meditations can provide structure and support, making it easier for beginners to connect with their practice.
      • **Join a Meditation Group**
      • Joining a meditation group offers motivation and community support, enhancing your experience and commitment to the practice.`,
    sheet: lines`
      A1: **Quiet and Comfortable Space**
      A2: Finding a quiet and comfortable space is essential for a successful meditation practice, helping you focus and relax.
      A3: **Guided Meditations**
      A4: Using guided meditations can provide structure and support, making it easier for beginners to connect with their practice.
      A5: **Join a Meditation Group**
      A6: Joining a meditation group offers motivation and community support, enhancing your experience and commitment to the practice.`,
    slide: lines`
      ❖ **Quiet and Comfortable Space**
      ➢ Finding a quiet and comfortable space is essential for a successful meditation practice, helping you focus and relax.
      ❖ **Guided Meditations**
      ➢ Using guided meditations can provide structure and support, making it easier for beginners to connect with their practice.
      ❖ **Join a Meditation Group**
      ➢ Joining a meditation group offers motivation and community support, enhancing your experience and commitment to the practice.`,
  });
});

test('LibreOffice: a heading, a list in a list and a table', async () => {
  expect(await pasted('libreoffice')).toEqual({
    document: lines`
      # Garden
      Plant **early** and see [the plan](https://example.com/plan).
      1. Dig
        a. deep
        b. wide
      2. Sow
      | Beds (2×1) |
      | North | 12 |
      Done.`,
    sheet: lines`
      A1: **Garden**
      A2: [Plant **early** and see __the plan__.](https://example.com/plan)
      A3: Dig
      A4:   deep
      A5:   wide
      A6: Sow
      A7: Beds (2×1)
      A8: North
      B8: 12
      A9: Done.`,
    slide: lines`
      **Garden**
      Plant **early** and see [the plan](https://example.com/plan).
      1. Dig
        a. deep
        b. wide
      2. Sow
      ---
      | Beds (2×1) | ^ |
      | North | 12 |
      ---
      Done.`,
  });
});
