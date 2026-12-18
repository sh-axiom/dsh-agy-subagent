import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Full wiring test: the provider spawns a child, parses its stream-json, settles the result and
// verifies the artifact. It uses scripts/fake-agy.mjs so it never touches account quota, and it
// needs the prepared runtime copy (the plugin module imports the DSH runtime).
const prepared = join(import.meta.dirname, '..', '.scratch', 'e2e-pkg', 'lib', 'index.js');
const available = existsSync(prepared);

describe('provider wiring against a deterministic stub', { skip: available ? false : 'run scripts/prepare-test-runtime.mjs first' }, () => {
  const repo = join(import.meta.dirname, '..');

  it('spawns, parses, settles as completed, and verifies the artifact', () => {
    const out = execFileSync(
      process.execPath,
      ['scripts/provider-e2e.mjs', '--cwd', repo, '--agy-command', join(repo, 'scripts', 'fake-agy.mjs'), '--transport', 'print'],
      { cwd: repo, encoding: 'utf8', timeout: 60_000 },
    );
    assert.match(out, /registered provider: agy/);
    assert.match(out, /stopReason: completed/);
    assert.match(out, /artifact verified/);
    assert.match(out, /E2E OK/);
  });

  it('reports a CLI quota rejection as an error with the provider reason', () => {
    let failed;
    try {
      execFileSync(
        process.execPath,
        ['scripts/provider-e2e.mjs', '--cwd', repo, '--agy-command', join(repo, 'scripts', 'fake-agy.mjs'),
         '--transport', 'print', '--prompt', 'write the file FAKE_QUOTA'],
        { cwd: repo, encoding: 'utf8', timeout: 60_000 },
      );
    } catch (error) {
      failed = error;
    }
    assert.ok(failed, 'the stub must make the run fail');
    const output = `${failed.stdout ?? ''}${failed.stderr ?? ''}`;
    assert.match(output, /stopReason: error/);
    // Fixed diagnostic category; product-authored CLI text stays out of the parent-visible diagnostic.
    assert.match(output, /category: limit/);
    assert.match(output, /transport: print/);
  });
});
