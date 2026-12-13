/**
 * A program in a link: the URL fragment `program/<data>`, where `<data>` is
 * the program compressed (deflate) and written in base64url. Nothing is
 * stored anywhere: the link is the program.
 *
 *   #program/S0ksSs0rUchIzcnJBwA
 */

export const PROGRAM_PREFIX = 'program/';

export async function programToFragment(code: string): Promise<string> {
  const bytes = await transform(
    new TextEncoder().encode(code),
    new CompressionStream('deflate-raw'),
  );
  return PROGRAM_PREFIX + toBase64Url(bytes);
}

/** The program of a fragment made by `programToFragment`. Throws if it is damaged. */
export async function programFromFragment(fragment: string): Promise<string> {
  const bytes = fromBase64Url(fragment.slice(PROGRAM_PREFIX.length));
  return new TextDecoder('utf-8', { fatal: true }).decode(
    await transform(bytes, new DecompressionStream('deflate-raw')),
  );
}

async function transform(
  input: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const writer = stream.writable.getWriter();
  // Not awaited: the stream gives no room to write until its output is read.
  // A failure shows when reading too.
  writer
    .write(input)
    .then(() => writer.close())
    .catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = stream.readable.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunks.push(next.value);
    length += next.value.length;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
