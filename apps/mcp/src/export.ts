import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { BRIDGE_EXPORT_CHUNK } from '@cuecast/protocol';
import type { Bridge } from './bridge';

/** ~/Movies/Cuecast on macOS, ~/Videos/Cuecast elsewhere. */
export function defaultExportDir(): string {
  return join(homedir(), platform() === 'darwin' ? 'Movies' : 'Videos', 'Cuecast');
}

export function safeName(name: string): string {
  return (
    name
      // Control characters are matched on purpose: they must never reach a file name.
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'recording'
  );
}

const extFor = (mime: string) => (mime.includes('mp4') ? '.mp4' : '.webm');

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

/**
 * Where to write: a given file path is used as is (an extension is added if missing), a given
 * directory or a path ending in "/" gets the default file name inside it.
 */
async function targetPath(
  requested: string | undefined,
  title: string,
  mime: string,
): Promise<string> {
  const fileName = `${safeName(title)}${extFor(mime)}`;
  if (!requested) return join(defaultExportDir(), fileName);
  const p = resolve(expandHome(requested));
  const isDir =
    requested.endsWith('/') ||
    (await stat(p)
      .then((s) => s.isDirectory())
      .catch(() => false));
  if (isDir) return join(p, fileName);
  return extname(p) ? p : `${p}${extFor(mime)}`;
}

/** Never overwrite: "Demo.mp4" becomes "Demo (2).mp4". */
async function uniquePath(p: string): Promise<string> {
  const ext = extname(p);
  const base = p.slice(0, p.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? p : `${base} (${i})${ext}`;
    if (!(await stat(candidate).catch(() => null))) return candidate;
  }
  throw new Error('Too many files with the same name');
}

/**
 * Pulls a recording from the browser in 1 MB chunks and writes it to disk. Writes to a temp file
 * first so a failed export never leaves a truncated video behind.
 */
export async function exportRecording(
  bridge: Bridge,
  recordingId: string,
  requestedPath?: string,
): Promise<{ path: string; sizeBytes: number; mime: string }> {
  const first = await bridge.request(
    'read',
    { recordingId, offset: 0, length: BRIDGE_EXPORT_CHUNK },
    30_000,
  );
  const finalPath = await uniquePath(await targetPath(requestedPath, first.title, first.mime));
  if (!isAbsolute(finalPath)) throw new Error('Export path must be absolute');
  await mkdir(dirname(finalPath), { recursive: true });
  const tmp = `${finalPath}.part`;

  const out = createWriteStream(tmp);
  const write = (buf: Buffer) =>
    new Promise<void>((res, rej) => out.write(buf, (err) => (err ? rej(err) : res())));
  try {
    let chunk = first;
    let offset = 0;
    for (;;) {
      const buf = Buffer.from(chunk.data, 'base64');
      await write(buf);
      offset += buf.length;
      if (chunk.eof || buf.length === 0) break;
      chunk = await bridge.request(
        'read',
        { recordingId, offset, length: BRIDGE_EXPORT_CHUNK },
        30_000,
      );
    }
    await new Promise<void>((res, rej) =>
      out.end((err?: Error | null) => (err ? rej(err) : res())),
    );
    if (offset !== first.size)
      throw new Error(`Export incomplete: got ${offset} of ${first.size} bytes`);
    await rename(tmp, finalPath);
    return { path: finalPath, sizeBytes: offset, mime: first.mime };
  } catch (e) {
    out.destroy();
    await rm(tmp, { force: true });
    throw e;
  }
}
