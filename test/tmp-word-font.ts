// Temporary: the vertical measures of fonts.
import { labFonts } from '../tools/lab-fonts.ts';
const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' }); // as Word has them
for (const family of process.argv.slice(2)) console.log(family, JSON.stringify(fonts.metrics({ family, size: 100 } as never)), JSON.stringify(fonts.metrics({ family, size: 100 } as never, '\uf0b7')));
