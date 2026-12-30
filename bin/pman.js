#!/usr/bin/env node
import { unlink } from 'node:fs/promises';

const SUPPORT_DISCORD_URL = 'https://discord.gg/4FBYAMxwdk';

const cmd = process.argv[2];
const statePath = process.argv.includes('--state')
  ? process.argv[process.argv.indexOf('--state') + 1]
  : `${process.cwd()}/.postman-sync.json`;

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  process.stdout.write(`pman

Commands:
  pman sync                     Reads the routes of this project and updates the Postman collection
  pman sync --watch             Keeps running and syncs again when a route changes
  pman sync --dry-run           Lists the routes and changes nothing in Postman
  pman clear [--state <path>]   Deletes the local sync state file (default .postman-sync.json)
  pman support                  Prints the Discord support invite

pman sync works with Next.js, Nuxt, Nitro, SvelteKit, React Router, Remix and Astro.
Options go in a file called pman.config.mjs.

Support:
  ${SUPPORT_DISCORD_URL}
`);
  process.exit(0);
}

if (cmd === 'sync') {
  const flags = process.argv.slice(3);
  const unknown = flags.find((f) => f !== '--watch' && f !== '--dry-run');
  if (unknown) {
    process.stderr.write(`Unknown option for sync: ${unknown}\n`);
    process.exit(1);
  }
  const { runSyncCommand } = await import('../dist/sync-command.js');
  process.exitCode = await runSyncCommand({
    root: process.cwd(),
    watch: flags.includes('--watch'),
    dryRun: flags.includes('--dry-run'),
  });
} else if (cmd === 'clear') {
  try {
    await unlink(statePath);
    process.stdout.write(`Cleared state: ${statePath}\n`);
  } catch (e) {
    const err = e;
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      process.stdout.write(`State already missing: ${statePath}\n`);
      process.exit(0);
    }
    process.stderr.write(`Failed to clear state: ${statePath}\n`);
    process.stderr.write(String(e) + '\n');
    process.exit(1);
  }
} else if (cmd === 'support') {
  process.stdout.write(`${SUPPORT_DISCORD_URL}\n`);
} else {
  process.stderr.write(`Unknown command: ${cmd}\n`);
  process.exit(1);
}
