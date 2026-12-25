// Plays Windows metafiles, [MS-WMF]: what EMF was in 16 bits. A file does not say how large it is, only what its
// coordinates run over; most begin with a header that does ("placeable"), others get their size from who shows them.
import type { Rgba } from '../color.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { contentBounds } from '../paint/bounds.ts';
import type { Matrix } from '../paint/scene.ts';
import { decodeBytes } from './charsets.ts';
import { ascii } from './jpeg.ts';
import { readDib, type Color } from './dib.ts';
import { createPen, PIXEL, type Brush, type Tool } from './gdi-tools.ts';
import { ANISOTROPIC, Gdi, type Pair } from './gdi.ts';
import { cropRaster, createRaster, type Raster } from './raster.ts';
import { join } from './png.ts';
import { Reader } from './reader.ts';
import { Recorder, type Picture } from './recorder.ts';
import { COPY } from './rop.ts';
