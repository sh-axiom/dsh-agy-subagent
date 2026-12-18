/**
 * Agent Client Protocol (ACP) transport for one `agy acp --stdio` child: bounded JSON-RPC framing,
 * initialize/session handshake, model and mode selection, streaming `session/update` collection,
 * permission-request handling, and the same never-rejecting settlement contract as print mode.
 *
 * ACP is newline-delimited JSON-RPC 2.0: a frame with `id` + `method` is a request, `id` only is a
 * response, and `method` only is a notification. This module implements the client half; the
 * server half (the agy process) sends `session/update` notifications and may send
 * `session/request_permission` requests that must be answered.
 *
 * @module dsh-agy-subagent/acp
 */

import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import { textTask } from './run.js';

/** Transport id for the ACP (Agent Client Protocol) client. */
export const ACP_TRANSPORT = 'acp';

/** Transport id for the legacy one-shot print mode. */
export const PRINT_TRANSPORT = 'print';

/** ACP protocol version this client speaks. */
export const ACP_PROTOCOL_VERSION = 1;

/** Default ACP executable name resolved on PATH. */
export const ACP_SUBCOMMAND = 'acp';

/** Maximum bytes buffered for one JSON-RPC line before the run is failed. */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;

/** Maximum UTF-8 byte length for a provider-authored diagnostic. */
const MAX_DIAGNOSTIC_BYTES = 4096;

/** Maximum characters of one CLI reason embedded in a diagnostic. */
const MAX_REASON_CHARS = 180;

/**
 * The CLI reports account limits as an ordinary agent message and still answers `end_turn`, so a
 * quota rejection looks like success on the wire. These markers are the strings the CLI emits.
 */
const QUOTA_MARKERS = [
  'quota reached',
  'resource_exhausted',
  'please upgrade your subscription',
];

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function toError(value) {
  return value instanceof Error ? value : new Error(String(value));
}

function sanitizeToken(value, maxChars = 128) {
  return String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxChars);
}

function limitDiagnosticBytes(text, maxBytes = MAX_DIAGNOSTIC_BYTES) {
  const bytes = utf8Encoder.encode(text);
  if (bytes.byteLength <= maxBytes) return text;
  const suffix = '\n[diagnostic truncated]';
  let prefixBytes = Math.max(0, maxBytes - utf8Encoder.encode(suffix).byteLength);
  while (prefixBytes > 0 && (bytes[prefixBytes] & 0b1100_0000) === 0b1000_0000) {
    prefixBytes -= 1;
  }
  return utf8Decoder.decode(bytes.subarray(0, prefixBytes)) + suffix;
}

/** A run failure carrying a bounded, parent-safe diagnostic. */
export class AgyAcpFailure extends Error {
  constructor(diagnostic, cause) {
    super(`subagent-agy: ${diagnostic}`, cause === undefined ? undefined : { cause });
    this.name = 'AgyAcpFailure';
  }
}

/** Whether an assembled answer is actually an account-limit notice. */
export function looksLikeQuotaNotice(text) {
  const lowered = String(text ?? '').toLowerCase();
  return QUOTA_MARKERS.some((marker) => lowered.includes(marker));
}

function buildDiagnostic({ stage, stopReason = null, modeId = null, modelId = null, reason = null, cliReason = null, stderrBytes = 0, exitCode = null, signal = null, oversizedFrames = 0 }) {
  const fields = ['product: agy', 'transport: acp', `stage: ${sanitizeToken(stage, 32)}`];
  if (reason) fields.push(`reason: ${sanitizeToken(reason, 64)}`);
  if (stopReason) fields.push(`stop: ${sanitizeToken(stopReason, 48)}`);
  if (modeId) fields.push(`mode: ${sanitizeToken(modeId, 32)}`);
  if (modelId) fields.push(`model: ${sanitizeToken(modelId, 64)}`);
  if (exitCode !== null && exitCode !== undefined) fields.push(`exit code: ${String(exitCode)}`);
  if (signal !== null && signal !== undefined) fields.push(`signal: ${sanitizeToken(signal, 32)}`);
  if (cliReason) {
    const firstLine = String(cliReason).split(/\r?\n/, 1)[0];
    if (firstLine.trim().length > 0) fields.push(`cli: ${sanitizeToken(firstLine, MAX_REASON_CHARS)}`);
  }
  if (stderrBytes > 0) fields.push(`stderr bytes: ${String(stderrBytes)}`);
  if (oversizedFrames > 0) fields.push(`oversized frames: ${String(oversizedFrames)}`);
  return limitDiagnosticBytes(`Subagent failure (${fields.join('; ')})`);
}

