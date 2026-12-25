import { cases } from '../text.cases.ts';
import { layoutParagraph } from '../../src/core/text/layout.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
for (const { name, paragraphs, width = 300 } of cases.filter(({ name }) => name.includes(process.argv[2] ?? ''))) {
  for (const paragraph of paragraphs) { process.stdout.write(`${name} ... `); console.log(layoutParagraph(paragraph, { fonts: fixedFonts(), width }).lines.length); }
}
