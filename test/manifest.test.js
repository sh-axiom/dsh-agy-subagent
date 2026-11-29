import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('package manifest', () => {
  it('declares a bundle patch and a semver version', () => {
    assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.type, 'module');
  });

  it('keeps runtime packages as documented but non-materializable peers', () => {
    const peers = Object.keys(manifest.peerDependencies ?? {});
    assert.ok(peers.length > 0, 'peerDependencies document the runtime contract');
    for (const name of peers) {
      assert.equal(
        manifest.peerDependenciesMeta?.[name]?.optional,
        true,
        `${name} must be optional so a package manager never installs a second runtime copy`,
      );
    }
  });

  it('gates compatibility through engines.dsh and ships the expected files', () => {
    assert.match(manifest.engines.dsh, /^\^0\.2\.2-rc/);
    for (const required of ['lib/index.js', 'lib/run.js', 'lib/events.js', 'cordis.patch.yml', 'icon.svg']) {
      assert.ok(manifest.files.includes(required), `files must ship ${required}`);
    }
  });
});
