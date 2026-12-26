// Draws charts from files, each beside what LibreOffice makes of it, on sheets to look at:
//
//   ./dev node tools/charts/show.ts [--alone] [--written] [--saved] [--each <n>] <out name> <file or file#part>…
//
// → ~/tenoffice/tmp/charts/<out name>-1.png… With --written LibreOffice gets the charts as this library writes them;
// with --saved the pictures are those that Office saved in the file, which it does for the newer kinds. For the file `new` there is a chart of every kind that can be created,
// for `edited` one for each of a number of commands.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { isExtended, writeChart } from '../../src/core/chart/chartml/part.ts';
import type { ChartEnvironment } from '../../src/core/chart/paint/environment.ts';
import { paintChart } from '../../src/core/chart/paint/paint.ts';
import { OFFICE_THEME } from '../../src/core/drawing/office-theme.ts';
import { MediaWriter } from '../../src/core/drawing/ooxml/context.ts';
import { writeTheme } from '../../src/core/drawing/ooxml/theme.ts';
import { Package } from '../../src/core/package/opc.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import { formatValue } from '../../src/sheets/number/index.ts';
import { canvas, decodeImage, fonts, paintOptions } from '../environment.ts';
import { chartsIn, type FoundChart } from './find.ts';
import { edits } from './edits.ts';
import { gallery } from './gallery.ts';

const SCALE = 1.5, SOFFICE = 'soffice';
const out = join(homedir(), 'tenoffice/tmp/charts');
mkdirSync(out, { recursive: true });

export type DrawnChart = Pick<FoundChart, 'chart' | 'width' | 'height' | 'theme' | 'media' | 'transparent'>;

export async function chartEnvironment({ theme, media, transparent }: DrawnChart): Promise<ChartEnvironment> {
  const everything = await loadImages(media, Object.keys(media).filter((id) => media[id]!.type.startsWith('image/')), { decode: decodeImage, fonts });
  return {
    fonts, transparentCharts: transparent, ...(theme && { theme, colors: { theme: theme.colors } }),
    images: (id) => { const image = everything.get(id); return image && { width: image.width * 0.75, height: image.height * 0.75 }; },
    formatNumber: (value, format, date1904) => formatValue(value, format, { ...(date1904 && { date1904 }) }).text,
  };
}

export async function drawChart(found: DrawnChart, scale = SCALE) {
  const { chart, width, height, media } = found, { canvas: picture, context } = canvas(width * scale, height * scale);
  const scene = paintChart(chart, width, height, await chartEnvironment(found));
  context.scale(scale, scale);
  paintScene(context, scene, { ...paintOptions, crisp: true, images: await loadImages(media, imagesIn(scene), { decode: decodeImage, fonts }) });
  return picture;
}

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main', A = 'http://schemas.openxmlformats.org/drawingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.';
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const emus = (points: number): number => Math.round(points * 12700);

