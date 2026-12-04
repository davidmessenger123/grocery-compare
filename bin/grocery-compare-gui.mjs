#!/usr/bin/env node
/**
 * Launch the grocery-compare GUI in a browser.
 */
import { startServer } from '../src/server.mjs';

const args = process.argv.slice(2);
const getFlag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);

const port = Number(getFlag('--port', process.env.PORT || 4173));
const host = getFlag('--host', '127.0.0.1');
const noOpen = hasFlag('--no-open');

try {
  const { url } = await startServer({ port, host, open: !noOpen });
  console.log(`grocery-compare GUI running at ${url}`);
  console.log('Press Ctrl+C to stop.');
  process.on('SIGINT', () => {
    console.log('\nStopping…');
    process.exit(0);
  });
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Try: grocery-compare-gui --port ${port + 1}`);
  } else {
    console.error(`error: ${err.message}`);
  }
  process.exit(1);
}
