// How far apart Office puts the parts of a chart, in points or in heights of a line of the text in question. Taken from
// Excel's own layout of several hundred charts (tools/charts/office.ts), and for the newer kinds measured from the
// pictures that Word saves beside them.
export interface Measures {
  readonly titleTop: number;
  readonly titlePadding: readonly [beside: number, above: number, below: number];
  readonly titleWidth: number;             // the most it takes of the chart's
  readonly belowTitle: number;             // from there to the plot area
  readonly cornerWidth: number;            // of the names around a radar: of the chart's width
  readonly besideCube: number;             // from an edge of a box in three dimensions to its labels
  readonly majorTick: number;              // the length of ticks
  readonly minorTick: number;
  readonly margin: number;                 // around the plot area with its axes, and between it and the legend
  readonly slack: number;                  // how far labels beside an upright axis may stick out into that
  readonly labelEdge: number;              // between an axis' labels and the chart's edge
  readonly labelPadding: number;           // and between them and the axis' title
  readonly besideAxis: number;             // lines: between an axis and its labels, ticks included
  readonly belowAxis: number;
  readonly legendMargin: number;
  readonly legendRight: number;
  readonly legendWidth: number;            // the most a legend above or below the plot takes of the chart's width
  readonly rowGap: number;                 // between the rows of a legend
  readonly keyLead: number;                // lines: before a square in the legend, its size, and from there to the text
  readonly key: number;
  readonly keyGap: number;
  readonly markersInKeys?: 'even';         // all as large as a square is there, whatever they are in the plot
  readonly betweenEntries: number | 'even'; // 'even': as much as around them, a fifth of what they take themselves
  readonly inset: boolean;                 // whether there is room around the text of a data label
  readonly besideMark: number;             // between a bar or marker and its label
}

export const USUAL: Measures = {
  titleTop: 6, titlePadding: [3, 2, 1], cornerWidth: 0.2, besideCube: 6, majorTick: 3, minorTick: 2, titleWidth: 0.8, belowTitle: 11, margin: 11, slack: 6, labelEdge: 6.5, labelPadding: 1.5, besideAxis: 0.76, belowAxis: 0.52,
  legendMargin: 6, legendRight: 6, legendWidth: 0.9, rowGap: 5.9, keyLead: 0.225, key: 0.45, keyGap: 0.225, betweenEntries: 'even', inset: true, besideMark: 3,
};

export const NEWER: Measures = {
  titleTop: 5, titlePadding: [3, 2, 1], cornerWidth: 0.2, besideCube: 6, majorTick: 3, minorTick: 2, titleWidth: 0.92, belowTitle: 6, margin: 6.3, slack: 3.3, labelEdge: 5.3, labelPadding: 2, besideAxis: 0.57, belowAxis: 0.64,
  legendMargin: 7, legendRight: 6, legendWidth: 0.95, rowGap: 7.3, keyLead: 0, key: 0.55, keyGap: 0.37, betweenEntries: 7.5, inset: false, besideMark: 0,
};
