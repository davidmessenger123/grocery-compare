/**
 * Add or remove the Linux app-menu entry (a freedesktop .desktop file).
 *
 * Works with every desktop environment and launcher that follows the
 * freedesktop specs: GNOME, KDE, Xfce, Cinnamon, Hyprland launchers, etc.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isSea } from 'node:sea';
import { APP_ID } from './window.mjs';
import { requireAsset } from './assets.mjs';

// The same icon the GUI uses.
const ICON_SVG = requireAsset('web/icon.svg');

function paths() {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return {
    entry: join(dataHome, 'applications', `${APP_ID}.desktop`),
    icon: join(dataHome, 'icons', 'hicolor', 'scalable', 'apps', `${APP_ID}.svg`),
    appsDir: join(dataHome, 'applications'),
  };
}

/** Quote one Exec argument as the Desktop Entry spec requires. */
function execArg(arg) {
  if (!/[\s"'\\`$<>~|&;*?#()]/.test(arg)) return arg;
  return `"${arg.replace(/(["`$\\])/g, '\\$1')}"`;
}

/** The command that starts this program, whether built or run from source. */
function selfCommand() {
  return isSea() ? [process.execPath] : [process.execPath, resolve(process.argv[1])];
}

function refreshMenus(appsDir) {
  // Optional: some menus only notice new entries after this. Ignore failures.
  spawnSync('update-desktop-database', [appsDir], { stdio: 'ignore' });
}

function requireLinux() {
  if (process.platform !== 'linux') {
    throw new Error('--install-desktop and --uninstall-desktop are for Linux only.');
  }
}

/** Write the .desktop entry and icon; returns the entry's path. */
export async function installDesktopEntry() {
  requireLinux();
  const p = paths();
  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Grocery Compare',
    'GenericName=Grocery Price Comparison',
    "Comment=Compare Woolworths, New World and PAK'nSAVE prices",
    `Exec=${selfCommand().map(execArg).join(' ')}`,
    `Icon=${p.icon}`,
    'Terminal=false',
    'Categories=Utility;',
    'Keywords=grocery;shopping;price;woolworths;paknsave;newworld;',
    `StartupWMClass=${APP_ID}`,
    '',
  ].join('\n');

  await mkdir(join(p.icon, '..'), { recursive: true });
  await writeFile(p.icon, ICON_SVG);
  await mkdir(p.appsDir, { recursive: true });
  await writeFile(p.entry, entry, { mode: 0o755 });
  refreshMenus(p.appsDir);
  return p.entry;
}

/** Remove the .desktop entry and icon; returns the entry's path. */
export async function uninstallDesktopEntry() {
  requireLinux();
  const p = paths();
  await rm(p.entry, { force: true });
  await rm(p.icon, { force: true });
  refreshMenus(p.appsDir);
  return p.entry;
}
