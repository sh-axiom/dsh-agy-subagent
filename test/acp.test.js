import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Deterministic ACP coverage: argv/framing helpers here, the full provider path through
// scripts/fake-agy-acp.mjs below. Neither touches account quota. `lib/acp.js` imports the shared
// DSH JSON-RPC transport, so helper tests import the prepared runtime copy (like index.test.js).
const repo = join(import.meta.dirname, '..');
const preparedLib = join(repo, '.scratch', 'e2e-pkg', 'lib');
const prepared = join(preparedLib, 'index.js');
const available = existsSync(prepared);
const acpModule = available ? await import(pathToFileURL(join(preparedLib, 'acp.js')).href) : {};
const {
  BoundedLineInput,
  buildAcpArgv,
  looksLikeQuotaNotice,
  ACP_TRANSPORT,
  ACP_PROTOCOL_VERSION,
} = acpModule;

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

describe('acp helpers', { skip: available ? false : 'run scripts/prepare-test-runtime.mjs first' }, () => {
  it('builds `agy acp --stdio` argv without putting the prompt on the command line', () => {
    assert.deepEqual(buildAcpArgv({ command: 'agy' }), ['agy', 'acp', '--stdio']);
    const flagged = buildAcpArgv({ command: 'agy', agent: 'reviewer', skipPermissions: true, sandbox: true, addDirs: ['/w/a', ''] });
    assert.deepEqual(flagged, ['agy', 'acp', '--stdio', '--agent', 'reviewer', '--dangerously-skip-permissions', '--sandbox', '--add-dir', '/w/a']);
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

  it('drops oversized frames before the shared transport sees them', async () => {
    const input = new BoundedLineInput(16);
    const output = [];
    input.on('data', (chunk) => output.push(chunk.toString()));
    input.write('{"a":1}\n{"long":"0123456789"}\n{"b":2}\n');
    input.write('{"partial":"0123456789');
    input.write('0123456789"}\n');
    input.end('{"tail":3}');
    await new Promise((resolve) => input.on('end', resolve));
    assert.equal(output.join(''), '{"a":1}\n{"b":2}\n{"tail":3}');
    assert.equal(input.oversizedFrames, 2);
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

  it('denies a permission request unless skipPermissions is explicitly enabled', () => {
    const denied = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--prompt', 'write it FAKE_PERMISSION',
    ]);
    assert.equal(denied.status, 0, denied.output.slice(-400));
    assert.match(denied.output, /permission outcome: reject-once/);
    assert.match(denied.output, /stopReason: completed/);

    const allowed = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--skip-permissions', 'true',
      '--prompt', 'write it FAKE_PERMISSION',
    ]);
    assert.equal(allowed.status, 0, allowed.output.slice(-400));
    assert.match(allowed.output, /permission outcome: allow-once/);
    assert.match(allowed.output, /stopReason: completed/);
  });

  it('rejects a configured model the session does not offer', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--model', 'not-a-real-model',
    ]);
    assert.notEqual(status, 0);
    // A configured-but-unoffered model fails at startup, before a run is published.
    assert.match(output, /start failure:/);
    assert.match(output, /category: invalid-request/);
    assert.match(output, /reason: configured model is not offered/);
    assert.match(output, /offered: gemini-4-carbon-high/);
  });

  it('turns an account-limit message into an error instead of success', () => {
    const { output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--prompt', 'run FAKE_QUOTA',
    ]);
    assert.match(output, /stopReason: error/);
    assert.match(output, /category: limit/);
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
      /category: product-error/);
    assert.match(runE2e(['--agy-command', stub, '--transport', 'acp', '--prompt', 'run FAKE_EMPTY']).output,
      /category: invalid-result/);
  });

  it('applies a thought level through the ACP session config option', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--thought-level', 'medium',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /stopReason: completed/);
  });

  it('passes configured MCP servers into session/new', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp',
      '--mcp-server', '{"name":"demo","command":"echo"}',
      '--prompt', 'report FAKE_MCP',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /mcp servers: .*demo.*echo/);
  });

  it('cleans up the agy conversation when cleanupConversation is enabled', () => {
    const { status, output } = runE2e([
      '--agy-command', stub, '--transport', 'acp', '--cleanup-conversation', 'true',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /conversation cleanup verified/);
    assert.match(output, /stopReason: completed/);
  });

  it('keeps the legacy print transport working', () => {
    const { status, output } = runE2e([
      '--agy-command', join(repo, 'scripts', 'fake-agy.mjs'), '--transport', 'print',
    ]);
    assert.equal(status, 0, output.slice(-400));
    assert.match(output, /stopReason: completed/);
  });
});
