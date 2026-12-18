import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { buildAcpArgv, looksLikeQuotaNotice, ACP_TRANSPORT, ACP_PROTOCOL_VERSION } from '../lib/acp.js';

// Deterministic ACP coverage: argv/framing helpers here, the full provider path through
// scripts/fake-agy-acp.mjs below. Neither touches account quota.
const repo = join(import.meta.dirname, '..');
const prepared = join(repo, '.scratch', 'e2e-pkg', 'lib', 'index.js');
const available = existsSync(prepared);

function runE2e(args) {
  try {
    const stdout = execFileSync(
      process.execPath,
      ['scripts/provider-e2e.mjs', '--cwd', repo, ...args],
      { cwd: repo, encoding: 'utf8', timeout: 90_000 },
    );
    return { status: 0, output: stdout };
  } catch (error) {
    return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

describe('acp helpers', () => {
  it('builds `agy acp --stdio` argv without putting the prompt on the command line', () => {
    assert.deepEqual(buildAcpArgv({ command: 'agy' }), ['agy', 'acp', '--stdio']);
    const flagged = buildAcpArgv({ command: 'agy', skipPermissions: true, sandbox: true, addDirs: ['/w/a', ''] });
    assert.deepEqual(flagged, ['agy', 'acp', '--stdio', '--dangerously-skip-permissions', '--sandbox', '--add-dir', '/w/a']);
  });

  it('recognises the account-limit text the CLI masks as a normal message', () => {
    assert.equal(looksLikeQuotaNotice('⚠ Individual quota reached. Please upgrade your subscription.'), true);
    assert.equal(looksLikeQuotaNotice('RESOURCE_EXHAUSTED (429)'), true);
    assert.equal(looksLikeQuotaNotice('Created e2e.txt and wrote E2E_OK.'), false);
    assert.equal(looksLikeQuotaNotice(''), false);
  });

  it('advertises the ACP transport id and protocol version', () => {
    assert.equal(ACP_TRANSPORT, 'acp');
    assert.equal(ACP_PROTOCOL_VERSION, 1);
  });
});

describe('acp provider path against a deterministic stub', { skip: available ? false : 'run scripts/prepare-test-runtime.mjs first' }, () => {
  const stub = join(repo, 'scripts', 'fake-agy-acp.mjs');

  it('completes a delegation and verifies the artifact', () => {
    const { status, output } = runE2e(['--agy-command', stub, '--transport', 'acp']);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /stopReason: completed/);
    assert.match(output, /artifact verified/);
  });

  it('answers a permission request and still completes', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--prompt', 'write it FAKE_PERMISSION',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /permission outcome: allow-once/);
    assert.match(output, /stopReason: completed/);
  });

  it('rejects a configured model the session does not offer', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--model', 'not-a-real-model',
    ]);
    assert.notEqual(status, 0);
    assert.match(output, /reason: configured model is not offered/);
    assert.match(output, /available: gemini-4-carbon-high/);
  });

  it('turns an account-limit message into an error instead of success', () => {
    const { output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--prompt', 'run FAKE_QUOTA',
    ]);
    assert.match(output, /stopReason: error/);
    assert.match(output, /reason: account limit reported as a message/);
  });

  it('turns a refusal and an empty answer into errors', () => {
    for (const marker of ['FAKE_REFUSAL', 'FAKE_EMPTY']) {
      const { output } = runE2e([
        '--agy-command', stub, '--transport', 'acp', '--prompt', `run ${marker}`,
      ]);
      assert.match(output, /stopReason: error/, marker);
    }
    assert.match(runE2e(['--agy-command', stub, '--transport', 'acp', '--prompt', 'run FAKE_REFUSAL']).output,
      /reason: agent refused the task/);
    assert.match(runE2e(['--agy-command', stub, '--transport', 'acp', '--prompt', 'run FAKE_EMPTY']).output,
      /reason: empty answer/);
  });

  it('keeps the legacy print transport working', () => {
    const { status, output } = runE2e([
      '--agy-command', join(repo, 'scripts', 'fake-agy.mjs'), '--transport', 'print',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /stopReason: completed/);
  });
});
