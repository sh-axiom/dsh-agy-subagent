#!/usr/bin/env node
/**
 * Manual real-agy integration probe (consumes account quota; never run in `node --test`).
 *
 * Usage:
 *   node scripts/probe-agy.mjs --model gemini-4-argon-high [--prompt "..."] [--mode accept-edits]
 */

import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { createAgyStreamCollector } from '../lib/events.js';

function parseArgs(argv) {
  let model = 'gemini-4-argon-high';
  let prompt = 'Reply with exactly: PROBE_OK';
  let mode = 'accept-edits';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--model' && i + 1 < argv.length) {
      model = argv[++i];
    } else if (arg.startsWith('--model=')) {
      model = arg.slice('--model='.length);
    } else if (arg === '--prompt' && i + 1 < argv.length) {
      prompt = argv[++i];
    } else if (arg.startsWith('--prompt=')) {
      prompt = arg.slice('--prompt='.length);
    } else if (arg === '--mode' && i + 1 < argv.length) {
      mode = argv[++i];
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length);
    }
  }
  return { model, prompt, mode };
}

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const probeRoot = join(repoRoot, '.scratch', 'probe');
mkdirSync(probeRoot, { recursive: true });

const tempDir = mkdtempSync(join(probeRoot, 'run-'));
const ts = new Date().toISOString().replace(/[:.]/g, '-');
const logFileRel = relative(repoRoot, join(probeRoot, `probe-${ts}.log`));
const logFileAbs = join(repoRoot, logFileRel);
const runsJsonl = join(probeRoot, 'agy-runs.jsonl');

const { model, prompt, mode } = parseArgs(process.argv.slice(2));
const argv = [
  '-p',
  prompt,
  '--output-format',
  'stream-json',
  '--model',
  model,
  '--dangerously-skip-permissions',
  '--mode',
  mode,
  '--log-file',
  logFileAbs,
];

const startedAt = Date.now();
const collector = createAgyStreamCollector();
const decoder = new StringDecoder('utf8');
let remainder = '';
let stderrTail = Buffer.alloc(0);

const child = spawn('agy', argv, {
  cwd: tempDir,
  stdio: ['ignore', 'pipe', 'pipe'],
});

child.stdout.on('data', (chunk) => {
  remainder += typeof chunk === 'string' ? chunk : decoder.write(chunk);
  let idx = remainder.indexOf('\n');
  while (idx !== -1) {
    collector.push(remainder.slice(0, idx));
    remainder = remainder.slice(idx + 1);
    idx = remainder.indexOf('\n');
  }
});

child.stderr.on('data', (chunk) => {
  const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
  const combined = Buffer.concat([stderrTail, buf]);
  stderrTail = combined.byteLength > 8192 ? combined.subarray(-8192) : combined;
});

const exitOutcome = await new Promise((resolveExit) => {
  child.on('error', (error) => {
    resolveExit({ exitCode: null, signal: null, spawnError: error.message });
  });
  child.on('close', (exitCode, signal) => {
    remainder += decoder.end();
    if (remainder.length > 0) collector.push(remainder);
    resolveExit({ exitCode, signal });
  });
});

const durationSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(3));
const parsed = collector.result();

const record = {
  ts: new Date().toISOString(),
  model,
  mode,
  durationSeconds,
  kind: parsed.kind,
  status: parsed.status,
  usage: parsed.usage,
  deniedActions: parsed.deniedActions,
  conversationId: parsed.conversationId,
  malformedLines: parsed.malformedLines,
  exitCode: exitOutcome.exitCode,
  signal: exitOutcome.signal,
  logFile: logFileRel,
};

appendFileSync(runsJsonl, `${JSON.stringify(record)}\n`, 'utf8');

console.log(`model: ${model}`);
console.log(`duration: ${durationSeconds}s`);
console.log(`usage: ${JSON.stringify(parsed.usage)}`);
console.log(`answer: ${parsed.text}`);

const ok = exitOutcome.exitCode === 0 && parsed.kind === 'success' && !exitOutcome.spawnError;
if (!ok) {
  console.error(`probe failed (kind=${parsed.kind}, status=${parsed.status}, exitCode=${exitOutcome.exitCode})`);
  if (exitOutcome.spawnError) console.error(`spawnError: ${exitOutcome.spawnError}`);
  if (stderrTail.byteLength > 0) {
    console.error(`stderr tail (${stderrTail.byteLength} bytes) logged in ${logFileRel}`);
  }
  process.exitCode = 1;
}
