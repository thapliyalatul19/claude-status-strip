import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * File rules shared by every place the extension reads or writes a file it did not create this second.
 * No network here. The rules: refuse network-style paths before any file call, refuse links
 * where a link makes no sense, check the OPENED file (not the name) is a regular file of a sane size, and
 * create temporary files with a random name that must not already exist.
 */

/** A path that starts with two slashes (UNC share, \\?\ and \\.\ forms, //host/x) can start a network login or hang. */
export function isRemotePath(p: string): boolean {
  return /^[\\/]{2}/.test(p);
}

const O_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0);

/** The folder that bounds a link check for `file`: the user's home folder when the file is inside it, else the folder above the file's own folder. */
export function defaultBase(file: string): string {
  const home = path.resolve(os.homedir());
  const rel = path.relative(home, path.resolve(file));
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? home : path.dirname(path.dirname(path.resolve(file)));
}

/**
 * True when `target` is not under `base`, or any existing part of the path below `base` (down to and including `target`) is a
 * symbolic link or a Windows junction, or cannot be examined. `base` itself is trusted. A part that does not exist yet ends the walk.
 */
export function linkBetween(base: string, target: string): boolean {
  const b = path.resolve(base);
  const rel = path.relative(b, path.resolve(target));
  if (rel === '') return false;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
  let cur = b;
  for (const part of rel.split(path.sep)) {
    if (!part) continue;
    cur = path.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch (e: any) {
      return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? false : true;
    }
  }
  return false;
}

export interface Opened {
  fd: number;
  size: number;
  mtimeMs: number;
}

/**
 * Open a regular file for reading and only then judge it: the OPENED handle must be a regular file, no part of the path below
 * `base` may be a link (checked after the open, so a swap between a check and the open is seen), and the name must still lead to
 * the very file that was opened. Null when any of that fails; the caller closes `fd` otherwise.
 */
export function openChecked(file: string, base?: string): Opened | null {
  if (isRemotePath(file)) return null;
  // Found in an independent review: check the parent chain BEFORE the open, so a linked path is never opened; the check after the open stays (it closes the race).
  if (base !== undefined && linkBetween(base, file)) return null;
  let fd = -1;
  try {
    fd = fs.openSync(file, O_FLAGS);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error('not a regular file');
    if (base !== undefined && linkBetween(base, file)) throw new Error('link in path');
    const a = fs.fstatSync(fd, { bigint: true });
    const b = fs.lstatSync(file, { bigint: true });
    if (b.isSymbolicLink() || (a.ino !== BigInt(0) && (a.ino !== b.ino || a.dev !== b.dev))) throw new Error('name no longer leads to the opened file');
    return { fd, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    if (fd >= 0) try { fs.closeSync(fd); } catch { /* closed */ }
    return null;
  }
}

/** The whole text of a small regular file, or null: remote path, a link anywhere below `base`, not a regular file, over `maxBytes`, or unreadable. `base` defaults to the home folder (or the folder above the file's own). */
export function readCapped(file: string, maxBytes: number, base: string = defaultBase(file)): string | null {
  const o = openChecked(file, base);
  if (!o) return null;
  try {
    if (o.size > maxBytes) return null;
    const buf = Buffer.alloc(o.size);
    let got = 0;
    while (got < o.size) {
      const r = fs.readSync(o.fd, buf, got, o.size - got, got);
      if (r <= 0) break;
      got += r;
    }
    return buf.toString('utf8', 0, got);
  } catch {
    return null;
  } finally {
    try { fs.closeSync(o.fd); } catch { /* closed */ }
  }
}

/** A real path that still points at a network share (a UNC form), as opposed to the long-path spelling of a drive path. */
function remoteReal(p: string): boolean {
  return isRemotePath(p) && !/^[\\/]{2}\?[\\/][A-Za-z]:/.test(p);
}

/**
 * The real path of a transcript when it is a `.jsonl` regular file inside `root`, else null. `root` itself and every part of the
 * path from `base` down to the file must be a plain folder or file: a link or junction anywhere makes it null (a relocated projects folder is not supported).
 */
export function resolveContained(file: string, root: string, base: string = path.dirname(root)): string | null {
  if (!file || isRemotePath(file) || isRemotePath(root) || !/\.jsonl$/i.test(file)) return null;
  try {
    if (linkBetween(base, root) || linkBetween(root, file)) return null;
    const realRoot = fs.realpathSync.native(root);
    const real = fs.realpathSync.native(file);
    if (remoteReal(realRoot) || remoteReal(real)) return null;
    const rel = path.relative(realRoot, real);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Create `dir` (and parents) but refuse when any part from `base` down is a link. */
export function ensurePlainDir(dir: string, base: string = defaultBase(dir)): void {
  if (linkBetween(base, dir)) throw new Error('folder is a link');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (linkBetween(base, dir)) throw new Error('folder is a link');
}

/** Write `data` to `target` through a new random-named file in the same folder, then rename it over `target`. A link at `target` is replaced, never written through; a link in the folder path is refused. */
export function writeViaTemp(target: string, data: string | Buffer, mode = 0o600, base: string = defaultBase(target)): void {
  const dir = path.dirname(target);
  if (linkBetween(base, dir)) throw new Error('folder is a link');
  const tmp = path.join(dir, `.${path.basename(target)}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'wx', mode);
  try {
    try {
      const a = fs.fstatSync(fd, { bigint: true });
      const b = fs.lstatSync(tmp, { bigint: true });
      if (linkBetween(base, dir) || b.isSymbolicLink() || (a.ino !== BigInt(0) && a.ino !== b.ino)) throw new Error('folder is a link');
      fs.writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* gone */ }
    throw e;
  }
}