/**
 * Bounded JSON-RPC 2.0 peer over the child's stdio pipes.
 * Not exported: the run owns one instance for its lifetime.
 */
class AcpPeer {
  constructor(stdin, stdout) {
    this.stdout = stdout;
    this.stdin = stdin;
    this.decoder = new StringDecoder('utf8');
    this.buffer = '';
    this.pending = new Map();
    this.failure = undefined;
    this.oversizedFrames = 0;
    this.onNotification = () => {};
    this.onRequest = async () => ({});
    this.onClose = () => {};
    this.closed = false;

    this.handleData = (chunk) => this.feed(chunk);
    this.handleEnd = () => this.fail(new Error('ACP input closed'));
    this.handleError = (error) => this.fail(toError(error));
    stdout.on('data', this.handleData);
    stdout.on('end', this.handleEnd);
    stdout.on('error', this.handleError);
  }

  start() {
    return this;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stdout.off?.('data', this.handleData);
    this.stdout.off?.('end', this.handleEnd);
    this.stdout.off?.('error', this.handleError);
    this.fail(new Error('ACP transport closed'));
  }

  fail(error) {
    if (this.failure !== undefined) return;
    this.failure = error;
    for (const [, entry] of this.pending) {
      entry.reject(error);
    }
    this.pending.clear();
    this.onClose(error);
  }

