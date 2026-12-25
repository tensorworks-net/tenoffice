import { index, labFonts } from '../../tools/lab-fonts.ts';
for (const family of ['Open Sans', 'Noto Sans Thai']) for (const f of index.families[family]!.faces) if (f.weight === 400 && f.stretch === 100) console.log(family, JSON.stringify(f));
const fonts = labFonts();
for (const [family, text] of [['Open Sans', 'AVATAR'], ['Open Sans', 'Wolves,'], ['Noto Sans Thai', 'ภาษาไทย']] as const) for (const features of [[], ['-kern']]) console.log(family, text, features.join(), fonts.width(text, { family, size: 11, bold: false, italic: false } as never, { features }), JSON.stringify(fonts.resolve(family)));
