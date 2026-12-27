// Some names and even C++ test labels point to the wrong tracker. Use the commits that
// introduced or updated these examples. Keep both IDs when the authors cite two reports.
const pptx = 'sd/qa/unit/data/pptx/';
const shapes = 'oox/qa/unit/data/';
const writer = 'sw/qa/extras/';
const calc = 'sc/qa/unit/data/';
const rtf = 'sw/qa/core/data/rtf/pass/';
const writerfilter = 'sw/qa/writerfilter/filters-test/data/pass/';
const records: [string, string[], string[]][] = [
  // Forcepoint, AbiWord, KDE and Red Hat use separate numbering systems.
  [rtf + 'forcepoint-3.rtf', [], ['a4617d76a51bc6d4cf5e4e4ea02ddb6a9060dc1e', '74c1b3216593eaf522fb54bd99ac36bae4ecc04a']],
  ['vcl/qa/cppunit/pdfexport/data/forcepoint80-1.rtf', [], ['0fe112dbd98b82145bbc68efe00c59764684632b']],
  [rtf + 'abi2720.rtf', [], ['3cab1adf19d553663685e8198f0ec3f258a37c36']],
  [rtf + 'kde52609.rtf', [], ['e1cbaebe7fe36690e192778c87b5eb63790017d7']],
  [writerfilter + 'abi3623.rtf', [], ['08fb25ab7941c52d4eed0435a45a38b03aff588c']],
  [writerfilter + 'abi4817.rtf', [], ['a4fee33b23fbe68ba4b1a0701c4bfb2bec79e8b5']],
  [writerfilter + 'rhbz960019.rtf', [], ['b3944f124ab3dc87332796a46387f837ad29e8d5']],
  [pptx + 'slide-sections.pptx', [], ['85820592b3d7fd85cf09f12df91b8f036b4f8d33']],
  [pptx + 'n80340.pptx', ['tdf#80340'], ['4f2c8194f485b1527fb4f4dfe23ce804937f1f9c']],
  [pptx + 'n83889.pptx', ['tdf#83889'], ['a7b611e8fb62d6e93844e5e7b9f1f00adb4afeea']],
  [pptx + 'n90190.pptx', ['tdf#90190', 'tdf#90672'], ['3e4d2043e99201ec542186039e3be34d3c226111', '8d74795e6e777cef0b1df64a56ea886208c87bc0']],
  [pptx + 'n90223.pptx', ['tdf#90223'], ['636c5a63d67b52b0d2f9f21a863c45eca6ac9ff7']],
  [pptx + 'n90223RT.pptx', ['tdf#165995'], ['a2c58edd20f243697a0790d323816094e319b2a7']],
  [pptx + 'n90255.pptx', ['tdf#90255'], ['3618909684a892d912482844b81606bca4e0c29c']],
  ['sw/qa/core/objectpositioning/data/as_char_image.docx', ['tdf#163890'], ['dd5f718c4b621313c406ea6ed4d7141b8db78e61']],
  [writer + 'ooxmlexport/data/tdf8255.docx', ['tdf#82553'], ['292ec5fe8d01af6119325f1a426422bb42e58615']],
  [writer + 'ooxmlimport/data/tdf119200.docx', ['tdf#119197'], ['12ea892df9ca1691c406b4c98f996456e3b69307']],
  [shapes + 'tdf144742_funnel.pptx', ['tdf#144743'], ['312ba0c7657807097ce4577072e533a4fcca329a']],
  [shapes + 'tdf144742_mathEqual_mathNotEqual.pptx', ['tdf#144743'], ['312ba0c7657807097ce4577072e533a4fcca329a']],
  [calc + 'ods/tdf136551.ods', ['tdf#136551', 'tdf#134867'], ['2337bd5f0d9977a0ecd110abdebea7f331d360df']],
];

export const origins = new Map(records.map(([path, issues, commits]) => ['libreoffice/' + path, {
  issues, commits: commits.map((id) => 'https://github.com/LibreOffice/core/commit/' + id),
}]));
for (const name of ['1', '2', '3', 'TopBottomMiddleAlignment']) {
  origins.set('libreoffice/sd/qa/unit/data/TextFittingComparisonWithMSO_' + name + '.pptx', {
    issues: [], commits: ['https://github.com/LibreOffice/core/commit/9bfe698bbf02ddf8e91bb5473508768b206c88d9'],
  });
}

// These suites load whole directories. Many inputs have neither a number nor a literal
// filename in a unit test. Keep their upstream paths as the evidence for inclusion.
export function collection(file: string): string | undefined {
  const release = /^libreoffice-(\d+(?:\.\d+){3})\//.exec(file);
  if (release) return 'LibreOffice release ' + release[1];
  if (file.startsWith('sheetjs-libreoffice/')) return 'LibreOffice test-files archive';
  if (file.startsWith('libreoffice-online/cypress_test/data/')) return 'LibreOffice Online browser tests';
  if (file.startsWith('libreoffice-online/test/data/')) return 'LibreOffice Online document tests';
  if (/^libreoffice\/[^/]+\/qa\/.*\/pass\//.test(file)) return 'LibreOffice filter pass';
  if (file.startsWith('libreoffice/sc/qa/unit/data/functions/')) return 'Calc function tests';
  if (file.startsWith('libreoffice/sd/qa/unit/data/TextFittingComparisonWithMSO_')) return 'Impress and PowerPoint text fitting';
  if (file.startsWith('openoffice-org/assets/sc/testdocs/')) return 'Apache Calc test documents';
  if (file.startsWith('openoffice/test/testgui/data/')) return 'Apache OpenOffice GUI tests';
  if (file.startsWith('openoffice/test/testuno/data/')) return 'Apache OpenOffice UNO tests';
  if (file.startsWith('openoffice/main/filter/qa/complex/filter/detection/typeDetection/documents/')) return 'Apache filter detection';
  if (file.startsWith('openoffice/main/writerfilter/qa/documents/')) return 'Apache Writer filter';
  if (file.startsWith('openoffice/main/writerfilter/qa/complex/ooxml/testdocuments/')) return 'Apache Writer OOXML load tests';
  if (file.startsWith('openoffice/main/sw/qa/complex/writer/testdocuments/')) return 'Apache Writer load and save tests';
  return undefined;
}
