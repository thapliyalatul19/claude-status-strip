import * as fs from 'fs';
import * as path from 'path';
import { USAGE_DIR } from './data';

/** Name of the status-line script, both inside the extension (bin/) and in the user's own folder. */
export const SCRIPT_NAME = 'status-strip-statusline.js';

/** Where the script is copied so the settings entry survives extension updates (the extension folder name carries the version). */
export const STABLE_SCRIPT = path.join(USAGE_DIR, SCRIPT_NAME);

/** The settings.json entry to add. Forward slashes avoid escaping trouble on Windows. */
export function statusLineSnippet(scriptPath: string): string {
  const command = `node "${scriptPath.replace(/\\/g, '/')}"`;
  return JSON.stringify({ statusLine: { type: 'command', command } }, null, 2);
}

/**
 * Copy the shipped script into ~/.claude-status-strip/. This writes only inside that folder, which is the
 * extension's own; it never touches ~/.claude/settings.json.
 */
export function installScript(shippedScript: string, target: string = STABLE_SCRIPT): string {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.copyFileSync(shippedScript, target);
  return target;
}
