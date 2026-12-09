#!/usr/bin/env node
// Status line command for Claude Code. Claude Code runs it after each reply and sends one JSON object on
// stdin (https://code.claude.com/docs/en/statusline). This script:
//   1. copies the usage windows from `rate_limits` into a small file the VS Code extension watches,
//   2. prints a short status line (or, with --then, the output of the status line command you already had).
// No dependencies. It never makes a network request. It reads stdin (stops at 1 MiB; it never reads or holds more) and the usage file it wrote
// last time (at most 64 KB; only to keep the numbers already there when a new input has none). With --then it runs
// the command YOU give it, with the same input; what that command does is up to you, not this script.
//
//   node status-strip-statusline.js [--then "<command>"] [--out <file>]
//
// The usage file is `usage.json` in ~/.claude-status-strip/ unless --out or CLAUDE_STATUS_STRIP_FILE is set.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULT_DIR = path.join(os.homedir(), '.claude-status-strip');
const DEFAULT_FILE = path.join(DEFAULT_DIR, 'usage.json');
const THEN_TIMEOUT_MS = 5000;
const MAX_STDIN_BYTES = 1 << 20;
const MAX_PREV_BYTES = 64 * 1024;
const MAX_THEN_OUTPUT = 64 * 1024;
const MAX_TIME_MS = 7.3e12; // about the year 2200
const MAX_TEXT = 80;

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

/** One window from the status-line input: percent used (0-100) and its reset time as an ISO string. */
function windowOf(w) {
  const pct = num(w && w.used_percentage);
  if (pct === null) return { pct: null, resetsAt: null };
  const secs = num(w.resets_at);
  return {
    pct: Math.max(0, Math.min(100, pct)),
    resetsAt: secs !== null && secs >= 0 && secs * 1000 <= MAX_TIME_MS ? new Date(secs * 1000).toISOString() : null
  };
}

/**
 * What the Context chip needs about the active session, from the documented status-line fields
 * transcript_path, model.id, context_window.context_window_size and context_window.used_percentage.
 * Null when the input carries none of them.
 */
function contextOf(input) {
  if (!input || typeof input !== 'object') return null;
  const cw = input.context_window && typeof input.context_window === 'object' ? input.context_window : {};
  const size = num(cw.context_window_size);
  const str = (v, max = MAX_TEXT) => (typeof v === 'string' && v ? v.slice(0, max) : null);
  const total = num(cw.total_input_tokens);
  const ws = input.workspace && typeof input.workspace === 'object' ? input.workspace : {};
  const dir = str(ws.current_dir) || str(input.cwd);
  const c = {
    transcriptPath: str(input.transcript_path, 1024),
    modelId: input.model && typeof input.model.id === 'string' && input.model.id ? input.model.id.slice(0, MAX_TEXT) : null,
    windowSize: size !== null && size > 0 ? size : null,
    usedPct: num(cw.used_percentage),
    // Which session this is: only its id, its title and the NAME of its folder (never the full path).
    sessionId: str(input.session_id),
    sessionName: str(input.session_name),
    folder: dir ? dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || null : null,
    // Claude Code's own count of tokens in the context window, and its version (the meaning of used_percentage changed in 2.1.336).
    totalInputTokens: total !== null && total > 0 ? total : null,
    claudeVersion: str(input.version)
  };
  return c.transcriptPath ? c : null; // without a transcript there is nothing to measure
}

/** The record the extension reads, or null when the input has no usage window and no context data. */
function buildRecord(input, now) {
  const limits = input && typeof input === 'object' && input.rate_limits && typeof input.rate_limits === 'object' ? input.rate_limits : {};
  const five = windowOf(limits.five_hour);
  const week = windowOf(limits.seven_day);
  const context = contextOf(input);
  if (five.pct === null && week.pct === null && !context) return null;
  return {
    fiveHourPct: five.pct,
    fiveHourResetsAt: five.resetsAt,
    weeklyPct: week.pct,
    weeklyResetsAt: week.resetsAt,
    context,
    // when the context data was written: it can be much older than the usage numbers if a later write kept them
    contextWrittenAt: context ? new Date(now).toISOString() : null,
    source: 'statusline',
    writtenAt: new Date(now).toISOString()
  };
}

/**
 * True when `target` is not under `base`, or any existing part below `base` down to `target` is a symbolic link or a Windows
 * junction (or cannot be examined). `base` itself is trusted; a part that does not exist yet ends the walk.
 */
function linkBetween(base, target) {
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
    } catch (e) {
      return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR'));
    }
  }
  return false;
}

/**
 * Write via a NEW temp file in the same folder and rename, so a reader never sees half a file. The temp name is random and
 * the file must not already exist ('wx'), so a link left at a guessed name is never written through; a link at the final
 * name is replaced by the rename, not followed. With `base` (the DEFAULT folder under the home folder) a link or junction
 * anywhere between `base` and the folder is refused, before and after the temp file is opened. A folder the user chose with
 * --out or CLAUDE_STATUS_STRIP_FILE is their deliberate choice and is not checked.
 */
function writeAtomic(file, text, base) {
  const dir = path.dirname(file);
  if (base && linkBetween(base, dir)) throw new Error('folder is a link');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (base && linkBetween(base, dir)) throw new Error('folder is a link');
  const tmp = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      if (base) {
        const a = fs.fstatSync(fd, { bigint: true });
        const l = fs.lstatSync(tmp, { bigint: true });
        if (linkBetween(base, dir) || l.isSymbolicLink() || (a.ino !== BigInt(0) && a.ino !== l.ino)) throw new Error('folder is a link');
      }
      fs.writeSync(fd, Buffer.from(text, 'utf8'));
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}

