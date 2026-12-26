// The artistic effects of Office 2010 by the names that files have for them. Each has one number in a scale of its own, from 0 to `most`,
// and `usual` if a file says nothing; and lets as much of the picture through as `transparency` says. What they do is in
// core/image/effects.
export interface ArtisticScale {
  readonly name: string;                   // in Office's gallery
  readonly attribute: string;
  readonly most: number;
  readonly usual: number;
  readonly transparency?: number;
}

// In the order of the gallery.
export const ARTISTIC_EFFECTS = {
  artisticMarker: { name: 'Marker', attribute: 'size', most: 100, usual: 97 },
  artisticPencilGrayscale: { name: 'Pencil Grayscale', attribute: 'pencilSize', most: 100, usual: 27 },
  artisticPencilSketch: { name: 'Pencil Sketch', attribute: 'pressure', most: 100, usual: 22 },
  artisticLineDrawing: { name: 'Line Drawing', attribute: 'pencilSize', most: 100, usual: 0, transparency: 0.25 },
  artisticChalkSketch: { name: 'Chalk Sketch', attribute: 'pressure', most: 4, usual: 0 },
  artisticPaintStrokes: { name: 'Paint Strokes', attribute: 'intensity', most: 10, usual: 5 },
  artisticPaintBrush: { name: 'Paint Brush', attribute: 'brushSize', most: 10, usual: 2 },
  artisticGlowDiffused: { name: 'Glow Diffused', attribute: 'intensity', most: 10, usual: 5 },
  artisticBlur: { name: 'Blur', attribute: 'radius', most: 100, usual: 10 },
  artisticLightScreen: { name: 'Light Screen', attribute: 'gridSize', most: 10, usual: 4 },
  artisticWatercolorSponge: { name: 'Watercolor Sponge', attribute: 'brushSize', most: 10, usual: 2 },
  artisticFilmGrain: { name: 'Film Grain', attribute: 'grainSize', most: 100, usual: 40 },
  artisticMosiaicBubbles: { name: 'Mosaic Bubbles', attribute: 'pressure', most: 100, usual: 14 }, // as the schema spells it
  artisticGlass: { name: 'Glass', attribute: 'scaling', most: 100, usual: 34 },
  artisticCement: { name: 'Cement', attribute: 'crackSpacing', most: 100, usual: 24 },
  artisticTexturizer: { name: 'Texturizer', attribute: 'scaling', most: 100, usual: 34 },
  artisticCrisscrossEtching: { name: 'Crisscross Etching', attribute: 'pressure', most: 100, usual: 30, transparency: 0.75 },
  artisticPastelsSmooth: { name: 'Pastels Smooth', attribute: 'scaling', most: 100, usual: 34 },
  artisticPlasticWrap: { name: 'Plastic Wrap', attribute: 'smoothness', most: 10, usual: 5 },
  artisticCutout: { name: 'Cutout', attribute: 'numberOfShades', most: 6, usual: 2 },
  artisticPhotocopy: { name: 'Photocopy', attribute: 'detail', most: 10, usual: 3, transparency: 0.3 },
  artisticGlowEdges: { name: 'Glow Edges', attribute: 'smoothness', most: 10, usual: 3, transparency: 0.15 },
} as const satisfies Readonly<Record<string, ArtisticScale>>;
export type ArtisticName = keyof typeof ARTISTIC_EFFECTS;
