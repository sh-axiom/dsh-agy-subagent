#!/usr/bin/env node
/**
 * End-to-end provider probe: registers the plugin through its public `apply` export with a
 * minimal stand-in for the DSH Host context, then runs one real `agy` child through the
 * plugin's provider, DSH's own settlement helpers, and a real subprocess handle.
 *
 * Costs account quota; never run it from `node --test`.
 *
 * The package imports the DSH runtime packages, which are not installed in this repository. To keep
 * the repository free of `node_modules` (an install test must never see one), the script copies the
 * package into `.scratch/e2e-pkg/`, links the runtime packages there, and imports that copy:
 *   node scripts/provider-e2e.mjs --cwd <repo> [--model <id>]
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';


function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const repo = resolve(arg('cwd', process.cwd()));
// Prepare an isolated importable copy so the plugin's runtime imports resolve to one runtime root.
// The copy is shared: concurrent runs (test files, a live probe) must not delete it under each
// other, so it is created once and only rebuilt when missing or when --reprepare is passed.
const { cpSync, symlinkSync, rmSync } = await import('node:fs');
const scratchPkg = join(repo, '.scratch', 'e2e-pkg');
const reprepare = process.argv.includes('--reprepare');
if (reprepare || !existsSync(join(scratchPkg, 'lib', 'index.js'))) {
  rmSync(scratchPkg, { recursive: true, force: true });
  mkdirSync(scratchPkg, { recursive: true });
  for (const part of ['lib', 'locale', 'package.json', 'cordis.patch.yml', 'icon.svg']) {
    cpSync(join(repo, part), join(scratchPkg, part), { recursive: true });
  }
}
function discoverRuntimeRoot(explicit) {
  if (explicit) return resolve(explicit);
  if (process.env.DSH_RUNTIME_ROOT) return resolve(process.env.DSH_RUNTIME_ROOT);
  const candidates = [];
  // devDependencies installed by npm ci let CI and developer checkouts resolve the runtime.
  const localRuntime = join(repo, 'node_modules', '@deepseek-ai');
  if (existsSync(join(localRuntime, 'cordis'))) candidates.push(localRuntime);
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    candidates.push(join(globalRoot, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'));
  } catch { /* no global npm root */ }
  try {
    // Resolve the launcher itself, so an installation outside npm's global root still works.
    const launcher = realpathSync(execFileSync('bash', ['-c', 'command -v dsh'], { encoding: 'utf8' }).trim());
    candidates.push(join(dirname(dirname(launcher)), 'node_modules', '@deepseek-ai'));
  } catch { /* no dsh on PATH */ }
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'cordis'))) return candidate;
  }
  throw new Error('cannot locate the DSH runtime: pass --runtime-root or set DSH_RUNTIME_ROOT to the @deepseek-ai directory of the installation');
}

