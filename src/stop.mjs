// Ctrl-C, or a closed window: runs every clean-up that is still needed, and only then ends.
import { ui } from './ui.mjs';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const needed = new Set();
let stopping = false;
export const isStopping = () => stopping;

async function stop() {
  if (stopping) return;
  stopping = true;
  ui.line();
  ui.line('Stopping and cleaning up ...');
  await Promise.allSettled([...needed].map((cleanUp) => cleanUp()));
  process.exit(130);
}

// Returns a function that says the clean-up is no longer needed.
export function onStop(cleanUp) {
  if (!needed.size) SIGNALS.forEach((s) => process.on(s, stop));
  needed.add(cleanUp);
  return () => {
    needed.delete(cleanUp);
    if (!needed.size && !stopping) SIGNALS.forEach((s) => process.off(s, stop));
  };
}
