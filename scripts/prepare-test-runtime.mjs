#!/usr/bin/env node
/**
 * Prepare an importable copy of this package for tests that must load the real plugin module
 * (`lib/index.js` imports the DSH runtime packages, which this repository deliberately does not
 * install). Creates `.scratch/e2e-pkg/` with symlinks to the running DSH installation.
 *
 * Usage: node scripts/prepare-test-runtime.mjs [--runtime-root <dir>]
 * The generated directory is git-ignored; tests skip themselves when it is absent.
 */
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(scriptDir, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const runtimeRoot = arg('runtime-root', resolve('<dsh-runtime>/node_modules/@deepseek-ai'));
const target = join(repo, '.scratch', 'e2e-pkg');

if (!existsSync(join(runtimeRoot, 'cordis'))) {
  console.error(`runtime packages not found at ${runtimeRoot}; pass --runtime-root <dir>`);
  process.exit(2);
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const part of ['lib', 'locale', 'package.json', 'cordis.patch.yml', 'icon.svg']) {
  cpSync(join(repo, part), join(target, part), { recursive: true });
}
mkdirSync(join(target, 'node_modules', '@deepseek-ai'), { recursive: true });
for (const name of ['cordis', 'dsh-subagent', 'dsh-subprocess', 'dsh-timeout', 'dsh-brand', 'schemastery']) {
  symlinkSync(join(runtimeRoot, name), join(target, 'node_modules', '@deepseek-ai', name));
}
console.log(`prepared ${target}`);
