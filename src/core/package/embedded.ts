// Documents of Office since 2007 are packages in the storage of an object, which has the class of their program. The first
// that a program begins with counts.
const OPEN = 'application/vnd.openxmlformats-officedocument';
export const PACKAGES: readonly (readonly [program: string, type: string, clsid: string, extension: string])[] = [
  ['Excel.SheetBinary', 'application/vnd.ms-excel.sheet.binary.macroEnabled.12', '00020833-0000-0000-c000-000000000046', 'xlsb'],
  ['Excel.SheetMacro', 'application/vnd.ms-excel.sheet.macroEnabled.12', '00020832-0000-0000-c000-000000000046', 'xlsm'],
  ['Excel.Sheet', `${OPEN}.spreadsheetml.sheet`, '00020830-0000-0000-c000-000000000046', 'xlsx'],
  ['Word.DocumentMacro', 'application/vnd.ms-word.document.macroEnabled.12', '18a06b6b-2f3f-4e2b-a611-52be631b2d22', 'docm'],
  ['Word.Document', `${OPEN}.wordprocessingml.document`, 'f4754c9b-64f5-4b40-8af4-679732ac0607', 'docx'],
  ['PowerPoint.SlideMacro', 'application/vnd.ms-powerpoint.slide.macroEnabled.12', '3c18eae4-bc25-4134-b7df-1eca1337dddc', 'sldm'],
  ['PowerPoint.Slide', `${OPEN}.presentationml.slide`, '048eb43e-2059-422f-95e0-557da96038af', 'sldx'],
  ['PowerPoint.ShowMacro', 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', 'dc020317-e6e2-4a62-b9fa-b3efe16626f4', 'pptm'],
  ['PowerPoint.Show', `${OPEN}.presentationml.presentation`, 'cf4f55f4-8f87-4d47-80bb-5808164bb3f8', 'pptx'],
];
// One of a program that is not known.
export const PACKAGE = `${OPEN}.package`;
