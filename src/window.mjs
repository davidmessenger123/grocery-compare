/**
 * Show the GUI in its own application window.
 *
 * Uses the Chromium-based browser the tool already needs (Chrome, Chromium,
 * Edge or Brave) in app mode: no tabs, no address bar, its own taskbar entry.
 * A dedicated profile keeps it separate from the user's normal browser, so the
 * window is its own process and closing it can be detected.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome } from './cdp.mjs';
import { cacheDir } from './auth.mjs';

/** Window class / app id, matched by StartupWMClass in the desktop entry. */
export const APP_ID = 'grocery-compare';

/**
 * Open `url` in a standalone app window.
 *
 * @returns {import('node:child_process').ChildProcess|null} the browser
 *   process, or null when no Chromium-based browser is installed.
 */
export function openAppWindow(url, { width = 1280, height = 900 } = {}) {
  let bin;
  try {
    bin = findChrome();
  } catch {
    return null;
  }
  const profile = join(cacheDir(), 'app-window');
  mkdirSync(profile, { recursive: true });
  const child = spawn(bin, [
    `--app=${url}`,
    `--user-data-dir=${profile}`,
    `--class=${APP_ID}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
  ], { stdio: 'ignore' });
  child.on('error', () => {}); // reported through the exit handler instead
  return child;
}
