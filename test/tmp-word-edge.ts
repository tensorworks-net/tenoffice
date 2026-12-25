// Temporary: Word's page starts within paragraphs, next to our line breaks there.
import { readFileSync } from 'node:fs';
import { labFonts } from '../tools/lab-fonts.ts';
import { readZip } from '../src/core/package/zip.ts';
import { docx } from '../src/word/docx/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { StoryFragment } from '../src/word/layout/types.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
const all = process.argv[2] === 'all' ? JSON.parse(readFileSync(process.env['HOME'] + '/tenoffice/tmp/word-layout/counted.json', 'utf8')) as string[] : ["open-xml-sdk/test/DocumentFormat.OpenXml.Tests.Assets/assets/TestDataStorage/v2FxTestFiles/wordprocessing/style/style.docx", "libreoffice/sw/qa/core/text/data/floattable-anchor-height.docx", "libreoffice/sw/qa/core/data/docm/testVBA.docm", "libreoffice/sw/qa/core/layout/data/floattable-compat14-nosplit.docx", "libreoffice/sw/qa/extras/layout/data/tdf134277.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf115719.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf115719b.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf160518_allowHyphenationAtTrackBottom.docx", "libreoffice/sw/qa/extras/ooxmlimport/data/tdf115719b.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/mixednumberings.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf58944-repeating-table-header.docx", "libreoffice/sw/qa/extras/uiwriter/data/floattable-nosection-7in.docx", "libreoffice/vcl/qa/cppunit/pdfexport/data/fdo47811-1_Word2013.docx", "tika/tika-parsers/tika-parsers-standard/tika-parsers-standard-modules/tika-parser-microsoft-module/src/test/resources/test-documents/testWORD_formattingFlipUnderlineOrder.docx", "xdocreport/thirdparties-extension/fr.opensagres.poi.xwpf.converter.pdf.itext5/src/test/resources/org/apache/poi/xwpf/converter/core/Issue318.docx", "libreoffice/sw/qa/core/data/ooxml/pass/tdf89088.docx", "libreoffice/sw/qa/core/layout/data/floattable-in-inltbl-in-sect.docx", "libreoffice/sw/qa/extras/layout/data/tdf172156.docx", "napierone-tiny/DOCX-tiny/0075-docx.docx", "unstructured/example-docs/page-breaks.docx", "aspose-words/Examples/Data/Merged table.docx", "libreoffice/sw/qa/core/unocore/data/floattable-split.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/special_styles.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf160518_useWord2013TrackBottomHyphenation.docx", "libreoffice/sw/qa/extras/tiledrendering/data/comments-on-load.docx", "libreoffice/sw/qa/extras/uiwriter/data/tdf104492.docx", "napierone-tiny/DOCX-tiny/0072-docx.docx", "govdocs1-by-type/docx/649/649344.docx", "govdocs1-by-type/docx/236/236054.docx", "napierone-tiny/DOCX-tiny/0034-docx.docx", "poi/test-data/document/45690.docm", "libreoffice/sw/qa/core/frmedt/data/floating-table-caption.docx", "libreoffice/sw/qa/core/layout/data/floattable-multi-col.docx", "libreoffice/sw/qa/extras/layout/data/tdf170620.docx", "libreoffice/sw/qa/extras/layout/data/tdf170381-split-float-table-in-float-table.docx", "libreoffice/sw/qa/extras/layout/data/tdf170630.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/fdo71834.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/Unsupportedtextfields.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf134063.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf153613_anchoredAfterPgBreak2.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf153613_anchoredAfterPgBreak6.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf154703_framePrWrapSpacing.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf155707.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/tdf38575_fullWidthLine.docx", "libreoffice/sw/qa/extras/ooxmlimport/data/tdf109053.docx", "libreoffice/sw/qa/writerfilter/dmapper/data/do-not-break-wrapped-tables.docx", "sheetjs-libreoffice/writer/tables/17.4.6_cantSplit_(Table_Row_Cannot_Break_Across_Pages).docx", "open-xml-powertools/OpenXmlPowerToolsExamples/DocumentBuilder04/SolarOverview.docx", "openoffice/main/writerfilter/qa/documents/runProperties.docx", "aspose-words-net/Showcases/Multipage_Print_Document_by_Aspose_Words_for_NET/MultipagePrintDocumentExample/Data/TestFile.docx", "syncfusion-docio/Tables/Disable-row-to-break-across-pages/.NET/Disable-row-to-break-across-pages/Data/Template.docx", "spire-doc/Examples/data/AllowBreakAcrossPages.docx", "onlyoffice-ooxml-parser/spec/document/elements/paragraph/runs/pararga_run_hyperlink/paragraph_run_hyperlink.docx", "spire-doc/Examples/data/multiPages.docx", "spire-doc/Examples/data/oddAndEvenHeaderFooter.docx", "unioffice-examples/document/convert_to_pdf/image_square.docx", "napierone-tiny/DOCX-tiny/0017-docx.docx", "govdocs1-by-type/docx/271/271644.docx", "govdocs1-by-type/docx/682/682995.docx", "libreoffice/sw/qa/core/layout/data/floattable-negative-height.docx", "libreoffice/sw/qa/extras/ooxmlexport/data/test_segfault_while_save.docx", "poi/test-data/document/form_footnotes.docx", "libreoffice/sw/qa/core/text/data/floattable-leftover-para-portion.docx", "napierone-tiny/DOCX-tiny/0036-docx.docx", "open-xml-powertools/OpenXmlPowerToolsExamples/DocumentBuilder01/Source2.docx", "docx4j/docx4j-samples-docx4j/sample-docs/decracdiscrim1.docx", "libreoffice/sw/qa/extras/uiwriter/data/tdf157131.docx"] as string[];
let same = 0, differ = 0;
for (const path of all) try {
  const data = new Uint8Array(readFileSync(process.env['HOME'] + '/tenoffice/corpus/' + path)), xml = new TextDecoder().decode(readZip(data).get('word/document.xml')!.read());
  // Paragraphs with a mark in the middle: the text before it and after it.
  const wanted: { before: string; after: string }[] = [];
  for (const [, p] of xml.matchAll(/<w:p[ >](.*?)<\/w:p>/gs)) {
    if (p!.includes('<w:txbxContent') || p!.includes('w:instrText') || p!.includes('<w:br') || p!.includes('<w:tab/>') || p!.includes('wp:anchor') || p!.includes('w:del ') || p!.includes('w:vanish')) continue;
    const parts = p!.split('<w:lastRenderedPageBreak/>'); if (parts.length !== 2) continue;
    const text = (part: string): string => [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"');
    if (text(parts[0]!).trim().length > 3 && text(parts[1]!).trim().length > 3) wanted.push({ before: text(parts[0]!), after: text(parts[1]!) });
  }
  if (!wanted.length) continue;
  const layout = layoutDocument(await docx.read!(data, {}), { fonts, markup: 'final' }).finish(), seen = new Set<unknown>();
  const look = (story: StoryFragment): void => {
    for (const block of [...story.blocks, ...story.floats.flatMap((float) => float.content?.blocks ?? [])]) {
      if (block.type === 'table') { for (const row of block.rows) for (const cell of row.cells) look(cell.content); continue; }
      if (block.type !== 'paragraph' || seen.has(block.layout)) continue;
      seen.add(block.layout);
      const lines = block.layout.lines.map((line) => ({ line, text: line.fragments.map((f) => f.text ?? '').join('') })), whole = lines.map(({ text }) => text).join('').replace(/\s/g, '');
      const hit = wanted.find(({ before, after }) => (before + after).replace(/\s/g, '') === whole);
      if (!hit) continue;
      wanted.splice(wanted.indexOf(hit), 1);
      const at = hit.before.replace(/\s/g, '').length;
      let count = 0;
      for (const [i, { line, text }] of lines.entries()) {
        const length = text.replace(/\s/g, '').length;
        if (count === at) { same++; break; }
        if (count + length > at) {
          differ++;
          const font = line.fragments.find((f) => f.font)?.font, next = lines[i + 1]?.text.split(' ')[0] ?? '';
          const inLine = at - count, tail = text.replace(/\s+/g, ' ');
          console.log(path.slice(-50), '| line', i + 1, line.width.toFixed(2), 'of', block.width.toFixed(2), '| Word breaks', length - inLine, 'characters before our end |', tail.slice(0, 200).slice(-46), '| next', next.slice(0, 14), 'needs', font ? (fonts.width(' ' + next, font) + line.width - block.width).toFixed(2) : '', '| lines', lines.length, font?.family ?? '', font?.size ?? '', block.format.props.align ?? 'left');
          break;
        }
        count += length;
      }
    }
  };
  for (const page of layout.pages) for (const band of page.bands) for (const column of band.columns) look(column);
} catch (error) { console.log(path.slice(-50), String(error).slice(0, 100)); }
console.log(same, 'lines begin where Word begins one,', differ, 'do not');