// A presentation with a chart on each slide, at the top left.
export function presentation(charts: readonly FoundChart[], written: boolean): Uint8Array<ArrayBuffer> {
  const target = new Package(), width = Math.max(...charts.map((chart) => chart.width), 72), height = Math.max(...charts.map((chart) => chart.height), 72);
  const main = '/ppt/presentation.xml', master = '/ppt/slideMasters/slideMaster1.xml', layout = '/ppt/slideLayouts/slideLayout1.xml', theme = '/ppt/theme/theme1.xml';
  target.relate('', 'officeDocument', main);
  const [{ source, themePart }] = charts as [FoundChart];
  target.set(theme, 'application/vnd.openxmlformats-officedocument.theme+xml', themePart === undefined ? writeTheme(OFFICE_THEME, { package: target, source: theme, media: new MediaWriter(target, {}, '/ppt') }) : source.data(themePart)!);
  const map = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
  target.set(master, `${TYPE}slideMaster+xml`, `<p:sldMaster xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMap ${map}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="${target.relate(master, 'slideLayout', layout)}"/></p:sldLayoutIdLst></p:sldMaster>`);
  target.relate(master, 'theme', theme);
  target.set(layout, `${TYPE}slideLayout+xml`, `<p:sldLayout xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}" type="blank"><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld></p:sldLayout>`);
  target.relate(layout, 'slideMaster', master);
  const copied = new Map<Package, Map<string, string>>();       // files name their parts alike: each has a directory
  const copy = (from: Package, part: string): string => {
    const names = copied.get(from) ?? new Map<string, string>(), known = names.get(part);
    if (known) return known;
    copied.set(from, names);
    const name = part.replace(/^\/[^/]+/, `/ppt/${[...copied.keys()].indexOf(from) + 1}`);
    names.set(part, name);
    target.set(name, from.type(part), from.data(part)!);
    for (const { id, type, target: to, external } of from.relationships(part)) {
      if (external) target.relate(name, type, to, { id, external }); else if (from.has(to)) target.relate(name, type, copy(from, to), { id });
    }
    return name;
  };
  const slides = charts.map((found, i) => {
    const slide = `/ppt/slides/slide${i + 1}.xml`, extended = isExtended(found.chart);
    const id = written ? writeChart(found.chart, '/ppt/charts', { package: target, source: slide, media: new MediaWriter(target, found.media, '/ppt') })
      : target.relate(slide, extended ? 'http://schemas.microsoft.com/office/2014/relationships/chartEx' : 'chart', copy(found.source, found.part));
    const uri = extended ? 'http://schemas.microsoft.com/office/drawing/2014/chartex' : 'http://schemas.openxmlformats.org/drawingml/2006/chart';
    const inner = extended ? `<cx:chart xmlns:cx="${uri}" r:id="${id}"/>` : `<c:chart xmlns:c="${uri}" r:id="${id}"/>`;
    const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="${emus(found.width)}" cy="${emus(found.height)}"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">${inner}</a:graphicData></a:graphic></p:graphicFrame>`;
    target.set(slide, `${TYPE}slide+xml`, `<p:sld xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>${TREE}${frame}</p:spTree></p:cSld></p:sld>`);
    target.relate(slide, 'slideLayout', layout);
    return target.relate(main, 'slide', slide);
  });
  target.set(main, `${TYPE}presentation.main+xml`, `<p:presentation xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${target.relate(main, 'slideMaster', master)}"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((id, i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${emus(width)}" cy="${emus(height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  return target.write();
}

// LibreOffice's picture of each, at the scale.
export async function theirs(charts: readonly FoundChart[], written: boolean, scale = SCALE) {
  const directory = mkdtempSync(join(out, 'lo-'));
  try {
    writeFileSync(join(directory, 'charts.pptx'), presentation(charts, written));
    execFileSync('timeout', ['300', SOFFICE, '--headless', `-env:UserInstallation=file://${directory}/profile`, '--convert-to', 'pdf', '--outdir', directory, join(directory, 'charts.pptx')], { stdio: 'ignore' });
    execFileSync('pdftoppm', ['-png', '-r', String(72 * scale), join(directory, 'charts.pdf'), join(directory, 'page')]);
    const digits = String(charts.length).length;
    return await Promise.all(charts.map((_, i) => loadImage(readFileSync(join(directory, `page-${String(i + 1).padStart(digits, '0')}.png`))).catch(() => undefined)));
  } catch {
    return charts.map(() => undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) {
  const given = process.argv.slice(2), alone = given.includes('--alone'), written = given.includes('--written'), saved = given.includes('--saved'), at = given.indexOf('--each');
  const each = at >= 0 ? Number(given[at + 1]) : 12;
  const [name = 'charts', ...files] = given.filter((argument, i) => !argument.startsWith('--') && (at < 0 || i !== at + 1));
  const pairs: { ours: Awaited<ReturnType<typeof drawChart>>; other: Awaited<ReturnType<typeof theirs>>[number]; found: FoundChart; label: string }[] = [];
  for (const argument of files) {
    const [file = '', part] = argument.split('#'), path = file.startsWith('/') ? file : join(homedir(), 'tenoffice/corpus', file);
    const found = (file === 'new' ? gallery() : file === 'edited' ? edits() : chartsIn(path)).filter((one) => (!part || one.part.endsWith(part)) && (!saved || one.saved));
    const others = alone || !found.length ? [] : saved ? await Promise.all(found.map((one) => loadImage(one.saved!))) : await theirs(found, written || file === 'new' || file === 'edited');
    for (const [i, one] of found.entries()) pairs.push({ ours: await drawChart(one), other: others[i], found: one, label: `${file.split('/').at(-1)} ${one.part.split('/').at(-1)}` });
  }
  const columns = alone ? 3 : 2;
  for (let sheet = 0; sheet * each < pairs.length; sheet++) {
    const shown = pairs.slice(sheet * each, (sheet + 1) * each), width = Math.max(...shown.map(({ ours }) => ours.width)) + 8;
    const places: [number, number][] = [];
    let y = 0;
    const perRow = alone ? columns : 1;
    for (let i = 0; i < shown.length; i += perRow) {
      const row = shown.slice(i, i + perRow);
      row.forEach((_, j) => places.push([j * width, y]));
      y += Math.max(...row.map(({ ours }) => ours.height)) + 20;
    }
    const { canvas: picture, context } = canvas(width * columns, y, '#ddd');
    for (const [i, { ours, other, found, label }] of shown.entries()) {
      const [x, top] = places[i]!;
      const drawn = picture.getContext('2d');
      drawn.drawImage(ours, x, top + 14);
      if (!alone && other) drawn.drawImage(other, 0, 0, found.width * SCALE, found.height * SCALE, width, top + 14, found.width * SCALE, found.height * SCALE);
      context.fillStyle = '#a00';
      context.font = '11px "Liberation Sans"';
      context.fillText(label, x + 2, top + 10);
    }
    writeFileSync(join(out, `${name}-${sheet + 1}.png`), picture.toBuffer('image/png'));
  }
  console.log(`${pairs.length} charts`);
}
