// What the parts of a workbook are called, and how they are found.
import type { Sheet } from '../model.ts';

export const WORKBOOK = '/xl/workbook.xml';
// In kept references only, when the model's name for a part is also the path of an unrelated part in the file.
export const MODEL_PREFIX = 'workbook:';

const OPEN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.', EXCEL = 'application/vnd.ms-excel.';
export const TYPES = {
  worksheet: `${OPEN}worksheet+xml`,
  chartsheet: `${OPEN}chartsheet+xml`,
  dialog: `${OPEN}dialogsheet+xml`,
  macro: `${EXCEL}macrosheet+xml`,
  styles: `${OPEN}styles+xml`,
  sharedStrings: `${OPEN}sharedStrings+xml`,
  metadata: `${OPEN}sheetMetadata+xml`,
  table: `${OPEN}table+xml`,
  comments: `${OPEN}comments+xml`,
  threads: `${EXCEL}threadedcomments+xml`,
  people: `${EXCEL}person+xml`,
  external: `${OPEN}externalLink+xml`,
  pivotTable: `${OPEN}pivotTable+xml`,
  pivotCache: `${OPEN}pivotCacheDefinition+xml`,
  pivotRecords: `${OPEN}pivotCacheRecords+xml`,
  slicerCache: `${EXCEL}slicerCache+xml`,
  slicers: `${EXCEL}slicer+xml`,
  timelineCache: `${EXCEL}timelineCache+xml`,
  timelines: `${EXCEL}timeline+xml`,
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  drawing: 'application/vnd.openxmlformats-officedocument.drawing+xml',
  vml: 'application/vnd.openxmlformats-officedocument.vmlDrawing',
  macros: 'application/vnd.ms-office.vbaProject',
} as const;

type SheetType = NonNullable<Sheet['type']>;
// How the workbook refers to each kind of sheet, and what the root of its part is called.
export const SHEETS: Readonly<
  Record<
    SheetType,
    {
      readonly relationship: string;
      readonly uri?: string;
      readonly directory: string;
      readonly root: 'x:worksheet' | 'x:chartsheet' | 'x:dialogsheet' | 'xm:macrosheet';
    }
  >
> = {
  worksheet: { relationship: 'worksheet', directory: 'worksheets', root: 'x:worksheet' },
  chartsheet: { relationship: 'chartsheet', directory: 'chartsheets', root: 'x:chartsheet' },
  dialog: { relationship: 'dialogsheet', directory: 'dialogsheets', root: 'x:dialogsheet' },
  macro: {
    relationship: 'xlMacrosheet', uri: 'http://schemas.microsoft.com/office/2006/relationships/xlMacrosheet',
    directory: 'macrosheets', root: 'xm:macrosheet',
  },
};
export const THREADS_URI = 'http://schemas.microsoft.com/office/2017/10/relationships/threadedComment',
  PEOPLE_URI = 'http://schemas.microsoft.com/office/2017/10/relationships/person';

// Parts have the number of what they are, not of where they stand, so that those kept from the file they were in still
// find them. `extension` is that of the parts: 'bin' in xlsb.
export const sheetPart = (type: SheetType, number: string | number, extension = 'xml'): string =>
  `/xl/${SHEETS[type].directory}/sheet${number}.${extension}`;
export const tablePart = (number: string | number, extension = 'xml'): string => `/xl/tables/table${number}.${extension}`;
export const cachePart = (number: string | number, extension = 'xml'): string =>
  `/xl/pivotCache/pivotCacheDefinition${number}.${extension}`;
