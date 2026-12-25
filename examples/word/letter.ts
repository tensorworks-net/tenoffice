// A letter on A4 paper, with the sender at the top. `node examples/word/letter.ts` writes letter.docx here.
import { writeFile } from 'node:fs/promises';
import { A4, createDocument, paragraph, run, write } from '@tensorworks-net/tenoffice/word';

export const letter = createDocument([
  paragraph('Ms. Helen Brook\nBrook Interiors\n48 Mill Lane\nBristol BS1 5TR', { spaceBefore: 36, spaceAfter: 36 }),
  paragraph('Gothenburg, January 12, 2027', { align: 'end', spaceAfter: 24 }),
  paragraph(run('Your order of twelve oak chairs', { bold: true })),
  'Dear Ms. Brook,',
  'Thank you for your order. The oak has arrived from Småland and is as fine as we had hoped, so that we can begin with the frames this week.',
  paragraph(['We expect to send the chairs on ', run('February 26', { bold: true }), '. They travel in two crates and will be with you within five working days. If anybody has to be there to open the gate, please let us know the day before.']),
  'You asked whether the seats could be woven in a darker shade. They can: enclosed are three samples, of which the middle one is closest to the table you already have. The price stays the same.',
  'We look forward to hearing which one you like best.',
  paragraph('Yours sincerely,', { spaceBefore: 12, spaceAfter: 42, keepWithNext: true }),
  'Rosa Lindqvist',
], {
  section: A4,
  header: paragraph([run('Lindqvist & Daughters', { bold: true, size: 14 }), '\nHarbor Street 12, 411 04 Gothenburg'], { align: 'end' }),
  properties: { title: 'Your order of twelve oak chairs', author: 'Rosa Lindqvist' },
});

if (import.meta.main) await writeFile('letter.docx', await write(letter));
