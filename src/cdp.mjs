/**
 * Minimal Chrome DevTools Protocol client.
 *
 * Uses Node's built-in WebSocket (Node >= 22) so the tool has zero
 * dependencies. Launches headless Chromium, drives pages and reads cookies.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export const DEFAULT_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message || JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers.get(msg.method) || []) h(msg.params, msg.sessionId);
      }
    });
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 60000);
      const origResolve = resolve;
      const origReject = reject;
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); origResolve(v); },
        reject: (e) => { clearTimeout(timer); origReject(e); },
      });
    });
  }
}

/** Locate a usable Chromium/Chrome binary. */
export function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate.includes('/') && existsSync(candidate)) return candidate;
  }
  for (const candidate of CHROME_CANDIDATES) {
    if (!candidate.includes('/')) {
      const r = spawn('sh', ['-c', `command -v ${candidate}`], { stdio: 'ignore' });
      if (r.status === 0) return candidate;
    }
  }
  throw new Error(
    'No Chromium/Chrome binary found. Install one, or set CHROME_PATH to its location.',
  );
}

/**
 * A headless browser session. One instance can visit many sites.
 */
export class Browser {
  constructor({ port = 9400, profileDir, userAgent = DEFAULT_UA, verbose = false } = {}) {
    this.port = port;
    // A unique profile per launch. Chromium takes an exclusive lock on a
    // user-data-dir, so a shared one deadlocks when a second instance starts
    // while the first is still running.
    this.profileDir = profileDir;
    this.profilePath = null;
    this.userAgent = userAgent;
    this.verbose = verbose;
    this.chrome = null;
    this.cdp = null;
    this.sessionId = null;
  }

  async launch() {
    if (this.cdp) return this;
    const bin = findChrome();
    if (this.profileDir) {
      mkdirSync(this.profileDir, { recursive: true });
      this.profilePath = mkdtempSync(join(this.profileDir, 'profile-'));
    }
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-http2',
      '--disable-quic',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${this.port}`,
      `--user-agent=${this.userAgent}`,
      '--window-size=1600,1400',
      'about:blank',
    ];
    if (this.profilePath) args.unshift(`--user-data-dir=${this.profilePath}`);
    this.chrome = spawn(bin, args, { stdio: 'ignore' });
    this.chrome.on('error', (e) => { this.launchError = e; });

    const wsUrl = await this._waitForDevtools();
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('Failed to open CDP websocket')));
    });
    this.cdp = new Cdp(ws);
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    this.sessionId = sessionId;
    await this.cdp.send('Page.enable', {}, sessionId);
    await this.cdp.send('Network.enable', {}, sessionId);
    await this.cdp.send('Runtime.enable', {}, sessionId);
    return this;
  }

  async _waitForDevtools() {
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${this.port}/json/version`);
        if (r.ok) return (await r.json()).webSocketDebuggerUrl;
      } catch { /* not up yet */ }
      await sleep(400);
    }
    throw new Error(
      `Chromium did not expose a DevTools endpoint on port ${this.port}.` +
      (this.launchError ? ` (${this.launchError.message})` : ''),
    );
  }

  /** Set a cookie before navigating (e.g. to pin a store). */
  async setCookie(name, value, domain) {
    await this.cdp.send('Network.setCookie', {
      name, value: encodeURIComponent(value), domain, path: '/', secure: true,
    }, this.sessionId);
  }

  async navigate(url, { waitMs = 9000 } = {}) {
    await this.cdp.send('Page.navigate', { url }, this.sessionId);
    await sleep(waitMs);
    return this;
  }

  async cookies() {
    const { cookies } = await this.cdp.send('Network.getAllCookies', {}, this.sessionId);
    return cookies;
  }

  async close() {
    try { this.chrome?.kill(); } catch { /* ignore */ }
    this.cdp = null;
    this.chrome = null;
    if (this.profilePath) {
      // Give Chromium a moment to release its lock on the profile.
      await sleep(1500);
      try {
        rmSync(this.profilePath, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch { /* the OS will reclaim it in the temp dir */ }
      this.profilePath = null;
    }
  }
}
