import { labFonts } from '../../tools/lab-fonts.ts';
const fonts = labFonts();
const letters = 'etaoinshrdlucmfwypvbgk';
let seed = 7; const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
const words = Array.from({ length: 4000 }, () => Array.from({ length: 3 + random(7) }, () => letters[random(letters.length)]).join(''));
for (const family of ['Carlito', 'Liberation Serif', 'Noto Naskh Arabic', 'Open Sans', 'Noto Sans Devanagari']) {
  const text = family.includes('Arabic') ? words.map((w) => [...w].map((c) => 'ابتثجحخدذرزسشصضطظعغفقكلم'[letters.indexOf(c)]).join('')) : family.includes('Deva') ? words.map((w) => [...w].map((c, i) => (i % 3 === 2 ? '\u094d' : 'कखगघङचछजझञटठडढणतथदधन'[letters.indexOf(c) % 19])).join('')) : words;
  for (const round of [0, 1]) {
    const font = { family, size: 10 + round, bold: round === 1 };
    const start = process.cpuUsage().user, wall = performance.now();
    for (const word of text) fonts.width(word, font, { features: ['-liga', '-clig'], ...(family.includes('Arabic') && { rtl: true }) });
    console.log(family, round, ((process.cpuUsage().user - start) / 4000).toFixed(1), 'µs a word,', ((performance.now() - wall) / 4).toFixed(1), 'wall');
  }
}
