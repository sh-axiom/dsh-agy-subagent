/**
 * One-shot Google Antigravity CLI (`agy`) child lifecycle: prompt validation,
 * argv assembly, stream-json collection, bounded diagnostics, never-rejecting
 * post-publication settlement, and idempotent managed-range teardown.
 *
 * @module dsh-agy-subagent/run
 */

import { StringDecoder } from 'node:string_decoder';
import type { ContentBlock } from '@deepseek-ai/dsh-llm';
import type {
  ResolvedSubagentStartRequest,
  RunResultSettlement,
  SubagentResult,
  SubagentRun,
  SubagentStopReason,
  SubprocessRunHandleParts,
} from '@deepseek-ai/dsh-subagent';
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess';
import { createAgyStreamCollector } from './events.ts';

/** Supported `agy --mode` values. */
export type AgyMode = 'default' | 'auto' | 'accept-edits' | 'plan';

/** Supported ACP `thought_level` / print `--effort` values. */
export type AgyThoughtLevel = 'low' | 'medium' | 'high' | 'xhigh';

/** Wire protocol used to drive the CLI. */
export type AgyTransport = 'acp' | 'print';

/** Minimal host logger surface used by the provider. */
export interface AgyLogger {
  info?(message: string): void;
  warn?(message: string): void;
  debug?(message: string): void;
}

/** The deployment-resolved specification shared by both transports. */
export interface AgyRunSpec {
  model?: string;
  mode?: AgyMode;
  agent?: string;
  thoughtLevel?: AgyThoughtLevel;
  mcpServers?: readonly Record<string, unknown>[];
  cleanupConversation?: boolean;
  transport?: AgyTransport;
  skipPermissions?: boolean;
  sandbox?: boolean;
  addDirs?: readonly string[];
  env?: Readonly<Record<string, string>>;
  command?: string;
  printTimeoutMs?: number;
  disposeGraceMs?: number;
  spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle;
  settleRunResult: (parts: RunResultSettlement) => Promise<SubagentResult>;
  subprocessRunHandle: (parts: SubprocessRunHandleParts) => SubagentRun;
  assertUsableCwd: (prefix: string, label: string, cwd: string) => string;
  brandRunId: () => SubagentRun['id'];
  onUsage?: (usage: unknown) => void;
  onError?: (error: Error, stopReason: SubagentStopReason) => void;
  logger?: AgyLogger;
}

/** Default CLI executable name resolved on PATH. */
export const DEFAULT_COMMAND = 'agy';

/** Supported `agy --mode` values (ACP also offers `default`; print mode omits `--mode` for it). */
export const AGY_MODES: readonly AgyMode[] = Object.freeze(['default', 'auto', 'accept-edits', 'plan']);

/** Default `agy --mode` for unattended edits. */
export const DEFAULT_AGY_MODE: AgyMode = 'accept-edits';

/** Supported ACP `thought_level` / print `--effort` values. */
export const AGY_THOUGHT_LEVELS: readonly AgyThoughtLevel[] = Object.freeze(['low', 'medium', 'high', 'xhigh']);

/** Default POSIX grace between subprocess termination tiers. */
export const DEFAULT_DISPOSE_GRACE_MS = 3000;

/** Maximum in-memory stderr tail kept per child run. */
export const MAX_STDERR_TAIL_BYTES = 8192;

/** Maximum UTF-8 byte length for a provider-authored diagnostic. */
export const MAX_DIAGNOSTIC_BYTES = 4096;

/** Maximum bytes buffered for one stdout line before it is discarded. */
export const MAX_LINE_BYTES = 1088 * 1024;

/** Maximum prompt bytes accepted before spawn (argv/ARG_MAX guard). */
export const MAX_PROMPT_BYTES = 122880; // 120 KiB, below the measured 131072-byte E2BIG boundary

