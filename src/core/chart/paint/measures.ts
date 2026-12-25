// How far apart Office puts the parts of a chart, in points. Measured from pictures of Excel's charts, and for the newer
// kinds from those that Word saves beside them.
export interface Measures {
  readonly titleTop: number;
  readonly titleWidth: number;             // the most it takes of the chart's
  readonly belowTitle: number;             // from there to the plot area
  readonly margin: number;                 // around a plot area that nothing is next to
  readonly labels: Readonly<Record<'left' | 'right' | 'top' | 'bottom', number>>; // between an axis' labels and the chart's edge
  readonly axisTitle: number;              // between an axis' title and the edge
  readonly besideAxis: number;             // between an axis and its labels, ticks included
  readonly belowAxis: number;
  readonly legendMargin: number;
  readonly legendRight: number;
  readonly key: number;                    // the size of a square in the legend, of that of its letters
  readonly keyGap: number;                 // and from there to the text
  readonly betweenEntries: number;
  readonly inset: boolean;                 // whether there is room around the text of a data label
  readonly aboveBar: number;               // between a point and the label over it
}

export const USUAL: Measures = {
  titleTop: 9.7, titleWidth: 0.8, belowTitle: 11, margin: 13, labels: { left: 7.2, right: 7.2, top: 6, bottom: 6 }, axisTitle: 13, besideAxis: 9.6, belowAxis: 7,
  legendMargin: 7, legendRight: 8, key: 0.49, keyGap: 0.23, betweenEntries: 10, inset: true, aboveBar: 1.3,
};

export const NEWER: Measures = {
  titleTop: 5, titleWidth: 0.92, belowTitle: 6, margin: 6.3, labels: { left: 5.5, right: 5.5, top: 5, bottom: 5 }, axisTitle: 6, besideAxis: 6.3, belowAxis: 7,
  legendMargin: 7, legendRight: 6, key: 0.67, keyGap: 0.45, betweenEntries: 7.5, inset: false, aboveBar: 0,
};
