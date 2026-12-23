#!/usr/bin/env node
import { main } from '../src/cli.mjs';

// The reader may close early, as in "sandbox list | head", or the window may be closed. Keep going quietly
// instead of crashing or exiting, so a sandbox is never left half made.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error) => {
    if (!['EPIPE', 'EIO'].includes(error.code)) throw error;
  });
}

process.exitCode = await main(process.argv.slice(2));
