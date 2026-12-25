import { labFonts } from '../tools/lab-fonts.ts';
for (const options of [{ likeOffice: true, lineMeasures: 'windows' }, { likeOffice: false, lineMeasures: 'hhea' }, { likeOffice: true, lineMeasures: 'hhea' }, { likeOffice: false, lineMeasures: 'windows' }] as const) {
  const fonts = labFonts(options);
  console.log(JSON.stringify(options));
  for (const family of ['Times New Roman', 'Arial', 'Calibri', 'Courier New', 'Cambria']) console.log('  ', family, JSON.stringify(fonts.metrics({ family, size: 1000 } as never)));
}
