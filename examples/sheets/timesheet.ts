// A sheet for the hours of a month, to be filled in and printed: dates with their weekdays, weekends in gray, a list to
// choose from, and hours that add up to more than a day. `node examples/sheets/timesheet.ts` writes timesheet.xlsx here.
import { writeFile } from 'node:fs/promises';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, solidFill, write } from '@tensorworks-net/tenoffice/sheets';

const YEAR = 2027, MONTH = 2, PROJECTS = ['Harbor hall', 'Library', 'School roof', 'Office'];
const days = Array.from({ length: new Date(YEAR, MONTH, 0).getDate() }, (_, i) => new Date(YEAR, MONTH - 1, i + 1));

// What was worked in the first two weeks.
const worked = (day: Date) => {
  const weekday = day.getDay(), date = day.getDate();
  if (weekday === 0 || weekday === 6 || date > 14) return [];
  return [{ time: weekday === 5 ? '07:30' : '08:15' }, { time: weekday === 5 ? '14:00' : '17:30' }, { time: '00:45' }];
};

const TIME = { number: 'h:mm', align: { horizontal: 'center' } } as const,
  HOURS = { number: '[h]:mm', align: { horizontal: 'center' } } as const;
const thin = { style: 'thin', color: { theme: 'lt1', changes: [['tintShade', -0.25]] } } as const;
const boxed = { borders: { left: thin, right: thin, top: thin, bottom: thin } };
const head = 5, first = head + 1, last = head + days.length;

export const timesheet = await calculate(
  createWorkbook({
    sheets: [
      {
        name: 'February',
        columns: [10, 13, ...Array(3).fill({ width: 10, format: TIME }), { width: 10, format: HOURS }, 18, 24],
        rows: [
          [{ value: 'Timesheet', format: { style: 'Title' } }],
          ['Name', { value: 'Amina Yusuf', span: 3, format: { font: { bold: true } } }],
          [
            'Month',
            { value: days[0]!, format: { number: 'mmmm yyyy', font: { bold: true }, align: { horizontal: 'left' } }, span: 3 },
          ],
          [],
          {
            cells: ['Date', 'Day', 'From', 'To', 'Break', 'Hours', 'Project', 'Notes'],
            height: 21,
            format: {
              ...boxed,
              font: { bold: true, color: { theme: 'lt1' } },
              fill: solidFill({ theme: 'dk2' }),
              align: { vertical: 'center' },
            },
          },
          ...days.map((day) => {
            const [from, to, pause] = worked(day);
            return {
              cells: [
                { value: day, format: { number: 'mmm d', align: { horizontal: 'left' } } as const },
                { formula: (row: number) => `A${row}`, format: { number: 'dddd', align: { horizontal: 'left' } } as const },
                from, to, pause,
                { formula: (row: number) => `IF(COUNT(C${row}:D${row})=2,D${row}-C${row}-E${row},"")` },
                from && PROJECTS[day.getDate() % 2],
                null,
              ],
              format: boxed,
            };
          }),
          {
            cells: [{ value: 'Hours in the month', span: 5 }, { formula: `SUM(F${first}:F${last})` }],
            format: { style: 'Total' },
          },
          [],
          ...PROJECTS.map((project) => [
            null, null,
            { value: project, span: 3, format: { align: { horizontal: 'left' } } as const },
            { formula: (row: number) => `SUMIF(G${first}:G${last},C${row},F${first}:F${last})` },
          ]),
          [],
          { cells: ['Signed'], height: 36 },
        ],
        conditions: [
          {
            ranges: `A${first}:H${last}`,
            rule: (row) => ({ type: 'formula', formulas: [`WEEKDAY($A${row},2)>5`] }),
            format: { fill: solidFill('E7E6E6') },
          },
        ],
        validations: [
          {
            ranges: `C${first}:E${last}`,
            type: 'time', operator: 'between',
            formulas: ['0', '0.99999'],
            error: { message: 'A time like 8:15.' },
          },
          { ranges: `G${first}:G${last}`, list: PROJECTS },
        ],
        page: {
          paper: 'A4', fitWidth: 1, fitHeight: 1, centerHorizontally: true,
          margins: { left: 36, right: 36 },
          header: '&LLindqvist && Daughters&R&D', footer: '&CTo the office by the fifth of the next month',
        },
        printArea: `A1:H${last + 9}`,
      },
    ],
  }),
);

if (import.meta.main) await writeFile('timesheet.xlsx', await write(timesheet));
