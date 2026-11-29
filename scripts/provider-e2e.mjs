#!/usr/bin/env node
/**
 * End-to-end provider probe: registers the plugin through its public `apply` export with a
 * minimal stand-in for the DSH Host context, then runs one real `agy` child through the
 * plugin's provider, DSH's own settlement helpers, and a real subprocess handle.
 *
 * Costs account quota; never run it from `node --test`. Run it from the DSH profile directory
 * so the `@deepseek-ai/*` peer packages resolve, e.g.:
 *   cd <DSH_HOME>/profiles/web && node <repo>/scripts/provider-e2e.mjs --cwd <repo>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const repo = resolve(arg('cwd', process.cwd()));
const pkgPath = arg('package', join(repo, 'lib', 'index.js'));
const model = arg('model', 'gemini-4-argon-high');
const prompt = arg('prompt', 'Create a file named e2e.txt containing exactly E2E_OK, then run `cat e2e.txt` and report its stdout.');

mkdirSync(join(repo, '.scratch', 'e2e'), { recursive: true });
const workdir = mkdtempSync(join(repo, '.scratch', 'e2e', 'run-'));

/** Adapt one Node child process to the DSH SubprocessHandle contract used by the plugin. */
function realHandle(child) {
  let resolveDone;
  let rejectDone;
  const done = new Promise((res, rej) => { resolveDone = res; rejectDone = rej; });
  let settle;
  const exitWaiter = new Promise((res) => { settle = res; });
  child.on('close', (code, signal) => {
    resolveDone({ exitCode: code, signal: signal ?? null, platform: 'posix' });
    settle(true);
  });
  child.on('error', (error) => { rejectDone(error); settle(true); });
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    control: undefined,
    collected: {},
    done,
    terminate() { try { child.kill('SIGTERM'); } catch {} },
    async waitForExit() { return exitWaiter; },
  };
}

const ctx = {
  logger: { info: (m) => console.log('[info]', m), warn: (m) => console.log('[warn]', m), debug() {} },
  subprocess: {
    async resolveExecutable(command) { return command; },
    spawn(spec) {
      const child = spawn(spec.argv[0], spec.argv.slice(1), {
        cwd: spec.cwd, stdio: ['pipe', 'pipe', 'pipe'],
        // Mirror the DSH seam: credential-scrubbed parent environment, then explicit config env.
        env: { ...scrubbedParentEnv(), ...(spec.env ?? {}) },
        detached: true,
      });
      return realHandle(child);
    },
  },
  subagents: { registerProvider(p) { registered.push(p); } },
};
const registered = [];

const mod = await import(pathToFileURL(pkgPath).href);
mod.apply(ctx, { model, mode: 'accept-edits', skipPermissions: true, disposeGraceMs: 3000 });
if (registered.length !== 1) throw new Error(`expected one provider, got ${registered.length}`);
const provider = registered[0];
console.log('registered provider:', provider.name, '| capabilities:', JSON.stringify(provider.capabilities), '| inheritsParentContext:', provider.inheritsParentContext);

const controller = new AbortController();
const started = Date.now();
const run = await provider.start({
  cwd: workdir,
  prompt: [{ type: 'text', text: prompt }],
  signal: controller.signal,
});
console.log('run id:', run.id);
const result = await run.result;
console.log('stopReason:', result.stopReason, '| elapsed:', ((Date.now() - started) / 1000).toFixed(1) + 's');
console.log('output:', JSON.stringify(result.output).slice(0, 400));
if (result.diagnostic) console.log('diagnostic:', result.diagnostic);
if (process.env.E2E_DEBUG === '1') console.log('child workdir:', workdir);
await run.dispose();
console.log('disposed');

// Independent check of the side effect the child was asked to produce.
import { readFileSync, existsSync } from 'node:fs';
const artifact = join(workdir, 'e2e.txt');
if (!existsSync(artifact)) throw new Error('child did not create e2e.txt');
if (readFileSync(artifact, 'utf8').trim() !== 'E2E_OK') throw new Error('e2e.txt has unexpected content');
console.log('artifact verified:', artifact.replace(repo, '<repo>'));
if (result.stopReason !== 'completed') throw new Error('run did not complete');
console.log('E2E OK');
