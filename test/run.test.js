import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { buildAgyArgv, MAX_PROMPT_BYTES, startAgyRun } from '../lib/run.js';

function createFakeChild({ autoWaitForExit = true } = {}) {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  let endCalls = 0;
  let terminateCalls = 0;
  let waitForExitCalls = 0;

  let resolveDone;
  let rejectDone;
  const done = new Promise((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  let resolveWait;
  let rejectWait;
  const waitGate = new Promise((resolve, reject) => {
    resolveWait = resolve;
    rejectWait = reject;
  });

  const child = {
    stdin: {
      end() {
        endCalls += 1;
      },
    },
    stdout,
    stderr,
    done,
    waitForExit() {
      waitForExitCalls += 1;
      if (autoWaitForExit) return Promise.resolve(true);
      return waitGate;
    },
    terminate() {
      terminateCalls += 1;
    },
  };

  return {
    child,
    stdout,
    stderr,
    resolveDone,
    rejectDone,
    resolveWait,
    rejectWait,
    stats: () => ({ endCalls, terminateCalls, waitForExitCalls }),
  };
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function limitDiagnostic(diagnostic) {
  const bytes = utf8Encoder.encode(diagnostic);
  if (bytes.byteLength <= 4096) return diagnostic;
  const suffix = '\n[diagnostic truncated]';
  let end = 4096 - utf8Encoder.encode(suffix).byteLength;
  while (end > 0 && (bytes[end] & 0b1100_0000) === 0b1000_0000) end -= 1;
  return utf8Decoder.decode(bytes.subarray(0, end)) + suffix;
}

async function fakeSettleRunResult(parts) {
  try {
    const result = await parts.attempt();
    if (parts.cancelled()) {
      return { output: parts.collectOutput(), stopReason: 'aborted' };
    }
    return result.diagnostic === undefined
      ? result
      : { ...result, diagnostic: limitDiagnostic(result.diagnostic) };
  } catch (error) {
    if (parts.cancelled()) {
      return { output: parts.collectOutput(), stopReason: 'aborted' };
    }
    try {
      parts.onError?.(error instanceof Error ? error : new Error(String(error)), 'error');
    } catch {
      // Diagnostic sink cannot fail settlement.
    }
    const collected = parts.collectDiagnostic?.();
    const diagnostic = collected === undefined ? undefined : limitDiagnostic(collected);
    return {
      output: parts.collectOutput(),
      ...(diagnostic === undefined ? {} : { diagnostic }),
      stopReason: 'error',
    };
  } finally {
    parts.signal.removeEventListener('abort', parts.onAbort);
  }
}

function fakeSubprocessRunHandle(parts) {
  let disposal;
  return {
    id: parts.id,
    result: parts.result,
    teardown: parts.teardown,
    dispose() {
      if (disposal !== undefined) return disposal;
      parts.signal.removeEventListener('abort', parts.onAbort);
      parts.requestCancel();
      disposal = parts.teardown();
      return disposal;
    },
  };
}

function makeBaseSpec(spawn, overrides = {}) {
  return {
    model: 'gemini-4-argon-high',
    mode: 'accept-edits',
    skipPermissions: true,
    sandbox: false,
    addDirs: [],
    env: {},
    command: 'agy',
    printTimeoutMs: 0,
    disposeGraceMs: 3000,
    spawn,
    settleRunResult: fakeSettleRunResult,
    subprocessRunHandle: fakeSubprocessRunHandle,
    assertUsableCwd: (_prefix, _label, cwd) => cwd,
    brandRunId: () => 'run-id-1',
    onUsage: () => {},
    onError: () => {},
    logger: { info() {}, warn() {} },
    ...overrides,
  };
}

describe('buildAgyArgv (print transport)', () => {
  it('omits an unset model and maps new options to CLI flags', () => {
    assert.deepEqual(buildAgyArgv('hi', {}), [
      'agy', '-p', 'hi', '--output-format', 'stream-json', '--mode', 'accept-edits',
    ]);
    assert.deepEqual(
      buildAgyArgv('hi', { model: 'm1', mode: 'default', agent: 'reviewer', thoughtLevel: 'high' }),
      ['agy', '-p', 'hi', '--output-format', 'stream-json', '--model', 'm1', '--agent', 'reviewer', '--effort', 'high'],
    );
  });
});

describe('startAgyRun', () => {
  it('rejects empty, non-text, or blank prompts before calling spawn', async () => {
    let spawnCalled = 0;
    const spec = makeBaseSpec(() => {
      spawnCalled += 1;
      throw new Error('should not spawn');
    });
    const controller = new AbortController();

    await assert.rejects(
      () => startAgyRun({ cwd: '/tmp/work', prompt: [], signal: controller.signal }, spec),
      /text blocks/,
    );
    await assert.rejects(
      () => startAgyRun({
        cwd: '/tmp/work',
        prompt: [{ type: 'image', data: 'abc' }],
        signal: controller.signal,
      }, spec),
      /text blocks/,
    );
    await assert.rejects(
      () => startAgyRun({
        cwd: '/tmp/work',
        prompt: [{ type: 'text', text: '   \n\t  ' }],
        signal: controller.signal,
      }, spec),
      /must not be empty/,
    );
    await assert.rejects(
      () => startAgyRun({
        cwd: '/tmp/work',
        prompt: [{ type: 'text', text: 'a\u0000b' }],
        signal: controller.signal,
      }, spec),
      /NUL/,
    );
    await assert.rejects(
      () => startAgyRun({
        cwd: '/tmp/work',
        prompt: [{ type: 'text', text: 'x'.repeat(MAX_PROMPT_BYTES + 1) }],
        signal: controller.signal,
      }, spec),
      /exceed/,
    );
    // The limit itself must be accepted: it sits below the measured execve E2BIG boundary.
    const boundary = createFakeChild();
    const boundaryHandle = await startAgyRun(
      {
        cwd: '/tmp/work',
        prompt: [{ type: 'text', text: 'y'.repeat(MAX_PROMPT_BYTES - 1) }],
        signal: controller.signal,
      },
      makeBaseSpec(() => boundary.child),
    );
    boundary.stdout.emit('data', `${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'ok' } })}\n`);
    boundary.stdout.emit('end');
    boundary.resolveDone({ exitCode: 0, signal: null });
    await boundaryHandle.result;
    assert.equal(spawnCalled, 0);
  });

  it('rejects pre-aborted signals before calling spawn', async () => {
    let spawnCalled = 0;
    const controller = new AbortController();
    controller.abort();
    const spec = makeBaseSpec(() => {
      spawnCalled += 1;
      throw new Error('should not spawn');
    });

    await assert.rejects(
      () => startAgyRun({
        cwd: '/tmp/work',
        prompt: [{ type: 'text', text: 'do task' }],
        signal: controller.signal,
      }, spec),
      /aborted before startup/,
    );
    assert.equal(spawnCalled, 0);
  });

  it('builds exact argv for defaults and overrides and joins multi-block prompts', async () => {
    const capturedSpecs = [];
    const controller = new AbortController();

    // 1. Defaults
    const fake1 = createFakeChild();
    const handle1 = await startAgyRun(
      {
        cwd: '/tmp/proj',
        prompt: [{ type: 'text', text: 'Part 1' }, { type: 'text', text: 'Part 2' }],
        signal: controller.signal,
      },
      makeBaseSpec((spawnSpec) => {
        capturedSpecs.push(spawnSpec);
        return fake1.child;
      }),
    );
    fake1.stdout.emit('data', `${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'ok' } })}\n`);
    fake1.stdout.emit('end');
    fake1.resolveDone({ exitCode: 0, signal: null });
    await handle1.result;

    assert.deepEqual(capturedSpecs[0], {
      argv: [
        'agy',
        '-p',
        'Part 1\n\nPart 2',
        '--output-format',
        'stream-json',
        '--model',
        'gemini-4-argon-high',
        '--mode',
        'accept-edits',
        '--dangerously-skip-permissions',
      ],
      cwd: '/tmp/proj',
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 3000,
      env: {},
      signal: controller.signal,
    });
    assert.equal(capturedSpecs[0].argv.includes('--log-file'), false);
    assert.equal(capturedSpecs[0].argv.includes('--sandbox'), false);
    assert.equal(capturedSpecs[0].argv.includes('--print-timeout'), false);

    // 2. Overrides
    const fake2 = createFakeChild();
    const handle2 = await startAgyRun(
      {
        cwd: '/tmp/proj-2',
        prompt: [{ type: 'text', text: 'Plan only' }],
        signal: controller.signal,
      },
      makeBaseSpec(
        (spawnSpec) => {
          capturedSpecs.push(spawnSpec);
          return fake2.child;
        },
        {
          command: 'custom-agy',
          model: 'gemini-4-argon-high',
          mode: 'plan',
          skipPermissions: false,
          sandbox: true,
          addDirs: ['/tmp/extra-a', '/tmp/extra-b'],
          printTimeoutMs: 45,
          disposeGraceMs: 5000,
          env: { CUSTOM_FLAG: '1' },
        },
      ),
    );
    fake2.stdout.emit('data', `${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'planned' } })}\n`);
    fake2.stdout.emit('end');
    fake2.resolveDone({ exitCode: 0, signal: null });
    await handle2.result;

    assert.deepEqual(capturedSpecs[1], {
      argv: [
        'custom-agy',
        '-p',
        'Plan only',
        '--output-format',
        'stream-json',
        '--model',
        'gemini-4-argon-high',
        '--mode',
        'plan',
        '--sandbox',
        '--add-dir',
        '/tmp/extra-a',
        '--add-dir',
        '/tmp/extra-b',
        '--print-timeout',
        '45ms',
      ],
      cwd: '/tmp/proj-2',
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 5000,
      env: { CUSTOM_FLAG: '1' },
      signal: controller.signal,
    });
  });

  it('maps SUCCESS with text and empty response, and records usage', async () => {
    const controller = new AbortController();
    const usages = [];
    const warnings = [];

    const fake1 = createFakeChild();
    const handle1 = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal },
      makeBaseSpec(() => fake1.child, { onUsage: (u) => usages.push(u) }),
    );
    fake1.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: 'Done!',
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      },
    })}\n`);
    fake1.stdout.emit('end');
    fake1.resolveDone({ exitCode: 0, signal: null });

    const res1 = await handle1.result;
    assert.deepEqual(res1, {
      output: [{ type: 'text', text: 'Done!' }],
      stopReason: 'completed',
    });
    assert.deepEqual(usages, [{ input_tokens: 10, output_tokens: 5, total_tokens: 15 }]);

    // Empty response on SUCCESS + denied_actions logged only
    const fake2 = createFakeChild();
    const handle2 = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal },
      makeBaseSpec(() => fake2.child, {
        logger: { info() {}, warn: (msg) => warnings.push(msg) },
      }),
    );
    fake2.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: '',
        denied_actions: [{ action: 'write_file', display_name: 'WriteFile' }],
      },
    })}\n`);
    fake2.stdout.emit('end');
    fake2.resolveDone({ exitCode: 0, signal: null });

    const res2 = await handle2.result;
    assert.deepEqual(res2.output, []);
    assert.equal(res2.stopReason, 'error');
    assert.match(res2.diagnostic, /denied_actions: write_file/);
    assert.equal(warnings.length, 0);
  });

  it('discards an oversized stdout line and reports it, and filters untrusted usage keys', async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const diagnostics = [];
    const usages = [];
    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal },
      makeBaseSpec(() => fake.child, {
        onUsage: (u) => usages.push(u),
        onError: () => diagnostics.push('failed'),
      }),
    );
    // A newline-free chunk larger than the per-line cap must be dropped, not buffered.
    fake.stdout.emit('data', 'x'.repeat(1200 * 1024));
    fake.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'ERROR',
        response: '',
        finished_reason: 'print_timeout',
        usage: { input_tokens: 7, output_tokens: 3, total_tokens: 10, leaked: 'SECRET', note: { deep: true } },
      },
    })}\n`);
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: 3, signal: null });
    const result = await handle.result;

    assert.equal(result.stopReason, 'error');
    assert.match(result.diagnostic, /oversized lines: 1/);
    assert.match(result.diagnostic, /finished: print_timeout/);
    assert.equal(result.diagnostic.includes('SECRET'), false);
    assert.deepEqual(usages, [{ input_tokens: 7, output_tokens: 3, total_tokens: 10 }]);
  });

  it('classifies a CLI quota error as limit and keeps product text out of the diagnostic', async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal },
      makeBaseSpec(() => fake.child),
    );
    fake.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'ERROR',
        response: '',
        finished_reason: 'error',
        error: 'Individual quota reached. Please upgrade your subscription.\nResets in 2h33m.',
      },
    })}\n`);
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: 3, signal: null });
    const result = await handle.result;

    assert.equal(result.stopReason, 'error');
    assert.match(result.diagnostic, /finished: error/);
    assert.match(result.diagnostic, /category: limit/);
    assert.equal(result.diagnostic.includes('Individual quota reached'), false);
    assert.equal(result.diagnostic.includes('Resets in'), false);
    assert.ok(Buffer.byteLength(result.diagnostic, 'utf8') <= 4096);
  });

  it('settles a terminal result without waiting for process exit', async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'hi' }], signal: controller.signal },
      makeBaseSpec(() => fake.child),
    );
    fake.stdout.emit('data', `${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'early' } })}\n`);
    const result = await Promise.race([
      handle.result,
      new Promise((_, reject) => setTimeout(() => reject(new Error('result settlement timed out')), 500)),
    ]);
    assert.deepEqual(result, { output: [{ type: 'text', text: 'early' }], stopReason: 'completed' });
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: 0, signal: null });
  });

  it('maps FAILED status to error with safe bounded diagnostic without leaking secrets', async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const onErrors = [];
    const usages = [];
    const secretPrompt = 'SECRET_PROMPT_VALUE_DO_NOT_LEAK';
    const secretEnv = 'SUPER_SECRET_TOKEN_12345';

    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: secretPrompt }], signal: controller.signal },
      makeBaseSpec(() => fake.child, {
        env: { API_TOKEN: secretEnv },
        onUsage: (u) => usages.push(u),
        onError: (err, reason) => onErrors.push({ err, reason }),
      }),
    );

    fake.stderr.emit('data', `stderr leak ${secretEnv} ${secretPrompt}`);
    fake.stdout.emit('data', '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"partial "}}\n');
    fake.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'FAILED',
        response: 'partial output',
        usage: { input_tokens: 20, output_tokens: 3, total_tokens: 23 },
        denied_actions: [{ action: 'run_command', display_name: 'RunCommand' }],
      },
    })}\n`);
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: 2, signal: null });

    const res = await handle.result;
    assert.equal(res.stopReason, 'error');
    assert.deepEqual(res.output, [{ type: 'text', text: 'partial output' }]);
    assert.ok(res.diagnostic);
    assert.match(res.diagnostic, /FAILED/);
    assert.match(res.diagnostic, /run_command/);
    assert.match(res.diagnostic, /exit code: 2/);
    assert.equal(res.diagnostic.includes(secretPrompt), false);
    assert.equal(res.diagnostic.includes(secretEnv), false);
    assert.ok(Buffer.byteLength(res.diagnostic, 'utf8') <= 4096);
    assert.equal(usages.length, 1);
    assert.equal(onErrors.length, 1);
  });

  it('handles malformed NDJSON mixed with valid lines and handles missing result + process exit', async () => {
    const controller = new AbortController();

    // Mixed malformed + valid SUCCESS
    const fakeValid = createFakeChild();
    const h1 = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'go' }], signal: controller.signal },
      makeBaseSpec(() => fakeValid.child),
    );
    fakeValid.stdout.emit('data', Buffer.from('not-json\n{"event":"init"}\n{"bad":\n'));
    fakeValid.stdout.emit('data', Buffer.from(`${JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'recovered' } })}\n`));
    fakeValid.stdout.emit('end');
    fakeValid.resolveDone({ exitCode: 0, signal: null });
    const r1 = await h1.result;
    assert.deepEqual(r1, { output: [{ type: 'text', text: 'recovered' }], stopReason: 'completed' });

    // Missing result + process exit (never rejects after publication)
    const fakeMissing = createFakeChild();
    const h2 = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'go' }], signal: controller.signal },
      makeBaseSpec(() => fakeMissing.child),
    );
    fakeMissing.stdout.emit('data', '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"chunk"}}\n');
    fakeMissing.stdout.emit('end');
    fakeMissing.resolveDone({ exitCode: 1, signal: null });
    const r2 = await h2.result;
    assert.equal(r2.stopReason, 'error');
    assert.deepEqual(r2.output, [{ type: 'text', text: 'chunk' }]);
    assert.match(r2.diagnostic, /missing result event/);
    assert.match(r2.diagnostic, /exit code: 1/);

    // Child.done rejects after publication -> still resolves (never rejects!)
    const fakeReject = createFakeChild();
    const h3 = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'go' }], signal: controller.signal },
      makeBaseSpec(() => fakeReject.child),
    );
    fakeReject.stdout.emit('end');
    fakeReject.rejectDone(new Error('process wait failed'));
    const r3 = await h3.result;
    assert.equal(r3.stopReason, 'error');
    assert.match(r3.diagnostic, /process failure/);
  });

  it('settles as aborted on request signal abort with partial output', async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'long task' }], signal: controller.signal },
      makeBaseSpec(() => fake.child),
    );

    fake.stdout.emit('data', '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"partial answer"}}\n');
    controller.abort();

    const res = await handle.result;
    assert.equal(res.stopReason, 'aborted');
    assert.deepEqual(res.output, [{ type: 'text', text: 'partial answer' }]);
    assert.equal(fake.stats().terminateCalls, 1);

    // Clean up fake done
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: null, signal: 'SIGTERM' });
    await handle.dispose();
  });

  it('keeps stderr tail bounded <= 8192 bytes and keeps teardown idempotent when called twice', async () => {
    const controller = new AbortController();
    const fake = createFakeChild({ autoWaitForExit: false });
    const handle = await startAgyRun(
      { cwd: '/tmp/work', prompt: [{ type: 'text', text: 'task' }], signal: controller.signal },
      makeBaseSpec(() => fake.child),
    );

    // Emit > 16KB of stderr to verify large stderr never breaks or enters diagnostic
    fake.stderr.emit('data', Buffer.alloc(16384, 'x'));
    fake.stdout.emit('data', `${JSON.stringify({
      event: 'result',
      result: {
        status: 'FAILED',
        response: '',
        denied_actions: Array.from({ length: 200 }, (_, i) => ({ action: `tool_${i}_${'a'.repeat(40)}` })),
      },
    })}\n`);
    fake.stdout.emit('end');
    fake.resolveDone({ exitCode: 1, signal: null });

    const res = await handle.result;
    assert.equal(res.stopReason, 'error');
    assert.ok(Buffer.byteLength(res.diagnostic, 'utf8') <= 4096);
    assert.match(res.diagnostic, /stderr bytes: 16384/);
    assert.equal(res.diagnostic.includes('xxxx'), false);

    // Call teardown directly twice AND dispose twice; underlying child teardown runs once
    const t1 = handle.teardown();
    const t2 = handle.teardown();
    assert.equal(t1, t2);
    fake.resolveWait(true);
    await Promise.all([t1, t2]);
    await Promise.all([handle.dispose(), handle.dispose()]);

    const stats = fake.stats();
    assert.equal(stats.endCalls, 1);
    assert.equal(stats.terminateCalls, 1);
    assert.equal(stats.waitForExitCalls, 1);
  });
});
