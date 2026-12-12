import * as fs from 'fs';
import * as path from 'path';

/**
 * A small file that says this VS Code window is running the strip. With claudeStatusStrip.heartbeatFolder empty (the
 * default) nothing is written. With a folder named, `<process id>-claude-status-strip.json` is written there at start and
 * every 30 seconds, and removed when the strip stops. The file holds the versions, the process id, the session id and the time;
 * nothing else. It is written to a temporary name first and renamed, so a reader never sees half a file.
 */

export const HEARTBEAT_MS = 30 * 1000;

export interface HeartbeatDeps {
  /** The folder setting, read on every beat so a changed setting takes effect. */
  folder: () => string;
  shellVersion: string;
  coreVersion: string;
  sessionId: string;
  pid?: number;
  now?: () => Date;
  setInterval?: (f: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
}

export interface Heartbeat {
  /** Write now (or remove the file when the folder setting went empty). */
  beat(): void;
  dispose(): void;
}

/** The version in the package.json that sits next to the running code (the core's own, not the shell's). */
export function ownVersion(dir: string): string {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, '..', 'package.json'), 'utf8')) as { version?: unknown };
    return typeof j.version === 'string' ? j.version : '';
  } catch {
    return '';
  }
}

/** Never throws. */
export function startHeartbeat(deps: HeartbeatDeps): Heartbeat {
  const pid = deps.pid ?? process.pid;
  const setTimer = deps.setInterval || ((f: () => void, ms: number) => setInterval(f, ms));
  const clearTimer = deps.clearInterval || ((t: unknown) => clearInterval(t as NodeJS.Timeout));
  let written = '';
  let dead = false;

  const remove = (): void => {
    if (!written) return;
    const file = written;
    written = '';
    try { fs.rmSync(file, { force: true }); } catch { /* best-effort */ }
  };

  const beat = (): void => {
    if (dead) return;
    try {
      const folder = deps.folder();
      if (typeof folder !== 'string' || !folder.trim()) { remove(); return; }
      const file = path.join(folder, pid + '-claude-status-strip.json');
      if (written && written !== file) remove();
      fs.mkdirSync(folder, { recursive: true });
      const body = JSON.stringify({
        extension: 'claude-status-strip',
        shellVersion: deps.shellVersion,
        coreVersion: deps.coreVersion,
        pid,
        sessionId: deps.sessionId,
        ts: (deps.now ? deps.now() : new Date()).toISOString()
      });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, body);
      fs.renameSync(tmp, file);
      written = file;
    } catch {
      /* an unwritable folder must never reach the user */
    }
  };

  beat();
  const timer = setTimer(beat, HEARTBEAT_MS);
  return {
    beat,
    dispose: () => {
      dead = true;
      clearTimer(timer);
      remove();
    }
  };
}