function countdown(iso, now) {
  const ms = Date.parse(iso) - now;
  if (isNaN(ms)) return '';
  if (ms <= 0) return 'resets now';
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return 'resets ' + (d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`);
}

/** The line we print when nothing is chained. Plain text, no colour codes. */
function statusLine(rec, now) {
  if (!rec) return 'Claude Code';
  const part = (label, pct, iso) =>
    pct === null ? null : `${label} ${Math.round(pct)}%` + (iso ? ` (${countdown(iso, now)})` : '');
  return [part('5h', rec.fiveHourPct, rec.fiveHourResetsAt), part('WK', rec.weeklyPct, rec.weeklyResetsAt)]
    .filter(Boolean)
    .join(' · ') || 'Claude Code';
}

function parseArgs(argv) {
  const out = { then: null, file: process.env.CLAUDE_STATUS_STRIP_FILE || DEFAULT_FILE, explicit: !!process.env.CLAUDE_STATUS_STRIP_FILE };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--then' && i + 1 < argv.length) out.then = argv[++i];
    else if (argv[i] === '--out' && i + 1 < argv.length) { out.file = argv[++i]; out.explicit = true; }
  }
  return out;
}

/** Run the chained command with the same stdin; its stdout, or null when it failed or printed nothing. */
function runThen(cmd, stdinText) {
  const r = spawnSync(cmd, { shell: true, input: stdinText, encoding: 'utf8', timeout: THEN_TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_THEN_OUTPUT });
  if (r.error || r.status !== 0) return null;
  return r.stdout && r.stdout.trim() ? r.stdout : null;
}

/** The record already on file, or null when there is none, it is a link (or sits behind one, under `base`), it is over 64 KB or it is not a usage record. The opened handle is the one judged. */
function readPrevious(file, base) {
  let fd = -1;
  try {
    // Found in an independent review: check the parent chain BEFORE the open; the check after the open stays (it closes the race).
    if (/^[\\/]{2}/.test(file) || (base && linkBetween(base, file))) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_PREV_BYTES) return null;
    if (base && linkBetween(base, file)) return null;
    if (fs.lstatSync(file).isSymbolicLink()) return null;
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) { const r = fs.readSync(fd, buf, got, st.size - got, got); if (r <= 0) break; got += r; }
    const o = JSON.parse(buf.toString('utf8', 0, got));
    return o && typeof o === 'object' && typeof o.writtenAt === 'string' ? o : null;
  } catch { return null; } finally { if (fd >= 0) try { fs.closeSync(fd); } catch { /* closed */ } }
}

/**
 * Read at most `max` bytes by calling `readFn(buffer, offset, length)` (returns the bytes read, 0 at the end). It stops asking once
 * `max` is reached, so a huge input is never read in full or held in memory.
 */
function readBounded(readFn, max) {
  const CHUNK = 64 * 1024;
  const chunks = [];
  let total = 0;
  while (total < max) {
    const want = Math.min(CHUNK, max - total);
    const buf = Buffer.alloc(want);
    const n = readFn(buf, 0, want);
    if (!(n > 0)) break;
    chunks.push(n === want ? buf : buf.subarray(0, n));
    total += n;
  }
  return Buffer.concat(chunks);
}

/** One read from stdin: waits a moment when a non-blocking pipe has nothing yet, and treats the Windows end-of-file error as the end. */
function readStdinChunk(buf, off, len) {
  const until = Date.now() + 5000;
  for (;;) {
    try {
      return fs.readSync(0, buf, off, len, null);
    } catch (e) {
      if (e && e.code === 'EOF') return 0;
      if (e && e.code === 'EAGAIN' && Date.now() < until) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); continue; }
      if (e && e.code === 'EAGAIN') return 0;
      throw e;
    }
  }
}

function run(stdinText, argv, now) {
  const args = parseArgs(argv);
  let input = null;
  try { input = JSON.parse(stdinText); } catch { /* not JSON: nothing to record */ }
  let rec = null;
  try { rec = buildRecord(input, now); } catch { /* odd input: record nothing, but never fail the session */ }
  if (rec) {
    let out = rec;
    // Input with context but no usage window (before the first reply of a session, or after a window reset) must not
    // blank the numbers already on file: keep the earlier usage record and its time, and replace only the context.
    if (rec.fiveHourPct === null && rec.weeklyPct === null) {
      const prev = readPrevious(args.file, args.explicit ? null : os.homedir());
      if (prev) out = { ...prev, context: rec.context };
    }
    try { writeAtomic(args.file, JSON.stringify(out) + '\n', args.explicit ? null : os.homedir()); } catch { /* a status line must never fail the session */ }
  }
  const chained = args.then ? runThen(args.then, stdinText) : null;
  return chained !== null ? chained : statusLine(rec, now) + '\n';
}

function main() {
  let text = '';
  try { text = readBounded(readStdinChunk, MAX_STDIN_BYTES).toString('utf8'); } catch { /* no stdin */ }
  process.stdout.write(run(text, process.argv.slice(2), Date.now()));
}

if (require.main === module) main();

module.exports = { buildRecord, contextOf, statusLine, writeAtomic, parseArgs, run, readBounded, readPrevious, linkBetween, DEFAULT_FILE };