const DIAGNOSTIC_TRUNCATION_SUFFIX = '\n[diagnostic truncated]';
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function limitDiagnosticBytes(diagnostic: string, maxBytes = MAX_DIAGNOSTIC_BYTES): string {
  const bytes = utf8Encoder.encode(diagnostic);
  if (bytes.byteLength <= maxBytes) return diagnostic;
  const suffixBytes = utf8Encoder.encode(DIAGNOSTIC_TRUNCATION_SUFFIX).byteLength;
  let prefixBytes = Math.max(0, maxBytes - suffixBytes);
  while (prefixBytes > 0 && (bytes[prefixBytes] & 0b1100_0000) === 0b1000_0000) {
    prefixBytes -= 1;
  }
  return utf8Decoder.decode(bytes.subarray(0, prefixBytes)) + DIAGNOSTIC_TRUNCATION_SUFFIX;
}

function sanitizeToken(value: unknown, maxChars = 128): string {
  return String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxChars);
}

function deniedActionNames(deniedActions: unknown): string[] {
  if (!Array.isArray(deniedActions)) return [];
  const names: string[] = [];
  for (const entry of deniedActions) {
    if (typeof entry === 'string' && entry.length > 0) {
      names.push(sanitizeToken(entry));
    } else if (entry && typeof entry === 'object') {
      const candidate = entry.action ?? entry.name ?? entry.tool_name ?? entry.display_name;
      if (typeof candidate === 'string' && candidate.length > 0) {
        names.push(sanitizeToken(candidate));
      }
    }
  }
  return names;
}

interface PrintDiagnosticFacts {
  stage: string;
  category?: string;
  status?: string | null;
  deniedActions?: unknown[];
  outcome?: SubprocessOutcome | undefined;
  malformedLines?: number;
  oversizedLines?: number;
  stderrBytes?: number;
  reason?: string | null;
  finishedReason?: string | null;
}

function buildSafeDiagnostic({
  stage,
  category = 'unknown',
  status = null,
  deniedActions = [],
  outcome,
  malformedLines = 0,
  oversizedLines = 0,
  stderrBytes = 0,
  reason = null,
  finishedReason = null,
}: PrintDiagnosticFacts): string {
  // Fixed facts only: product-authored text (CLI error lines, answers) never enters the parent
  // Session; it is logged on the host through the provider's logger instead.
  const fields = [
    'product: agy',
    'transport: print',
    `stage: ${sanitizeToken(stage, 32)}`,
    `category: ${sanitizeToken(category, 32)}`,
  ];
  if (reason) fields.push(`reason: ${sanitizeToken(reason, 64)}`);
  if (status) fields.push(`status: ${sanitizeToken(status, 64)}`);
  if (outcome?.exitCode !== null && outcome?.exitCode !== undefined) {
    fields.push(`exit code: ${String(outcome.exitCode)}`);
  }
  if (outcome?.signal !== null && outcome?.signal !== undefined) {
    fields.push(`signal: ${sanitizeToken(outcome.signal, 32)}`);
  }
  if (finishedReason) fields.push(`finished: ${sanitizeToken(finishedReason, 48)}`);
  if (malformedLines > 0) fields.push(`malformed lines: ${String(malformedLines)}`);
  if (oversizedLines > 0) fields.push(`oversized lines: ${String(oversizedLines)}`);
  if (stderrBytes > 0) fields.push(`stderr bytes: ${String(stderrBytes)}`);
  const denied = deniedActionNames(deniedActions);
  if (denied.length > 0) fields.push(`denied_actions: ${denied.join(', ')}`);
  return limitDiagnosticBytes(`Subagent failure (${fields.join('; ')})`);
}

const PRINT_QUOTA_MARKERS = ['quota reached', 'resource_exhausted', 'please upgrade your subscription'];

function classifyPrintFailure(parsed: Record<string, unknown>): string {
  const text = String(parsed.errorText ?? '').toLowerCase();
  if (parsed.finishedReason === 'print_timeout') return 'limit';
  if (PRINT_QUOTA_MARKERS.some((marker) => text.includes(marker))) return 'limit';
  if (Array.isArray(parsed.deniedActions) && parsed.deniedActions.length > 0) return 'access-policy';
  if (/auth|login|credential|unauthori[sz]ed|permission|denied/.test(text)) return 'access-policy';
  if (parsed.status === 'ERROR' || parsed.status === 'FAILED') return 'product-error';
  return 'unknown';
}

