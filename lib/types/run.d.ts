/**
 * One-shot Google Antigravity CLI (`agy`) child lifecycle: prompt validation,
 * argv assembly, stream-json collection, bounded diagnostics, never-rejecting
 * post-publication settlement, and idempotent managed-range teardown.
 *
 * @module dsh-agy-subagent/run
 */
import type { ResolvedSubagentStartRequest, RunResultSettlement, SubagentResult, SubagentRun, SubagentStopReason, SubprocessRunHandleParts } from '@deepseek-ai/dsh-subagent';
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess';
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
export declare const DEFAULT_COMMAND = "agy";
/** Supported `agy --mode` values (ACP also offers `default`; print mode omits `--mode` for it). */
export declare const AGY_MODES: readonly AgyMode[];
/** Default `agy --mode` for unattended edits. */
export declare const DEFAULT_AGY_MODE: AgyMode;
/** Supported ACP `thought_level` / print `--effort` values. */
export declare const AGY_THOUGHT_LEVELS: readonly AgyThoughtLevel[];
/** Default POSIX grace between subprocess termination tiers. */
export declare const DEFAULT_DISPOSE_GRACE_MS = 3000;
/** Maximum in-memory stderr tail kept per child run. */
export declare const MAX_STDERR_TAIL_BYTES = 8192;
/** Maximum UTF-8 byte length for a provider-authored diagnostic. */
export declare const MAX_DIAGNOSTIC_BYTES = 4096;
/** Maximum bytes buffered for one stdout line before it is discarded. */
export declare const MAX_LINE_BYTES: number;
/** Maximum prompt bytes accepted before spawn (argv/ARG_MAX guard). */
export declare const MAX_PROMPT_BYTES = 122880;
/**
 * Validate one-shot text prompt blocks and concatenate them with blank lines.
 * @param {readonly Array<{ type: string, text?: string }>} prompt
 * @returns {string}
 */
export declare function textTask(prompt: readonly {
    type?: string;
    text?: string;
}[]): string;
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
export declare function buildAgyArgv(promptText: string, spec: Pick<AgyRunSpec, 'command' | 'model' | 'mode' | 'agent' | 'thoughtLevel' | 'skipPermissions' | 'sandbox' | 'addDirs' | 'printTimeoutMs'>): string[];
/**
 * End child stdin best-effort, terminate the managed range, wait for exit, and await `done`.
 * @param {object} child
 * @param {() => void} [endStdin]
 * @param {() => void} [terminate]
 */
export declare function disposeAgyChild(child: SubprocessHandle, endStdin?: () => void, terminate?: () => void): Promise<void>;
/**
 * Start a one-shot `agy` subagent run and publish its handle.
 * @param {{ cwd: string, prompt: Array<{ type: string, text?: string }>, signal: AbortSignal }} request
 * @param {object} spec
 */
export declare function startAgyRun(request: ResolvedSubagentStartRequest, spec: AgyRunSpec): Promise<SubagentRun>;
//# sourceMappingURL=run.d.ts.map