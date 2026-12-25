// A form: places to fill in, and nothing else can be changed. `node examples/word/form.ts` writes form.docx here, and
// form-filled.docx, as it might come back; from that it reads the answers.
import { writeFile } from 'node:fs/promises';
import { control, createDocument, fillForm, formValues, paragraph, read, table, write } from '@tensorworks-net/tenoffice/word';

const choices = (...texts: string[]) => texts.map((text) => ({ text, value: text }));

export const form = createDocument([
  paragraph('Weaving course', { style: 'Title' }),
  'Please fill this in and send it back by May 7.',
  table([
    ['Name', paragraph(control('text', { tag: 'name', alias: 'Name' }))],
    ['Email', paragraph(control('text', { tag: 'email', alias: 'Email' }))],
    ['Day', paragraph(control('date', { tag: 'day', alias: 'Day', date: { format: 'MMMM d, yyyy', language: 'en-US' } }))],
    ['Experience', paragraph(control('dropdown', { tag: 'experience', alias: 'Experience', items: choices('None', 'Some', 'A lot') }))],
    ['Lunch', paragraph([control('checkbox', { tag: 'lunch', alias: 'Lunch', checked: true }), ' with us     ', control('checkbox', { tag: 'vegetarian', alias: 'Vegetarian' }), ' vegetarian'])],
    ['Remarks', paragraph(control('text', { tag: 'remarks', alias: 'Remarks', multiline: true }))],
  ], { columns: [108, 360], cellMargins: { top: 4, bottom: 4 } }),
], {
  settings: { protection: { type: 'forms', enforced: true } },
  properties: { title: 'Weaving course' },
});

export const filled = fillForm(form, { name: 'Ada Byron', email: 'ada@example.com', day: '2026-05-19', experience: 'Some', vegetarian: true, remarks: 'I will be there\nfrom ten on.' });

if (import.meta.main) {
  await writeFile('form.docx', await write(form));
  const file = await write(filled);
  await writeFile('form-filled.docx', file);
  console.log(formValues(await read(file)));
}
