// The color profile that is in a picture: what its numbers mean (ICC.1). Office and browsers go by it, and most phones make
// photos whose colors look dull without it, so a PDF needs it as well.
import { entryOf } from '../../entries.ts';
import { ascii, isJpeg, segments } from '../../image/jpeg.ts';
import { isPng, readPng } from '../../image/png.ts';
import { concat } from '../../package/bytes.ts';
import { unzlib } from '../../package/inflate.ts';

// Undefined if there is none for colors of so many channels.
export function profileIn(picture: Uint8Array, channels: number): Uint8Array | undefined {
  const profile = isJpeg(picture) ? inJpeg(picture) : isPng(picture) ? inPng(picture) : undefined;
  return profile && channelsOf(profile) === channels ? profile : undefined;
}

// In pieces, each with its number and how many there are.
function inJpeg(picture: Uint8Array): Uint8Array | undefined {
  const pieces = [...segments(picture)].filter(({ marker, body }) => marker === 0xe2 && ascii(body, 0, 12) === 'ICC_PROFILE\0');
  return pieces.length ? concat(pieces.sort((a, b) => a.body[12]! - b.body[12]!).map(({ body }) => body.subarray(14))) : undefined;
}

// Behind a name, a zero and the method of compression, of which there is but one.
function inPng(picture: Uint8Array): Uint8Array | undefined {
  const { profile } = readPng(picture), name = profile?.indexOf(0) ?? -1;
  try {
    return name > 0 ? unzlib(profile!.subarray(name + 2)) : undefined;
  } catch {
    return undefined;
  }
}

const CHANNELS: Readonly<Record<string, number>> = { 'GRAY': 1, 'RGB ': 3, 'CMYK': 4 };
const DEVICES = ['mntr', 'scnr', 'prtr', 'spac'];

const channelsOf = (profile: Uint8Array): number | undefined =>
  (profile.length > 128 && ascii(profile, 36, 4) === 'acsp' && DEVICES.includes(ascii(profile, 12, 4)) ? entryOf(CHANNELS, ascii(profile, 16, 4)) : undefined);
