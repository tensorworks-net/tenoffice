// Handing fonts to the browser, for a canvas or SVG to draw with.

// The fonts of a window or of a worker.
export interface FaceSet { add(face: FontFace): unknown }
export const facesHere = (): FaceSet | undefined => globalThis.document?.fonts ?? (globalThis as { fonts?: FaceSet }).fonts;

// Fails if the browser finds something wrong with the font.
export async function addFace(set: FaceSet, family: string, data: Uint8Array<ArrayBuffer>, descriptors: FontFaceDescriptors): Promise<void> {
  set.add(await new FontFace(family, data, descriptors).load());
}
