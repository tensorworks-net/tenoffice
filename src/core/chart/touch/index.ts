// A chart that somebody can touch: what is under the pointer, what there is to say about it, what a click takes, where the arrow
// keys go, and a series that stands out from the others. All of it is data about the scene that is painted, for a page as for
// those who only hear it, and needs nothing of what edits charts.
//
//   const chart = layoutChart(drawing.chart, width, height, environment);                 // core/chart/paint
//   const part = hitTest(chart, x, y);                                                    // under the pointer
//   const { name, description } = describePart(drawing.chart, part, ENGLISH, format);     // "Sales, May" and "1,250", for a box beside it
//   const scene = highlighted(drawing.chart, chart.scene, part);                          // the other series are pale
//   selected = clicked(part, selected);                                                   // first the series, then the point
//   selected = nextPart(elementsIn(chart), selected, 'right');                            // with the arrow keys
//   announcer.say(announceThing({ role: 'picture', ...describePart(…), box: boundsOfElement(chart, selected) })); // core/access
export { boundsOfElement, elementsIn, hitTest } from '../paint/hit.ts';
export { describePart, type DescribedPart } from './describe.ts';
export { highlighted } from './highlight.ts';
export { clicked, meantBy, nextPart, ownerOf, type ChartPart } from './parts.ts';
