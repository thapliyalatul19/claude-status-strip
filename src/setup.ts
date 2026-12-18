import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { USAGE_DIR } from './data';
import { ensurePlainDir, writeViaTemp } from './safeio';

/** Name of the status-line script, both inside the extension (bin/) and in the user's own folder. */
export const SCRIPT_NAME = 'status-strip-statusline.js';

/** Where the script is copied so the settings entry survives extension updates (the extension folder name carries the version). */
export const STABLE_SCRIPT = path.join(USAGE_DIR, SCRIPT_NAME);

/** Characters that are safe inside double quotes in every shell Claude Code may use: letters, digits, space and _ . - : / @ + , */
const SAFE_PATH = /^[\p{L}\p{N} _.\-:/@+,]+$/u;

/**
 * The settings.json entry to add. Forward slashes avoid escaping trouble on Windows. A path with a character that a
 * shell could read as something else ($ ` " ' % ! & ; | < > ( ) and the like) is refused rather than quoted.
 */
export function statusLineSnippet(scriptPath: string): string {
  const p = scriptPath.replace(/\\/g, '/');
  if (!SAFE_PATH.test(p)) throw new Error('the path to the script has a character that cannot be quoted safely for a shell command; move the status-line script to a folder whose path uses only letters, digits, spaces and . _ - : /');
  const command = `node "${p}"`;
  return JSON.stringify({ statusLine: { type: 'command', command } }, null, 2);
}

/** Claude Code's own settings file, where the status line entry lives. */
export const CLAUDE_SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');

/** Name of the one backup kept beside the settings file before the first automatic edit. */
export const BACKUP_SUFFIX = '.bak-claude-status-strip';

export interface AutoSetupResult {
  /** added: no status line was there. wrapped: yours was kept and runs through --then. already: ours was there. skipped: nothing was changed. */
  action: 'added' | 'wrapped' | 'already' | 'skipped';
  /** Why nothing was changed (skipped only). */
  reason?: string;
  /** The backup written before the edit (when a settings file existed before). */
  backup?: string;
  /** True when the settings file did not exist and was created by the set-up (Undo then removes our entry instead of restoring a backup). */
  created?: boolean;
}

/**
 * Automatic set-up (0.4.17): add the status line entry to Claude Code's settings file so the strip works with nothing
 * to paste. Rules, in order:
 *  - the file must be plain JSON with an object at the top; anything else is left alone (skipped);
 *  - an entry that already runs this script is left alone (already);
 *  - an entry of your own is KEPT: it becomes the --then command, so your status line still prints (wrapped). One whose
 *    command holds a double quote or is not a plain command is left alone (skipped) rather than quoted badly;
 *  - no entry: ours is added (added).
 * Before any change the file's exact bytes are saved to settings.json.bak-claude-status-strip, and the new text is written to a
 * temporary file and renamed over the old one. Only the "statusLine" key changes; every other key and its order stay.
 */
