#!/usr/bin/env node
// Runs the CampAIgn CLI on this game: node campaign.mjs <command> . [options]
// The engine comes from CAMPAIGN_ENGINE_DIR (a CampAIgn checkout's engine/ folder, for local work on the engine) when
// it is set, else from the version package.json pins, installed by `npm install` under node_modules/@campaign/engine.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const local = process.env.CAMPAIGN_ENGINE_DIR;
const engine = local ? path.resolve(local) : path.join(here, 'node_modules', '@campaign', 'engine', 'engine');
const cli = path.join(engine, 'bin', 'campaign.mjs');
if (!fs.existsSync(cli)) {
  console.error(`campaign: no engine at ${engine}. Run npm install, or set CAMPAIGN_ENGINE_DIR to a CampAIgn engine/ folder.`);
  process.exit(2);
}
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
