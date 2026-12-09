import * as fs from 'fs';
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

/**
 * Copy the shipped script into ~/.claude-status-strip/. This writes only inside that folder, which is the
 * extension's own; it never touches ~/.claude/settings.json. A link already sitting at the destination is
 * replaced, not written through, and the folder itself must not be a link.
 */
export function installScript(shippedScript: string, target: string = STABLE_SCRIPT): string {
  ensurePlainDir(path.dirname(target));
  writeViaTemp(target, fs.readFileSync(shippedScript), 0o600);
  return target;
}
