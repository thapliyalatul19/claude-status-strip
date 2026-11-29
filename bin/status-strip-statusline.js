#!/usr/bin/env node
// Status line command for Claude Code. Claude Code runs it after each reply and sends one JSON object on
// stdin (https://code.claude.com/docs/en/statusline). This script:
//   1. copies the usage windows from `rate_limits` into a small file the VS Code extension watches,
//   2. prints a short status line (or, with --then, the output of the status line command you already had).
// No dependencies. It never makes a network request and never reads any file other than stdin.
//
//   node status-strip-statusline.js [--then "<command>"] [--out <file>]
//
// The usage file is `usage.json` in ~/.claude-status-strip/ unless --out or CLAUDE_STATUS_STRIP_FILE is set.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULT_DIR = path.join(os.homedir(), '.claude-status-strip');
const DEFAULT_FILE = path.join(DEFAULT_DIR, 'usage.json');
const THEN_TIMEOUT_MS = 5000;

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
    resetsAt: secs === null ? null : new Date(secs * 1000).toISOString()
  };
}

/** The record the extension reads, or null when the input has no usage window at all. */
function buildRecord(input, now) {
  const limits = input && typeof input === 'object' ? input.rate_limits : null;
  if (!limits || typeof limits !== 'object') return null;
  const five = windowOf(limits.five_hour);
  const week = windowOf(limits.seven_day);
  if (five.pct === null && week.pct === null) return null;
  return {
    fiveHourPct: five.pct,
    fiveHourResetsAt: five.resetsAt,
    weeklyPct: week.pct,
    weeklyResetsAt: week.resetsAt,
    source: 'statusline',
    writtenAt: new Date(now).toISOString()
  };
}

/** Write via a temp file in the same folder and rename, so a reader never sees half a file. */
function writeAtomic(file, text) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
  try {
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
    .join(' · ');
}

function parseArgs(argv) {
  const out = { then: null, file: process.env.CLAUDE_STATUS_STRIP_FILE || DEFAULT_FILE };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--then' && i + 1 < argv.length) out.then = argv[++i];
    else if (argv[i] === '--out' && i + 1 < argv.length) out.file = argv[++i];
  }
  return out;
}

/** Run the chained command with the same stdin; its stdout, or null when it failed or printed nothing. */
function runThen(cmd, stdinText) {
  const r = spawnSync(cmd, { shell: true, input: stdinText, encoding: 'utf8', timeout: THEN_TIMEOUT_MS, windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return r.stdout && r.stdout.trim() ? r.stdout : null;
}

function run(stdinText, argv, now) {
  const args = parseArgs(argv);
  let input = null;
  try { input = JSON.parse(stdinText); } catch { /* not JSON: nothing to record */ }
  const rec = buildRecord(input, now);
  if (rec) {
    try { writeAtomic(args.file, JSON.stringify(rec) + '\n'); } catch { /* a status line must never fail the session */ }
  }
  const chained = args.then ? runThen(args.then, stdinText) : null;
  return chained !== null ? chained : statusLine(rec, now) + '\n';
}

function main() {
  let text = '';
  try { text = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
  process.stdout.write(run(text, process.argv.slice(2), Date.now()));
}

if (require.main === module) main();

module.exports = { buildRecord, statusLine, writeAtomic, parseArgs, run, DEFAULT_FILE };
