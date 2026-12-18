import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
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
  cleanupAgyConversation,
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

  it('counts only frame content bytes, accepts the exact limit and fails above it', async () => {
    const exact = new BoundedLineInput(16);
    const exactOut = [];
    exact.on('data', (chunk) => exactOut.push(chunk.toString()));
    exact.write('0123456789abcdef\n');
    await new Promise((resolve) => exact.end(resolve));
    assert.equal(exactOut.join(''), '0123456789abcdef\n');
    assert.equal(exact.oversizedFrames, 0);

    const crlf = new BoundedLineInput(16);
    const crlfOut = [];
    crlf.on('data', (chunk) => crlfOut.push(chunk.toString()));
    crlf.write('0123456789abcdef\r\n');
    await new Promise((resolve) => crlf.end(resolve));
    assert.equal(crlfOut.join(''), '0123456789abcdef\r\n');
    assert.equal(crlf.oversizedFrames, 0);

    const over = new BoundedLineInput(16);
    const failure = new Promise((resolve) => over.once('error', resolve));
    over.write('0123456789abcdefg\n');
    const error = await failure;
    assert.match(String(error.message), /exceeded 16 bytes/);
    assert.equal(over.oversizedFrames, 1);

    const partial = new BoundedLineInput(16);
    const partialFailure = new Promise((resolve) => partial.once('error', resolve));
    partial.write('x'.repeat(19));
    const partialError = await partialFailure;
    assert.match(String(partialError.message), /exceeded 16 bytes/);
    assert.equal(partial.oversizedFrames, 1);
  });
});

describe('conversation cleanup helper', { skip: available ? false : 'run scripts/prepare-test-runtime.mjs first' }, () => {
  const handleWith = (done, onTerminate = () => {}) => ({
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    done,
    terminate: onTerminate,
  });
  const collect = (messages) => (message) => messages.push(message);

  it('runs `conversations clean --yes <id>` and stays quiet on success', async () => {
    const calls = [];
    const details = [];
    await cleanupAgyConversation({
      spawn: (spec) => {
        calls.push(spec);
        return handleWith(Promise.resolve({ exitCode: 0, signal: null }));
      },
      command: 'agy',
      sessionId: 'abc-123',
      cwd: '/w',
      env: {},
      timeoutMs: 200,
      onDetail: collect(details),
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, ['agy', 'conversations', 'clean', '--yes', 'abc-123']);
    assert.deepEqual(details, []);
  });

  it('reports non-zero exits and rejections through onDetail', async () => {
    const details = [];
    await cleanupAgyConversation({
      spawn: () => handleWith(Promise.resolve({ exitCode: 1, signal: null })),
      command: 'agy',
      sessionId: 'abc-123',
      cwd: '/w',
      timeoutMs: 200,
      onDetail: collect(details),
    });
    assert.match(details[0], /cleanup exited with code=1 signal=null/);

    details.length = 0;
    await cleanupAgyConversation({
      spawn: () => handleWith(Promise.reject(new Error('boom'))),
      command: 'agy',
      sessionId: 'abc-123',
      cwd: '/w',
      timeoutMs: 200,
      onDetail: collect(details),
    });
    assert.match(details[0], /cleanup failed: boom/);
  });

  it('times out, terminates the child and never rejects', async () => {
    let terminated = false;
    const details = [];
    const started = Date.now();
    await cleanupAgyConversation({
      spawn: () => handleWith(new Promise(() => {}), () => {
        terminated = true;
      }),
      command: 'agy',
      sessionId: 'abc-123',
      cwd: '/w',
      timeoutMs: 20,
      onDetail: collect(details),
    });
    assert.equal(terminated, true);
    assert.match(details[0], /cleanup timed out after 20ms/);
    assert.ok(Date.now() - started < 1000);
  });

  it('skips an unsafe session id without spawning', async () => {
    let spawnCalls = 0;
    const details = [];
    await cleanupAgyConversation({
      spawn: () => {
        spawnCalls += 1;
        return handleWith(Promise.resolve({ exitCode: 0, signal: null }));
      },
      command: 'agy',
      sessionId: '--yes',
      cwd: '/w',
      timeoutMs: 20,
      onDetail: collect(details),
    });
    assert.equal(spawnCalls, 0);
    assert.match(details[0], /invalid session id/);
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
