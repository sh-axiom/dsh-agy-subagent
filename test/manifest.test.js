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
    // engines.dsh is the single compatibility gate: it must keep the 0.2.x line the plugin was
    // written for and the 0.3.x line whose subagent surface was verified unchanged.
    assert.match(manifest.engines.dsh, /\^0\.2\.2-rc\.1/);
    assert.match(manifest.engines.dsh, /\^0\.3\.0-rc\.2/);
    for (const required of ['src', 'lib/index.js', 'lib/run.js', 'lib/events.js', 'lib/acp.js', 'cordis.patch.yml', 'icon.svg']) {
      assert.ok(manifest.files.includes(required), `files must ship ${required}`);
    }
    assert.equal(manifest.scripts.build, 'tsc -p tsconfig.json');
    assert.equal(manifest.scripts.test, 'node --test test/*.test.js');
    assert.ok(manifest.devDependencies?.typescript, 'TypeScript is a devDependency for the build');
  });

  it('declares peer ranges that cover the DSH 0.3 runtime line too', () => {
    for (const name of [
      '@deepseek-ai/dsh-subagent',
      '@deepseek-ai/dsh-subprocess',
      '@deepseek-ai/dsh-timeout',
      '@deepseek-ai/dsh-brand',
      '@deepseek-ai/dsh-sdk-protocol',
      '@deepseek-ai/dsh-llm',
    ]) {
      assert.match(manifest.peerDependencies[name], /\^0\.3\.0-rc\.2/, `${name} peer range must cover 0.3.x`);
    }
    assert.match(manifest.peerDependencies['@deepseek-ai/cordis'], /~4\.2\.0/);
    assert.match(manifest.peerDependencies['@deepseek-ai/schemastery'], /~3\.20\.0/);
  });
});
