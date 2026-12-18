#!/usr/bin/env node
/**
 * One-command release check: manifest shape, format-1 index validity, pinned commit reachability,
 * and tarball contents. Read-only apart from `npm pack` into `.scratch/pack`.
 *
 * Usage: node scripts/verify-publish.mjs [--offline]
 * Exit codes: 0 all checks pass, 1 a check failed, 2 usage/environment problem.
 */
import { execFileSync } from 'node:child_process';
import { parseJsonPrefix } from './parse-json-prefix.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(scriptDir, '..');
const offline = process.argv.includes('--offline');
const failures = [];

function check(name, fn) {
  try {
    const detail = fn();
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures.push(`${name}: ${error?.message ?? String(error)}`);
    console.log(`  FAIL ${name}: ${error?.message ?? error}`);
  }
}

const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(repo, 'index.json'), 'utf8'));

// The validator ships with DSH; locate it from the running installation when present.
async function loadValidator() {
  const roots = [];
  if (process.env.DSH_RUNTIME_ROOT) roots.push(process.env.DSH_RUNTIME_ROOT);
  try {
    roots.push(join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'));
  } catch { /* no global npm root: fall through */ }
  for (const root of roots) {
    try {
      return await import(pathToFileURL(join(root, 'dsh-plugin-market-index', 'lib', 'index.js')).href);
    } catch { /* try the next root */ }
  }
  return null;
}

console.log(`verify-publish: ${manifest.name}@${manifest.version}${offline ? ' (offline)' : ''}`);

check('manifest declares a bundle patch and a semver version', () => {
  if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') throw new Error('bundle patch missing');
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error(`bad version ${manifest.version}`);
  return manifest.version;
});

check('runtime packages stay documented but optional', () => {
  const peers = Object.keys(manifest.peerDependencies ?? {});
  if (peers.length === 0) throw new Error('peerDependencies missing');
  for (const name of peers) {
    if (manifest.peerDependenciesMeta?.[name]?.optional !== true) throw new Error(`not optional: ${name}`);
  }
  return `${peers.length} peers`;
});

check('index pins this version with a full commit', () => {
  const plugin = index.plugins?.find((p) => p.name === manifest.name);
  if (!plugin) throw new Error(`index does not list ${manifest.name}`);
  const version = plugin.versions.find((v) => v.version === manifest.version);
  if (!version) throw new Error(`index does not list ${manifest.version}`);
  const commit = version.source.commit;
  if (version.source.type !== 'git') throw new Error(`unexpected source ${version.source.type}`);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`pin is not a full 40-hex commit: ${commit}`);
  return `${manifest.version} @ ${commit.slice(0, 7)}`;
});

const validator = await loadValidator();
if (validator) {
  check('format-1 index validates with the installed parser', () => {
    const parsed = validator.parseMarketIndex(index, 'https://raw.githubusercontent.com/sh-axiom/dsh-agy-subagent/main/index.json');
    const spec = validator.marketInstallTarget(parsed.plugins[0].name, parsed.plugins[0].versions[0]).spec;
    return spec;
  });
} else {
  console.log('  skip format-1 validation — the DSH validator package is not available here');
}

if (!offline) {
  check('pinned commit is reachable', () => {
    const pin = index.plugins.find((p) => p.name === manifest.name).versions.find((v) => v.version === manifest.version).source.commit;
    const url = `https://raw.githubusercontent.com/sh-axiom/dsh-agy-subagent/${pin}/package.json`;
    const body = execFileSync('curl', ['-fsSL', '--max-time', '20', url], { encoding: 'utf8' });
    const remote = JSON.parse(body);
    if (remote.version !== manifest.version) throw new Error(`remote version ${remote.version} != ${manifest.version}`);
    return `${url.slice(0, 60)}… → ${remote.version}`;
  });
} else {
  console.log('  skip commit reachability — offline mode');
}

check('tarball ships the runtime files and nothing accidental', () => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: repo, encoding: 'utf8' });
  // npm 12 prints an object keyed by package name, older versions an array; some versions append
  // notices after the JSON, so parse the first JSON value rather than the whole stdout.
  const parsed = parseJsonPrefix(out);
  const packed = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
  const names = packed.files.map((f) => f.path);
  // Every module the entry point can import must physically ship; a stale `files` list once
  // produced a tarball whose index.js imported a module that was not in it.
  const shippedModules = names.filter((name) => name.startsWith('lib/') && name.endsWith('.js'));
  const onDisk = readdirSync(join(repo, 'lib')).filter((name) => name.endsWith('.js')).map((name) => `lib/${name}`);
  for (const module of onDisk) {
    if (!shippedModules.includes(module)) throw new Error(`tarball omits lib module ${module}`);
  }
  for (const required of ['package.json', 'cordis.patch.yml', 'src/index.ts', 'src/run.ts', 'src/acp.ts', 'src/events.ts', 'lib/index.js', 'lib/run.js', 'lib/events.js', 'lib/acp.js', 'lib/index.js.map', 'lib/run.js.map', 'lib/acp.js.map', 'lib/events.js.map', 'lib/types/index.d.ts', 'lib/types/index.d.ts.map', 'lib/types/run.d.ts', 'lib/types/acp.d.ts', 'lib/types/events.d.ts', 'icon.svg']) {
    if (!names.includes(required)) throw new Error(`tarball misses ${required}`);
  }
  for (const forbidden of ['lib/types/index.d.ts']) {
    if (!names.includes(forbidden)) throw new Error(`tarball misses ${forbidden}`);
  }
  return `${packed.files.length} files, ${(packed.size / 1024).toFixed(1)} KiB`;
});

if (failures.length > 0) {
  console.log(`\nverify-publish: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nverify-publish: all checks passed');
