#!/usr/bin/env node
/**
 * Prepare an importable copy of this package for tests that must load the real plugin module
 * (`lib/index.js` imports the DSH runtime packages). Prefers the devDependencies installed in
 * `node_modules/@deepseek-ai` and falls back to the host DSH installation. Creates
 * `.scratch/e2e-pkg/` with symlinks to the chosen runtime packages.
 *
 * Usage: node scripts/prepare-test-runtime.mjs [--runtime-root <dir>]
 * The generated directory is git-ignored; tests skip themselves when it is absent.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(scriptDir, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function discoverRuntimeRoot(explicit) {
  if (explicit) return resolve(explicit);
  if (process.env.DSH_RUNTIME_ROOT) return resolve(process.env.DSH_RUNTIME_ROOT);
  const candidates = [];
  // Local devDependencies (npm install) let CI and developers prepare without a host DSH install.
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
const target = join(repo, '.scratch', 'e2e-pkg');

if (!existsSync(join(runtimeRoot, 'cordis'))) {
  console.error('the resolved runtime root has no cordis package; pass --runtime-root <dir>');
  process.exit(2);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const part of ['lib', 'locale', 'package.json', 'cordis.patch.yml', 'icon.svg']) {
  cpSync(join(repo, part), join(target, part), { recursive: true });
}
mkdirSync(join(target, 'node_modules', '@deepseek-ai'), { recursive: true });
for (const name of ['cordis', 'dsh-subagent', 'dsh-subprocess', 'dsh-timeout', 'dsh-brand', 'dsh-sdk-protocol', 'schemastery']) {
  symlinkSync(join(runtimeRoot, name), join(target, 'node_modules', '@deepseek-ai', name));
}
console.log(`prepared ${target.replace(repo + '/', '')}`);
