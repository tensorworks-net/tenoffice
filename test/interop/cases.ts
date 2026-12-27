import type { AnyDocument, DocumentError } from '../../src/index.ts';
import type { Example } from './example.ts';
import { errorBars, pieLabels } from './charts.ts';
import { conversions, pictures } from './conversions.ts';
import { openoffice } from './openoffice.ts';
import { sheets } from './sheets.ts';
import { addin } from './sheets-addin.ts';
import { sheetArchive } from './sheets-archive.ts';
import { arrays } from './sheets-arrays.ts';
import { csv } from './sheets-csv.ts';
import { sheetCse } from './sheets-cse.ts';
import { sheetDatabase } from './sheets-database.ts';
import { sheetDeleted } from './sheets-deleted.ts';
import { excelFunctions } from './sheets-excel.ts';
import { sheetHistory } from './sheets-history.ts';
import { sheetLayout } from './sheets-layout.ts';
import { sheetObjects } from './sheets-objects.ts';
import { sheetOdsExcel } from './sheets-ods-excel.ts';
import { sheetOpenFormula } from './sheets-openformula.ts';
import { sheetStrict } from './sheets-strict.ts';
import { sheetTypes } from './sheets-types.ts';
import { sheetXml } from './sheets-xml.ts';
import { slides } from './slides.ts';
import { slideAnchors } from './slides-anchors.ts';
import { slideArchive } from './slides-archive.ts';
import { slideCharts } from './slides-charts.ts';
import { slideFields } from './slides-fields.ts';
import { slideHistory } from './slides-history.ts';
import { slidesMore } from './slides-more.ts';
import { slideObjects } from './slides-objects.ts';
import { slideOle } from './slides-ole.ts';
import { slideOnline } from './slides-online.ts';
import { slideOverflow, slidePixels } from './slides-pixels.ts';
import { slidePlaceholders } from './slides-placeholders.ts';
import { slideSmartArt } from './slides-smartart.ts';
import { slideStyle } from './slides-style.ts';
import { slideTiming } from './slides-timing.ts';
import { slideTargets } from './slides-targets.ts';
import { fitting } from './slides-fitting.ts';
import { word } from './word.ts';
import { wordArt } from './word-art.ts';
import { wordBoxes } from './word-boxes.ts';
import { wordColumns } from './word-columns.ts';
import { wordControls } from './word-controls.ts';
import { wordHeaders } from './word-headers.ts';
import { wordForms } from './word-forms.ts';
import { wordLayout } from './word-layout.ts';
import { wordLegacy } from './word-legacy.ts';
import { wordNotes } from './word-notes.ts';
import { wordTableArchive } from './word-table-archive.ts';
import { wordTables } from './word-tables.ts';
import { wordUno } from './word-uno.ts';
import { wordXml } from './word-xml.ts';

export const cases: ReadonlyMap<string, Example<AnyDocument>[]> = Map.groupBy<string, Example<AnyDocument>>(
  [...word, ...wordArt, ...wordBoxes, ...wordColumns, ...wordControls, ...wordForms, ...wordHeaders,
    ...wordLayout, ...wordNotes, ...wordLegacy, ...wordTableArchive, ...wordTables, ...wordUno, ...wordXml,
    pieLabels, errorBars, pictures, ...openoffice,
    ...sheets, ...csv, ...addin, ...sheetArchive, ...arrays, ...excelFunctions, ...sheetCse, ...sheetDatabase, ...sheetDeleted,
    ...sheetHistory, ...sheetLayout, ...sheetObjects, ...sheetOdsExcel, ...sheetStrict, ...sheetTypes, ...sheetXml,
    ...sheetOpenFormula, ...conversions, ...slides, ...slideAnchors, ...slideArchive, ...slideCharts, ...slideFields, ...slideHistory, ...slidesMore, ...slideSmartArt,
    ...slideStyle, ...slideTiming, ...slideTargets, ...slideObjects, ...slideOle, ...slideOnline, ...slideOverflow, ...slidePixels,
    ...slidePlaceholders, ...fitting],
  (example) => example.file);

// Require the specific diagnostic after hash verification, never an arbitrary failure.
type Rejection = Pick<DocumentError, 'name' | 'reason' | 'message'>;
const damaged = (message: string, name = 'DocumentError'): Rejection => ({ reason: 'damaged', name, message });
const unsupported = (message: string): Rejection => ({ reason: 'unsupported', name: 'DocumentError', message });
const writer = 'libreoffice/sw/qa/';
const noDocument = unsupported('There is no document in the file');
const noRtf = damaged('This is no Rich Text Format');
const filter = writer + 'writerfilter/filters-test/data/pass/';
const biff = 'openoffice-org/assets/sc/testdocs/filetype/ms_excel_biff';
const password: Rejection = { reason: 'password', name: 'DocumentError', message: 'The file is protected with a password' };
export const rejections = new Map<string, Rejection>([
  [writer + 'extras/odfimport/data/forcepoint108.fodt', damaged('<text:p> is not closed', 'XmlError')],
  [writer + 'extras/uiwriter/data/ofz18563.docx', damaged('[Content_Types].xml is damaged', 'ZipError')],
  // LibreOffice's filter pass directories include robustness tests. These five contain
  // binary fragments, including NULs, without an RTF header anywhere in the file.
  [writer + 'core/data/rtf/pass/tabbox-1.rtf', noRtf],
  [filter + 'parser-state-1.rtf', noRtf],
  [filter + 'tablemanager-3.rtf', noRtf],
  [filter + 'tablemanager-4.rtf', noRtf],
  [filter + 'valuelist-1.rtf', noRtf],
  // One broken compound header. The others have no readable bytes in the main stream.
  [writer + 'core/data/ww6/pass/ofz34898-1.doc', damaged('The header of the compound file is damaged', 'CfbError')],
  [writer + 'core/data/ww6/pass/ofz-redlining-1.doc', noDocument],
  [writer + 'core/data/ww6/pass/ofz-trailingpara.doc', noDocument],
  [writer + 'core/data/ww8/pass/ofz7322-1.doc', noDocument],
  ['libreoffice/sc/qa/unit/data/xls/pass/ofz5527-1.xls', unsupported('This is not an Excel workbook')],
  ['libreoffice/sd/qa/unit/data/ppt/pass/ofz7469-leak-1.ppt', damaged('There is no presentation in the file')],
  // The libwps example is Word for DOS, outside the Windows DOC formats TenOffice supports.
  ['libreoffice/writerperfect/qa/unit/data/writer/libwps/pass/Word_5.0_DOS.doc', unsupported('This is not a Word document')],
  // Opening without a password must ask for one. The companion built-in-password files open normally.
  [biff + '2_encrypted_xor.xls', password],
  [biff + '3_encrypted_xor.xls', password],
  [biff + '3_template_encrypted_xor.xlt', password],
  [biff + '4_encrypted_xor.xls', password],
  [biff + '4_template_encrypted_xor.xlt', password],
]);
