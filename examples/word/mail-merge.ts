// Letters to the members of a club, one for each row, all in one document to be printed. `node examples/word/mail-merge.ts`
// writes letters.docx here; a document from Word with merge fields in it, opened with `read`, does as well for a template.
import { writeFile } from 'node:fs/promises';
import { A4, createDocument, joinDocuments, mailMerge, mergeField, numbers, paragraph, run, write } from '@tensorworks-net/tenoffice/word';

const members = [
  { Name: 'Ingrid Dahl', Company: 'Dahl Marine', Street: 'Strandgata 5', City: '5004 Bergen', Boat: 'Havfrue', Fee: 1240, Due: new Date(2027, 2, 15) },
  { Name: 'Jonas Berg', Street: 'Skippergata 21', City: '5013 Bergen', Boat: 'Snipa', Fee: 780, Due: new Date(2027, 2, 15) },
  { Name: 'Amina Yusuf', Street: 'Nygårdsgaten 88', City: '5008 Bergen', Boat: 'Lillebror', Fee: 780, Due: new Date(2027, 3, 1) },
];

// Two of them have no company: the line goes.
const template = createDocument([
  ...['Name', 'Company', 'Street', 'City'].map((column) => paragraph(mergeField(column), { style: 'NoSpacing' })),
  paragraph('Bergen, February 1, 2027', { align: 'end', spaceBefore: 36, spaceAfter: 24 }),
  paragraph(run(['Berth for ', mergeField('Boat')], { bold: true })),
  paragraph(['Dear ', mergeField('Name'), ',']),
  paragraph([
    'The season begins on April 20, and there is a berth for ', mergeField('Boat'), ' again. The fee for this year is ',
    run(mergeField('Fee', { format: 'kr #,##0.00' }), { bold: true }), ', to be paid by ', mergeField('Due', { format: 'MMMM d, yyyy' }), '.',
  ]),
  'Before the boat goes into the water, please',
  ...numbers(['check the mooring lines and the fenders,', 'send us a copy of the insurance,', 'write the name of the boat on the trailer.']),
  paragraph('With kind regards,', { spaceBefore: 12, spaceAfter: 42, keepWithNext: true }),
  'Solveig Lund, harbor master',
], { section: A4, header: paragraph(run('Vågen Boat Club', { bold: true, size: 14 }), { align: 'end' }), footer: paragraph(['For the ', mergeField('Boat')], { align: 'center' }) });

export const letters = joinDocuments(mailMerge(template, members));

if (import.meta.main) await writeFile('letters.docx', await write(letters));