export function autoInstallStatusLine(scriptPath: string, settingsFile: string = CLAUDE_SETTINGS): AutoSetupResult {
  const skip = (reason: string): AutoSetupResult => ({ action: 'skipped', reason });
  const p = scriptPath.replace(/\\/g, '/');
  if (!SAFE_PATH.test(p)) return skip('the path to the status-line script has a character that cannot be quoted safely');
  const ours = `node "${p}"`;
  const dir = path.dirname(settingsFile);
  let text = '';
  let exists = true;
  try {
    const st = fs.lstatSync(settingsFile);
    if (!st.isFile()) return skip('the Claude settings path is not a plain file');
    if (st.size > 2 * 1024 * 1024) return skip('the Claude settings file is larger than 2 MB');
    text = fs.readFileSync(settingsFile, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return skip('the Claude settings file could not be read');
    exists = false;
    try { if (!fs.statSync(dir).isDirectory()) return skip('the Claude settings folder was not found'); } catch { return skip('the Claude settings folder was not found (is Claude Code installed?)'); }
  }
  let root: Record<string, unknown> = {};
  if (exists) {
    let parsed: unknown;
    try { parsed = JSON.parse(text.replace(/^﻿/, '')); } catch { return skip('the Claude settings file is not plain JSON, so it was not edited'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return skip('the Claude settings file does not hold a JSON object');
    root = parsed as Record<string, unknown>;
  }
  const cur = root.statusLine as { type?: unknown; command?: unknown } | undefined;
  let command = ours;
  let action: AutoSetupResult['action'] = 'added';
  if (cur !== undefined && cur !== null) {
    if (typeof cur !== 'object' || typeof cur.command !== 'string' || (cur.type !== undefined && cur.type !== 'command')) return skip('a status line of another kind is already set');
    if (cur.command.includes(SCRIPT_NAME)) return { action: 'already' };
    if (!cur.command.trim()) { action = 'added'; }
    else if (/["\r\n]/.test(cur.command)) return skip('your existing status line holds a double quote, so it could not be kept safely; use "Set up status line" in the menu');
    else { command = `${ours} --then "${cur.command}"`; action = 'wrapped'; }
  }
  const next = { ...root, statusLine: { ...(cur && typeof cur === 'object' ? cur : {}), type: 'command', command } };
  const backup = settingsFile + BACKUP_SUFFIX;
  try {
    // The backup holds the exact bytes of the file as it was, so Undo is byte for byte. Both writes go through a new random-named
    // file that is renamed into place, so a link sitting at either name is replaced and never written through.
    if (exists) writeViaTemp(backup, fs.readFileSync(settingsFile));
    writeViaTemp(settingsFile, JSON.stringify(next, null, 2) + '\n');
  } catch {
    return skip('the Claude settings file could not be written');
  }
  return exists ? { action, backup } : { action, created: true };
}

/**
 * Undo of the automatic set-up. With a backup: the file goes back byte for byte. With none, and `created` true (the file did not
 * exist before): our entry is taken out, and the file is removed if nothing else is in it. Returns false when there was nothing to undo.
 */
export function undoAutoInstall(settingsFile: string = CLAUDE_SETTINGS, created = false): boolean {
  const backup = settingsFile + BACKUP_SUFFIX;
  try {
    if (!created) {
      if (!fs.existsSync(backup)) return false;
      writeViaTemp(settingsFile, fs.readFileSync(backup));
      return true;
    }
    const st = fs.lstatSync(settingsFile);
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return false;
    const j = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>;
    if (!j || typeof j !== 'object' || Array.isArray(j) || !('statusLine' in j)) return false;
    delete j.statusLine;
    if (Object.keys(j).length === 0) fs.unlinkSync(settingsFile);
    else writeViaTemp(settingsFile, JSON.stringify(j, null, 2) + '\n');
    return true;
  } catch { return false; }
}

/**
 * True when `extensionPath` is the folder an editor installed this extension into (".../extensions/<publisher>.<name>-<version>"),
 * as opposed to a development folder, a test folder or an in-place update copy. The automatic set-up runs only for the first kind.
 * It is read from the path because the fixed shell (extension.ts) cannot be changed without breaking in-place updates.
 */
export function isInstalledExtensionPath(extensionPath: unknown): boolean {
  if (typeof extensionPath !== 'string' || !extensionPath) return false;
  const p = path.resolve(extensionPath);
  return /^thapliyalatul19\.claude-status-strip-\d/i.test(path.basename(p)) && path.basename(path.dirname(p)).toLowerCase() === 'extensions';
}
/**
 * Copy the shipped script into ~/.claude-status-strip/. This writes only inside that folder, which is the
 * extension's own. A link already sitting at the destination is replaced, not written through, and the folder
 * itself must not be a link.
 */
export function installScript(shippedScript: string, target: string = STABLE_SCRIPT): string {
  ensurePlainDir(path.dirname(target));
  writeViaTemp(target, fs.readFileSync(shippedScript), 0o600);
  return target;
}
