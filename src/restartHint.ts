import * as fs from 'fs';
import * as path from 'path';

/**
 * "Restart for x.y.z" (0.4.19, owner 12-18: "if we have a new version why don't I see an update button?").
 * When the editor installs a newer build of this extension (a store update, or `code --install-extension`), open
 * windows keep running the old code until their extensions restart, and the editor says so only inside the
 * Extensions view. The strip looks in its own extensions folder for a newer build of itself and offers a chip that
 * restarts the extensions. It reads folder names only.
 */

function parts(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function newer(a: string, b: string): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The newest version among folder names `<id>-<x.y.z>` (an optional `-<platform>` suffix is allowed) that beats `running`. */
export function newerInstalled(names: string[], id: string, running: string): string | null {
  const prefix = id.toLowerCase() + '-';
  let best: string | null = null;
  for (const n of names) {
    if (!n.toLowerCase().startsWith(prefix)) continue;
    // A plain version, or a version plus a platform suffix (win32-x64, darwin-arm64, universal...); a pre-release is never offered.
    const m = /^(\d+\.\d+\.\d+)(?:-(?:win32|linux|darwin|alpine|web|universal)[\w-]*)?$/.exec(n.slice(prefix.length));
    if (!m) continue;
    const v = m[1];
    if (newer(v, running) && (!best || newer(v, best))) best = v;
  }
  return best;
}

/** Look next to the running extension's folder. Null when nothing newer is there or the folder cannot be read. */
export function findNewerInstall(extensionPath: string | undefined, id: string, running: string): string | null {
  if (!extensionPath || !running) return null;
  try {
    const parent = path.dirname(extensionPath);
    const pre = id.toLowerCase() + '-';
    const names = fs.readdirSync(parent).filter((n) => n.toLowerCase().startsWith(pre)).filter((n) => {
      try { return fs.statSync(path.join(parent, n)).isDirectory() && fs.existsSync(path.join(parent, n, 'package.json')); } catch { return false; }
    });
    return newerInstalled(names, id, running);
  } catch {
    return null;
  }
}