  feed(chunk) {
    if (this.closed) return;
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line.length > 0) this.dispatch(line);
      newline = this.buffer.indexOf('\n');
    }
    if (utf8Encoder.encode(this.buffer).byteLength > MAX_FRAME_BYTES) {
      this.buffer = '';
      this.oversizedFrames += 1;
    }
  }

  dispatch(line) {
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      return; // Malformed lines are ignored, matching the transport contract.
    }
    if (!frame || typeof frame !== 'object') return;
    const hasId = typeof frame.id === 'string' || typeof frame.id === 'number';
    const method = typeof frame.method === 'string' ? frame.method : undefined;
    if (hasId && method !== undefined) {
      Promise.resolve(this.onRequest(method, frame.params ?? {}))
        .then(
          (result) => this.write({ jsonrpc: '2.0', id: frame.id, result: result ?? {} }),
          (error) => this.write({
            jsonrpc: '2.0',
            id: frame.id,
            error: { code: -32603, message: sanitizeToken(toError(error).message, 300) },
          }),
        )
        .catch(() => {});
      return;
    }
    if (hasId) {
      const entry = this.pending.get(frame.id);
      if (!entry) return;
      this.pending.delete(frame.id);
      if (frame.error !== undefined && frame.error !== null) {
        entry.reject(
          Object.assign(new Error(sanitizeToken(frame.error.message ?? 'ACP request failed', 300)), {
            code: frame.error.code,
            data: frame.error.data,
          }),
        );
      } else {
        entry.resolve(frame.result ?? {});
      }
      return;
    }
    if (method !== undefined) {
      try {
        this.onNotification(method, frame.params ?? {});
      } catch {
        // Notification handling must never fail the run.
      }
    }
  }

  write(frame) {
    if (this.failure !== undefined) throw this.failure;
    if (!this.stdin || this.stdin.destroyed) throw new Error('ACP stdin is closed');
    this.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  request(method, params) {
    if (this.failure !== undefined) return Promise.reject(this.failure);
    const id = `req_${randomUUID().replaceAll('-', '')}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (error) {
        this.pending.delete(id);
        reject(toError(error));
      }
    });
  }

  notify(method, params) {
    try {
      this.write({ jsonrpc: '2.0', method, params });
    } catch {
      // Best-effort notification.
    }
  }
}

/** Choose an allow option when the run may auto-approve, else the first reject option. */
function choosePermissionOption(options, autoApprove) {
  if (!Array.isArray(options)) return undefined;
  const wanted = autoApprove
    ? ['allow_once', 'allow_always', 'allow']
    : ['reject_once', 'reject_always', 'reject'];
  for (const kind of wanted) {
    const hit = options.find((option) => option && typeof option.optionId === 'string' && (option.kind === kind || option.kind === `${kind}_option`));
    if (hit) return hit.optionId;
  }
  const first = options.find((option) => option && typeof option.optionId === 'string');
  return first?.optionId;
}

/**
 * Build the argv for the ACP server child (no prompt on argv: ACP carries it over the wire).
 * @param {{ command?: string, skipPermissions?: boolean, sandbox?: boolean, addDirs?: readonly string[] }} spec
 * @returns {string[]}
 */
export function buildAcpArgv(spec) {
  const command = typeof spec?.command === 'string' && spec.command.length > 0 ? spec.command : 'agy';
  const argv = [command, ACP_SUBCOMMAND, '--stdio'];
  if (spec?.skipPermissions) argv.push('--dangerously-skip-permissions');
  if (spec?.sandbox) argv.push('--sandbox');
  if (Array.isArray(spec?.addDirs)) {
    for (const dir of spec.addDirs) {
      if (typeof dir === 'string' && dir.length > 0) argv.push('--add-dir', dir);
    }
  }
  return argv;
}

/**
 * Start one ACP delegation and settle it with the shared subagent contract.
 * @param {{ cwd: string, prompt: Array<{ type: string, text?: string }>, signal: AbortSignal }} request
 * @param {object} spec
 */
export async function startAgyAcpRun(request, spec) {
  const promptText = textTask(request?.prompt);
  const signal = request?.signal;
  if (signal?.aborted) {
    throw new Error('subagent-agy: request was aborted before startup');
  }
  const cwd = typeof spec.assertUsableCwd === 'function'
    ? spec.assertUsableCwd('subagent-agy', 'child cwd', request?.cwd)
    : request?.cwd;
  if (typeof cwd !== 'string' || cwd.length === 0) {
    throw new Error('subagent-agy: child cwd must be a non-empty string');
  }

  const argv = buildAcpArgv(spec);
  const child = spec.spawn({
    argv,
    cwd,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    graceMs: spec.disposeGraceMs,
    env: spec.env ?? {},
    signal: request?.signal,
  });
  if (!child || !child.stdin || !child.stdout) {
    if (child) await disposeChild(child).catch(() => {});
    throw new Error('subagent-agy: subprocess handle did not provide piped stdin/stdout for ACP');
  }

  let stderrBytes = 0;
  let stderrTail = '';
  const onStderr = (chunk) => {
    const text = typeof chunk === 'string' ? chunk : utf8Decoder.decode(chunk);
    stderrBytes += utf8Encoder.encode(text).byteLength;
    stderrTail = `${stderrTail}${text}`.slice(-4096);
  };
  child.stderr?.on?.('data', onStderr);

  const peer = new AcpPeer(child.stdin, child.stdout).start();

  const textParts = [];
  let thinkingChunks = 0;
  const toolNames = new Set();
  let sessionId;
  let resolvedModelId = spec.model ?? null;
  let modeId = spec.mode ?? null;
  let terminalStopReason = null;
  let cliReason = null;
  let cancelRequested = false;

  peer.onNotification = (method, params) => {
    if (method !== 'session/update') return;
    const update = params?.update ?? {};
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const content = update.content;
        if (content && content.type === 'text' && typeof content.text === 'string') {
          textParts.push(content.text);
        } else if (typeof content?.text === 'string') {
          textParts.push(content.text);
        }
        break;
      }
      case 'agent_thought_chunk':
        thinkingChunks += 1;
        break;
      case 'tool_call':
      case 'tool_call_update': {
        const name = update.title ?? update.toolName ?? update.name;
        if (typeof name === 'string' && name.length > 0) toolNames.add(sanitizeToken(name, 48));
        break;
      }
      case 'config_option_update':
        if (typeof update.currentValue === 'string') resolvedModelId = update.currentValue;
        break;
      case 'current_mode_update':
        if (typeof update.currentModeId === 'string') modeId = update.currentModeId;
        break;
      default:
        break;
    }
  };

  peer.onRequest = async (method, params) => {
    if (method === 'session/request_permission') {
      // A run may only auto-approve when permissions are skipped or the mode is not `plan`.
      const autoApprove = Boolean(spec.skipPermissions) || spec.mode === 'accept-edits' || spec.mode === 'auto';
      const optionId = choosePermissionOption(params?.options, autoApprove);
      if (optionId === undefined) {
        throw Object.assign(new Error('ACP permission request offered no selectable option'), { code: -32602 });
      }
      return { outcome: { outcome: 'selected', optionId } };
    }
    // fs/*, terminal/*, and any other client capability this provider does not offer.
    throw Object.assign(new Error(`unsupported client method: ${sanitizeToken(method, 64)}`), { code: -32601 });
  };

  let terminated = false;
  const terminateBestEffort = () => {
    if (terminated) return;
    terminated = true;
    try {
      child.terminate?.();
    } catch {
      // Best-effort termination.
    }
  };

  let cancelled = false;
  const requestCancel = () => {
    if (cancelled) return;
    cancelled = true;
    // ACP cancellation is a notification; the prompt response then carries `cancelled`.
    peer.notify('session/cancel', sessionId === undefined ? {} : { sessionId });
    terminateBestEffort();
  };
  const onAbort = () => requestCancel();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) requestCancel();

  let processOutcome;
  const processSettled = Promise.resolve(child.done).then(
    (outcome) => {
      processOutcome = outcome;
      return outcome;
    },
    () => undefined,
  );

  let diagnostic;
  const collectOutput = () => {
    const text = textParts.join('');
    return text.length > 0 ? [{ type: 'text', text }] : [];
  };

  const failWith = (fields) => {
    diagnostic = buildDiagnostic({
      modeId,
      modelId: resolvedModelId,
      stopReason: terminalStopReason,
      stderrBytes,
      exitCode: processOutcome?.exitCode ?? null,
      ...fields,
    });
    throw new AgyAcpFailure(diagnostic);
  };

  const result = spec.settleRunResult({
    attempt: async () => {
      try {
        const initialized = await peer.request('initialize', {
          protocolVersion: ACP_PROTOCOL_VERSION,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        });
        if (cancelled) return { output: collectOutput(), stopReason: 'aborted' };
        if (initialized?.protocolVersion !== ACP_PROTOCOL_VERSION) {
          failWith({
            stage: 'initialize',
            reason: 'unexpected protocol version',
            cliReason: String(initialized?.protocolVersion),
          });
        }

        const session = await peer.request('session/new', {
          cwd,
          mcpServers: [],
          ...(Array.isArray(spec.addDirs) && spec.addDirs.length > 0
            ? { additionalDirectories: spec.addDirs.filter((dir) => typeof dir === 'string' && dir.length > 0) }
            : {}),
        });
        if (typeof session?.sessionId !== 'string' || session.sessionId.length === 0) {
          failWith({ stage: 'session/new', reason: 'missing session id' });
        }
        sessionId = session.sessionId;

        const available = Array.isArray(session.models?.availableModels)
          ? session.models.availableModels.map((entry) => entry?.modelId).filter((id) => typeof id === 'string')
          : [];
        if (typeof session.models?.currentModelId === 'string') resolvedModelId = session.models.currentModelId;
        if (typeof session.modes?.currentModeId === 'string') modeId = session.modes.currentModeId;

        if (typeof spec.model === 'string' && spec.model.length > 0) {
          if (available.length > 0 && !available.includes(spec.model)) {
            // Fail fast with the offered ids instead of silently running a different model.
            failWith({
              stage: 'session/set_model',
              reason: 'configured model is not offered',
              modelId: spec.model,
              cliReason: `available: ${available.slice(0, 6).join(', ')}`,
            });
          }
          await peer.request('session/set_model', { sessionId, modelId: spec.model });
          resolvedModelId = spec.model;
        }

        if (typeof spec.mode === 'string' && spec.mode.length > 0) {
          await peer.request('session/set_mode', { sessionId, modeId: spec.mode });
          modeId = spec.mode;
        }

        const promptResponse = await peer.request('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: promptText }],
        });
        if (typeof promptResponse?.stopReason === 'string') terminalStopReason = promptResponse.stopReason;

        const answerText = textParts.join('');
        if (cancelled || terminalStopReason === 'cancelled') {
          return { output: collectOutput(), stopReason: 'aborted' };
        }
        if (looksLikeQuotaNotice(answerText)) {
          // The CLI masks account limits as an ordinary message plus `end_turn`; never report that as success.
          failWith({
            stage: 'session/prompt',
            reason: 'account limit reported as a message',
            cliReason: answerText,
          });
        }
        if (terminalStopReason === 'refusal') {
          failWith({ stage: 'session/prompt', reason: 'agent refused the task' });
        }
        if (answerText.trim().length === 0) {
          failWith({
            stage: 'session/prompt',
            reason: toolNames.size > 0 ? 'empty answer after tool calls' : 'empty answer',
            cliReason: toolNames.size > 0 ? `tools: ${[...toolNames].slice(0, 4).join(', ')}` : null,
          });
        }
        if (thinkingChunks > 0) {
          try {
            spec.logger?.debug?.(`subagent-agy: ACP run produced ${String(thinkingChunks)} thinking chunks`);
          } catch {
            // Logging must never fail a completed run.
          }
        }
        if (typeof spec.onUsage === 'function' && promptResponse?.usage && typeof promptResponse.usage === 'object') {
          try {
            spec.onUsage(promptResponse.usage);
          } catch {
            // Usage logging must never fail a completed run.
          }
        }
        return { output: collectOutput(), stopReason: 'completed' };
      } catch (error) {
        if (error instanceof AgyAcpFailure) throw error;
        if (cancelled) return { output: collectOutput(), stopReason: 'aborted' };
        failWith({
          stage: sessionId === undefined ? 'handshake' : 'session',
          reason: 'protocol failure',
          cliReason: toError(error).message,
          oversizedFrames: peer.oversizedFrames,
        });
      } finally {
        await Promise.race([processSettled, Promise.resolve()]);
      }
    },
    collectOutput,
    collectDiagnostic: () => diagnostic,
    cancelled: () => cancelled,
    onError: spec.onError,
    signal,
    onAbort,
  });

  let teardownPromise;
  const teardown = () => {
    if (teardownPromise !== undefined) return teardownPromise;
    teardownPromise = (async () => {
      signal?.removeEventListener('abort', onAbort);
      peer.close();
      child.stderr?.off?.('data', onStderr);
      await disposeChild(child, terminateBestEffort).catch(() => {});
    })();
    return teardownPromise;
  };

  return spec.subprocessRunHandle({
    id: spec.brandRunId(),
    result,
    signal,
    onAbort,
    requestCancel,
    teardown,
  });
}

async function disposeChild(child, terminate) {
  if (typeof terminate === 'function') {
    terminate();
  } else {
    try {
      child.terminate?.();
    } catch {
      // Best-effort termination.
    }
  }
  try {
    await child.waitForExit?.();
  } finally {
    await Promise.resolve(child.done).catch(() => {});
  }
}
