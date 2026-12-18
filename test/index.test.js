import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// `lib/index.js` imports the DSH runtime packages, which this repository does not install.
// `node scripts/prepare-test-runtime.mjs` builds an importable copy under .scratch/e2e-pkg;
// without it these tests skip instead of failing a fresh checkout.
const prepared = join(import.meta.dirname, '..', '.scratch', 'e2e-pkg', 'lib', 'index.js');
const available = existsSync(prepared);

describe('plugin module (apply/Config)', { skip: available ? false : 'run scripts/prepare-test-runtime.mjs to exercise apply()' }, () => {
  it('registers exactly one provider with the documented posture', async () => {
    const mod = await import(pathToFileURL(prepared).href);
    assert.equal(mod.name, 'subagent-agy');
    assert.deepEqual(mod.inject, ['subagents', 'subprocess']);

    const registered = [];
    const ctx = {
      logger: { info() {}, warn() {}, debug() {} },
      subprocess: { spawn() { throw new Error('not used'); } },
      subagents: { registerProvider(p) { registered.push(p); } },
    };
    mod.apply(ctx, {});
    assert.equal(registered.length, 1);

    const provider = registered[0];
    assert.equal(provider.name, 'agy');
    assert.equal(provider.inheritsParentContext, false);
    assert.deepEqual(provider.capabilities, {
      agentOptions: false,
      agentPreset: false,
      outputSchema: false,
      depthLimit: false,
    });
  });

  it('resolves defaults through the exported Config schema', async () => {
    const mod = await import(pathToFileURL(prepared).href);
    const resolved = mod.Config({});
    // Omitted model leaves agy's native model selection in force (official providers' posture).
    assert.equal(resolved.model, undefined);
    assert.equal(resolved.mode, 'accept-edits');
    // Unattended approval prompts are denied unless skipPermissions is explicitly enabled.
    assert.equal(resolved.skipPermissions, false);
    assert.equal(resolved.sandbox, false);
    assert.equal(resolved.printTimeoutMs, 0);
    assert.equal(resolved.disposeGraceMs, 3000);
    assert.deepEqual(resolved.addDirs, []);
    assert.equal(resolved.agent, undefined);
    assert.equal(resolved.thoughtLevel, undefined);
    assert.deepEqual(resolved.mcpServers, []);
    assert.equal(resolved.cleanupConversation, false);
  });

  it('accepts the optional P3 fields through the schema', async () => {
    const mod = await import(pathToFileURL(prepared).href);
    const resolved = mod.Config({
      mode: 'default',
      agent: 'reviewer',
      thoughtLevel: 'high',
      mcpServers: [{ name: 'demo', command: 'echo' }],
      cleanupConversation: true,
    });
    assert.equal(resolved.mode, 'default');
    assert.equal(resolved.agent, 'reviewer');
    assert.equal(resolved.thoughtLevel, 'high');
    assert.deepEqual(resolved.mcpServers, [{ name: 'demo', command: 'echo' }]);
    assert.equal(resolved.cleanupConversation, true);
  });

  it('rejects an invalid configuration instead of coercing it', async () => {
    const mod = await import(pathToFileURL(prepared).href);
    assert.throws(() => mod.Config({ skipPermissions: 'false' }), /boolean/i);
    assert.throws(() => mod.Config({ mode: 'yolo' }), /auto|accept-edits|plan/i);
  });

  it('rejects an already-aborted request without touching the subprocess service', async () => {
    const mod = await import(pathToFileURL(prepared).href);
    const registered = [];
    let spawnCalls = 0;
    const ctx = {
      logger: { info() {}, warn() {}, debug() {} },
      subprocess: { spawn() { spawnCalls += 1; throw new Error('must not spawn'); } },
      subagents: { registerProvider(p) { registered.push(p); } },
    };
    mod.apply(ctx, {});
    const provider = registered[0];
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => provider.start({ cwd: import.meta.dirname, prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal }),
      /aborted before startup/,
    );
    assert.equal(spawnCalls, 0);
  });
});
