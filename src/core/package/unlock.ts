// Files with a password, for the readers and writers of the formats inside. The ciphers are loaded only if there is one.
import { isZip, type ZipEntry, type ZipFile } from './zip.ts';

// The package itself: an OOXML file with a password is a compound file that holds it. Without a password, those that
// Office uses by itself are tried.
export async function unlockOoxml(data: Uint8Array, password?: string): Promise<Uint8Array> {
  if (isZip(data)) return data;
  const { isCfb, isEncryptedOoxml, readCfb } = await import('./cfb.ts'), file = isCfb(data) ? readCfb(data) : undefined;
  return file && isEncryptedOoxml(file) ? (await import('./crypto/ooxml.ts')).decryptOoxml(file, password) : data;
}

// OpenDocument encrypts each part, and says so in the manifest.
export async function unlockOdf(entries: ReadonlyMap<string, ZipEntry>, password?: string): Promise<ReadonlyMap<string, ZipEntry>> {
  const manifest = entries.get('META-INF/manifest.xml');
  const encrypted = manifest && new TextDecoder().decode(manifest.read()).includes('encryption-data');
  return encrypted ? (await import('./crypto/odf.ts')).decryptOdf(entries, password) : entries;
}

export async function lockOoxml(data: Uint8Array<ArrayBuffer>, password?: string): Promise<Uint8Array<ArrayBuffer>> {
  return password ? (await import('./crypto/ooxml.ts')).encryptOoxml(data, password) : data;
}

export async function lockOdf(files: ZipFile[], password?: string): Promise<ZipFile[]> {
  return password ? (await import('./crypto/odf.ts')).encryptOdf(files, password) : files;
}