/** Log product-authored failure text on the host only (never in a parent-visible diagnostic). */
function logProductDetail(spec: { logger?: AgyLogger }, label: string, text: unknown): void {
  try {
    const firstLine = String(text ?? '').split(/\r?\n/, 1)[0];
    if (firstLine.trim().length === 0) return;
    spec.logger?.warn?.(`subagent-agy: ${label}: ${sanitizeToken(firstLine, 300)}`);
  } catch {
    // Logging must never fail a run.
  }
}

class AgyRunFailure extends Error {
  constructor(diagnostic: string, cause?: unknown) {
    super(
      `subagent-agy: ${diagnostic}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'AgyRunFailure';
  }
}

/**
 * Validate one-shot text prompt blocks and concatenate them with blank lines.
 * @param {readonly Array<{ type: string, text?: string }>} prompt
 * @returns {string}
 */
export function textTask(prompt: readonly { type?: string; text?: string }[]): string {
  if (!Array.isArray(prompt) || prompt.length === 0) {
    throw new Error('subagent-agy: the one-shot task must contain only text blocks');
  }
  const texts: string[] = [];
  for (const block of prompt) {
    if (!block || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') {
      throw new Error('subagent-agy: the one-shot task must contain only text blocks');
    }
    texts.push(block.text);
  }
  if (texts.every((text) => text.trim().length === 0)) {
    throw new Error('subagent-agy: the one-shot task must not be empty');
  }
  const promptText = texts.join('\n\n');
  if (promptText.includes('\u0000')) {
    throw new Error('subagent-agy: the one-shot task must not contain NUL bytes');
  }
  if (utf8Encoder.encode(promptText).byteLength > MAX_PROMPT_BYTES) {
    throw new Error(`subagent-agy: the one-shot task must not exceed ${String(MAX_PROMPT_BYTES)} bytes`);
  }
  return promptText;
}

/**
 * Build exact CLI argv for `agy -p ... --output-format stream-json ...`.
 * @param {string} promptText
 * @param {{
 *   command?: string,
 *   model?: string,
 *   mode?: string,
 *   agent?: string,
 *   thoughtLevel?: string,
 *   skipPermissions?: boolean,
 *   sandbox?: boolean,
 *   addDirs?: readonly string[],
 *   printTimeoutMs?: number,
 * }} spec
 * @returns {string[]}
 */
export function buildAgyArgv(promptText: string, spec: Pick<AgyRunSpec, 'command' | 'model' | 'mode' | 'agent' | 'thoughtLevel' | 'skipPermissions' | 'sandbox' | 'addDirs' | 'printTimeoutMs'>): string[] {
  const command = typeof spec.command === 'string' && spec.command.length > 0
    ? spec.command
    : DEFAULT_COMMAND;
  const model = typeof spec.model === 'string' && spec.model.length > 0
    ? spec.model
    : undefined;
  const mode = typeof spec.mode === 'string' && spec.mode.length > 0
    ? spec.mode
    : DEFAULT_AGY_MODE;

  const argv = [
    command,
    '-p',
    promptText,
    '--output-format',
    'stream-json',
  ];
  // Omitted model leaves agy's native model selection in force, like the official providers.
  if (model !== undefined) argv.push('--model', model);
  // `default` is the CLI's own default; the flag only knows accept-edits/auto/plan.
  if (mode !== 'default') argv.push('--mode', mode);
  if (typeof spec.agent === 'string' && spec.agent.length > 0) argv.push('--agent', spec.agent);
  if (typeof spec.thoughtLevel === 'string' && spec.thoughtLevel.length > 0) {
    argv.push('--effort', spec.thoughtLevel);
  }

  if (spec.skipPermissions) {
    argv.push('--dangerously-skip-permissions');
  }
  if (spec.sandbox) {
    argv.push('--sandbox');
  }
  if (Array.isArray(spec.addDirs)) {
    for (const dir of spec.addDirs) {
      if (typeof dir === 'string' && dir.length > 0) {
        argv.push('--add-dir', dir);
      }
    }
  }
  if (
    typeof spec.printTimeoutMs === 'number'
    && Number.isFinite(spec.printTimeoutMs)
    && spec.printTimeoutMs > 0
  ) {
    // The CLI accepts a Go duration string; the config field is milliseconds, so keep the unit.
    argv.push('--print-timeout', `${spec.printTimeoutMs}ms`);
  }

  return argv;
}

/**
 * End child stdin best-effort, terminate the managed range, wait for exit, and await `done`.
 * @param {object} child
 * @param {() => void} [endStdin]
 * @param {() => void} [terminate]
 */
export async function disposeAgyChild(child: SubprocessHandle, endStdin?: () => void, terminate?: () => void): Promise<void> {
  if (typeof endStdin === 'function') {
    endStdin();
  } else {
    try {
      child.stdin?.end();
    } catch {
      // Best-effort close; managed-range termination below remains authoritative.
    }
  }
  if (typeof terminate === 'function') {
    terminate();
  } else {
    try {
      child.terminate();
    } catch {
      // Idempotent/best-effort termination.
    }
  }
  try {
    await child.waitForExit();
  } finally {
    await Promise.resolve(child.done).catch(() => {});
  }
}

/**
 * Start a one-shot `agy` subagent run and publish its handle.
 * @param {{ cwd: string, prompt: Array<{ type: string, text?: string }>, signal: AbortSignal }} request
 * @param {object} spec
 */
export async function startAgyRun(request: ResolvedSubagentStartRequest, spec: AgyRunSpec): Promise<SubagentRun> {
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

  const argv = buildAgyArgv(promptText, spec);
  const child = spec.spawn({
    argv,
    cwd,
    // The prompt travels on argv; stdin is never written, so give the child EOF immediately.
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    graceMs: spec.disposeGraceMs ?? DEFAULT_DISPOSE_GRACE_MS,
    env: spec.env as NodeJS.ProcessEnv | undefined,
    signal: request?.signal,
  });

  if (!child || !child.stdout) {
    if (child) {
      await disposeAgyChild(child).catch(() => {});
    }
    throw new Error('subagent-agy: subprocess handle did not provide piped stdout');
  }

  // `agy -p` blocks waiting for stdin EOF when fd 0 is an open pipe; close it once immediately.
  let stdinEnded = false;
  const endStdinBestEffort = () => {
    if (stdinEnded) return;
    stdinEnded = true;
    try {
      child.stdin?.end();
    } catch {
      // Best-effort close.
    }
  };
  endStdinBestEffort();

  const collector = createAgyStreamCollector();
  const stdoutDecoder = new StringDecoder('utf8');
  let stdoutRemainder = '';
  let stdoutEnded = false;
  let stdoutError: Error | undefined;

  let resolveStdoutClosed!: () => void;
  const stdoutClosed = new Promise<void>((resolve) => {
    resolveStdoutClosed = resolve;
  });

  let resolveStdoutErrored!: () => void;
  const stdoutErrored = new Promise<void>((resolve) => {
    resolveStdoutErrored = resolve;
  });

  const finishStdout = () => {
    if (stdoutEnded) return;
    stdoutEnded = true;
    stdoutRemainder += stdoutDecoder.end();
    if (stdoutRemainder.length > 0) {
      collector.push(stdoutRemainder);
      stdoutRemainder = '';
      if (collector.hasTerminal()) noteTerminal();
    }
    resolveStdoutClosed();
  };

  let oversizedLines = 0;
  const onStdoutData = (chunk: Buffer | string): void => {
    if (stdoutEnded) return;
    const text = typeof chunk === 'string' ? chunk : stdoutDecoder.write(chunk);
    stdoutRemainder += text;
    let newlineIndex = stdoutRemainder.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stdoutRemainder.slice(0, newlineIndex);
      stdoutRemainder = stdoutRemainder.slice(newlineIndex + 1);
      if (utf8Encoder.encode(line).byteLength > MAX_LINE_BYTES) {
        oversizedLines += 1;
      } else {
        collector.push(line);
        if (collector.hasTerminal()) noteTerminal();
      }
      newlineIndex = stdoutRemainder.indexOf('\n');
    }
    // A child that never emits a newline must not grow host memory without bound.
    if (utf8Encoder.encode(stdoutRemainder).byteLength > MAX_LINE_BYTES) {
      stdoutRemainder = '';
      oversizedLines += 1;
    }
  };

  const onStdoutEnd = () => {
    finishStdout();
  };

  const onStdoutClose = () => {
    finishStdout();
  };

  const onStdoutError = (error: unknown): void => {
    stdoutError = toError(error);
    finishStdout();
    resolveStdoutErrored();
  };

  child.stdout.on('data', onStdoutData);
  child.stdout.on('end', onStdoutEnd);
  child.stdout.on('close', onStdoutClose);
  child.stdout.on('error', onStdoutError);

  let stderrTail = Buffer.alloc(0);
  let stderrBytes = 0;

  const onStderrData = (chunk: Buffer | string): void => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    stderrBytes += bytes.byteLength;
    if (bytes.byteLength >= MAX_STDERR_TAIL_BYTES) {
      stderrTail = Buffer.from(bytes.subarray(bytes.byteLength - MAX_STDERR_TAIL_BYTES));
    } else if (bytes.byteLength > 0) {
      const combined = Buffer.concat([stderrTail, bytes]);
      stderrTail = combined.byteLength > MAX_STDERR_TAIL_BYTES
        ? Buffer.from(combined.subarray(combined.byteLength - MAX_STDERR_TAIL_BYTES))
        : combined;
    }
  };

  const onStderrError = () => {
    // Stderr is an auxiliary diagnostic tail only; never crash on stream error.
  };

  child.stderr?.on('data', onStderrData);
  child.stderr?.on('error', onStderrError);

  const detachStreamListeners = () => {
    const offStdout = child.stdout?.off?.bind(child.stdout)
      ?? child.stdout?.removeListener?.bind(child.stdout);
    if (offStdout) {
      offStdout('data', onStdoutData);
      offStdout('end', onStdoutEnd);
      offStdout('close', onStdoutClose);
      offStdout('error', onStdoutError);
    }
    const offStderr = child.stderr?.off?.bind(child.stderr)
      ?? child.stderr?.removeListener?.bind(child.stderr);
    if (offStderr) {
      offStderr('data', onStderrData);
      offStderr('error', onStderrError);
    }
    // Release retained tail reference after teardown settles.
    stderrTail = Buffer.alloc(0);
  };

  let processOutcome: SubprocessOutcome | undefined;
  let processError: Error | undefined;
  const processSettled = Promise.resolve(child.done).then(
    (outcome) => {
      processOutcome = outcome;
      return outcome;
    },
    (error) => {
      processError = toError(error);
      return undefined;
    },
  );

  let terminated = false;
  const terminateBestEffort = () => {
    if (terminated) return;
    terminated = true;
    try {
      child.terminate();
    } catch {
      // Idempotent/best-effort termination.
    }
  };

  let cancelled = false;
  let resolveCancel!: () => void;
  const cancelPromise = new Promise<void>((resolve) => {
    resolveCancel = resolve;
  });

  const requestCancel = () => {
    if (cancelled) return;
    cancelled = true;
    resolveCancel();
    terminateBestEffort();
  };

  const onAbort = () => {
    requestCancel();
  };

  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) {
    requestCancel();
  }

  const collectOutput = (): ContentBlock[] => {
    const { text } = collector.result();
    return text ? [{ type: 'text', text }] : [];
  };

  // The CLI can stay alive for up to ~30 seconds after printing its terminal result;
  // settle on that line (or process exit / stream error) instead of on process exit.
  let resolveResultSeen!: () => void;
  const resultSeen = new Promise<void>((resolve) => {
    resolveResultSeen = resolve;
  });
  let resultSeenResolved = false;
  const noteTerminal = () => {
    if (resultSeenResolved) return;
    resultSeenResolved = true;
    resolveResultSeen();
  };

  let diagnostic: string | undefined;

  const result = spec.settleRunResult({
    attempt: async () => {
      await Promise.race([
        cancelPromise,
        stdoutErrored,
        resultSeen,
        processSettled,
      ]);
      if (!stdoutEnded && collector.hasTerminal()) {
        // The terminal event was already parsed; parse any trailing partial line and settle now.
        finishStdout();
      } else if (!stdoutEnded) {
        // A descendant may hold the pipe open; drain for a bounded slice of the teardown grace.
        let timer;
        try {
          await Promise.race([
            stdoutClosed,
            new Promise((resolve) => {
              timer = setTimeout(resolve, Math.min(spec.disposeGraceMs ?? 3000, 2000));
            }),
          ]);
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
        finishStdout();
      }

      if (cancelled) {
        return {
          output: collectOutput(),
          stopReason: 'aborted',
        };
      }

      const parsed = collector.result();

      if (parsed.kind === 'success' && stdoutError === undefined) {
        if (parsed.usage !== null && spec.onUsage) {
          try {
            spec.onUsage(parsed.usage);
          } catch {
            // Usage logging must never fail a completed run.
          }
        }
        const denied = deniedActionNames(parsed.deniedActions);
        const answerText = typeof parsed.text === 'string' ? parsed.text : '';
        // Reference parity: a terminal SUCCESS that produced no assistant text is not a
        // usable delegation result. The common observed cause is denied headless actions
        // (agy returns status SUCCESS with an empty response plus denied_actions).
        if (answerText.trim().length === 0) {
          logProductDetail(spec, 'CLI result detail', parsed.errorText);
          diagnostic = buildSafeDiagnostic({
            stage: 'result',
            category: denied.length > 0 ? 'access-policy' : 'invalid-result',
            status: parsed.status ?? 'SUCCESS',
            deniedActions: parsed.deniedActions,
            outcome: processOutcome,
            malformedLines: parsed.malformedLines,
            oversizedLines,
            finishedReason: parsed.finishedReason,
            stderrBytes,
            reason: denied.length > 0 ? 'denied actions left an empty answer' : 'empty answer',
          });
          throw new AgyRunFailure(diagnostic);
        }
        if (denied.length > 0) {
          try {
            spec.logger?.warn?.(
              `subagent-agy: completed with denied_actions (${denied.join(', ')})`,
            );
          } catch {
            // Logger failure must never fail a completed run.
          }
        }
        return {
          output: collectOutput(),
          stopReason: 'completed',
        };
      }

      if (parsed.kind === 'failure') {
        if (parsed.usage !== null && spec.onUsage) {
          try {
            spec.onUsage(parsed.usage);
          } catch {
            // Usage logging must never replace run settlement.
          }
        }
        logProductDetail(spec, 'CLI failure detail', parsed.errorText);
        diagnostic = buildSafeDiagnostic({
          stage: 'result',
          category: classifyPrintFailure(parsed),
          status: parsed.status ?? 'FAILED',
          deniedActions: parsed.deniedActions,
          outcome: processOutcome,
          malformedLines: parsed.malformedLines,
          oversizedLines,
          finishedReason: parsed.finishedReason,
          stderrBytes,
        });
        throw new AgyRunFailure(diagnostic);
      }

      diagnostic = buildSafeDiagnostic({
        stage: stdoutError !== undefined ? 'stream' : 'process',
        category: stdoutError !== undefined ? 'transport' : 'process',
        reason: stdoutError !== undefined
          ? 'stdout stream error'
          : processError !== undefined
            ? 'process failure'
            : 'missing result event',
        outcome: processOutcome,
        malformedLines: parsed.malformedLines,
        oversizedLines,
        finishedReason: parsed.finishedReason,
        stderrBytes,
      });
      throw new AgyRunFailure(diagnostic, stdoutError ?? processError);
    },
    collectOutput,
    collectDiagnostic: () => diagnostic,
    cancelled: () => cancelled,
    onError: spec.onError,
    signal,
    onAbort,
  });

  let teardownPromise: Promise<void> | undefined;
  const teardown = () => {
    if (teardownPromise !== undefined) return teardownPromise;
    teardownPromise = disposeAgyChild(child, endStdinBestEffort, terminateBestEffort).finally(() => {
      detachStreamListeners();
    });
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