const runtimeRoot = discoverRuntimeRoot(arg('runtime-root', ''));
if (!existsSync(join(runtimeRoot, 'cordis'))) throw new Error('the resolved runtime root has no cordis package; pass --runtime-root');
mkdirSync(join(scratchPkg, 'node_modules', '@deepseek-ai'), { recursive: true });
for (const name of ['cordis', 'dsh-subagent', 'dsh-subprocess', 'dsh-timeout', 'dsh-brand', 'dsh-sdk-protocol', 'schemastery']) {
  const linkPath = join(scratchPkg, 'node_modules', '@deepseek-ai', name);
  if (existsSync(linkPath)) continue; // idempotent: the shared copy may already be linked
  symlinkSync(join(runtimeRoot, name), linkPath);
}
const pkgPath = join(scratchPkg, 'lib', 'index.js');
// The runtime helper is imported from the linked copy, so this works with devDependencies or a host DSH install.
const { scrubbedParentEnv } = await import(
  pathToFileURL(join(scratchPkg, 'node_modules', '@deepseek-ai', 'dsh-subprocess', 'lib', 'index.js')).href
);
// Optional: omitted leaves agy's native model selection in force (the provider default).
const model = arg('model', undefined);
// A stub can stand in for the real CLI, so the wiring can be exercised without account quota.
const agyCommand = arg('agy-command', 'agy');
// The provider resolves `command` through the Host seam; the stub reports its own path verbatim.
const transport = arg('transport', 'acp');
const skipPermissions = arg('skip-permissions', 'false') === 'true';
const cleanupConversation = arg('cleanup-conversation', 'false') === 'true';
const agent = arg('agent', undefined);
const thoughtLevel = arg('thought-level', undefined);
const mcpServers = [];
for (let i = 0; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--mcp-server' && process.argv[i + 1]) mcpServers.push(JSON.parse(process.argv[i + 1]));
}
const providerConfig = {
  ...(model === undefined ? {} : { model }),
  ...(agent === undefined ? {} : { agent }),
  ...(thoughtLevel === undefined ? {} : { thoughtLevel }),
  ...(mcpServers.length > 0 ? { mcpServers } : {}),
  mode: 'accept-edits',
  transport,
  skipPermissions,
  cleanupConversation,
  disposeGraceMs: 3000,
};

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
      // The provider puts its configured command at argv[0]; a stub replaces it (and keeps the args).
      const argv = [...spec.argv];
      if (agyCommand !== 'agy') {
        argv.splice(0, 1, agyCommand.endsWith('.mjs') || agyCommand.endsWith('.js') ? process.execPath : agyCommand);
        if (agyCommand.endsWith('.mjs') || agyCommand.endsWith('.js')) argv.splice(1, 0, agyCommand);
      }
      const child = spawn(argv[0], argv.slice(1), {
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
mod.apply(ctx, { ...providerConfig, command: agyCommand });
if (registered.length !== 1) throw new Error(`expected one provider, got ${registered.length}`);
const provider = registered[0];
console.log('registered provider:', provider.name, '| capabilities:', JSON.stringify(provider.capabilities), '| inheritsParentContext:', provider.inheritsParentContext);

const controller = new AbortController();
const started = Date.now();
let run;
try {
  run = await provider.start({
    cwd: workdir,
    prompt: [{ type: 'text', text: prompt }],
    signal: controller.signal,
  });
} catch (error) {
  // Startup failures (handshake / config validation) are thrown before a run is published.
  console.log('start failure:', error?.message ?? error);
  process.exit(1);
}
console.log('run id:', run.id);
const result = await run.result;
console.log('stopReason:', result.stopReason, '| elapsed:', ((Date.now() - started) / 1000).toFixed(1) + 's');
console.log('output:', JSON.stringify(result.output).slice(0, 400));
if (result.diagnostic) console.log('diagnostic:', result.diagnostic);
if (process.env.E2E_DEBUG === '1') console.log('child workdir:', workdir);
await run.dispose();
console.log('disposed');
if (cleanupConversation && agyCommand.endsWith('fake-agy-acp.mjs')) {
  // The stub records the cleanup argv; a real agy deletes its conversation instead.
  const cleanupMarker = join(workdir, 'cleanup.txt');
  if (!existsSync(cleanupMarker)) throw new Error('cleanupConversation was enabled but no cleanup command ran');
  const recorded = JSON.parse(readFileSync(cleanupMarker, 'utf8').trim());
  const expected = ['conversations', 'clean', '--yes'];
  const validId = typeof recorded?.[3] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(recorded[3]);
  if (!Array.isArray(recorded) || recorded.length !== 4 || !expected.every((value, index) => recorded[index] === value) || !validId) {
    throw new Error('cleanup command was not `conversations clean --yes <id>`');
  }
  console.log('conversation cleanup verified');
}

// Independent check of the side effect the child was asked to produce.
import { readFileSync } from 'node:fs';
const artifact = join(workdir, 'e2e.txt');
if (!existsSync(artifact)) throw new Error('child did not create e2e.txt');
if (readFileSync(artifact, 'utf8').trim() !== 'E2E_OK') throw new Error('e2e.txt has unexpected content');
console.log('artifact verified:', artifact.replace(repo, '<repo>'));
if (result.stopReason !== 'completed') throw new Error('run did not complete');
console.log('E2E OK');
