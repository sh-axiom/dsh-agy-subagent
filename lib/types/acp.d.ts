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
import { Transform, type TransformCallback } from 'node:stream';
import type { ResolvedSubagentStartRequest, SubagentRun } from '@deepseek-ai/dsh-subagent';
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess';
import { type AgyRunSpec } from './run.ts';
/** Transport id for the ACP (Agent Client Protocol) client. */
export declare const ACP_TRANSPORT: "acp";
/** Transport id for the legacy one-shot print mode. */
export declare const PRINT_TRANSPORT: "print";
/** ACP protocol version this client speaks. */
export declare const ACP_PROTOCOL_VERSION = 1;
/** Default ACP executable name resolved on PATH. */
export declare const ACP_SUBCOMMAND = "acp";
/** Maximum content bytes in one JSON-RPC frame; a larger frame fails the run. */
export declare const MAX_FRAME_BYTES: number;
/** A run failure carrying a bounded, parent-safe diagnostic. */
export declare class AgyAcpFailure extends Error {
    constructor(diagnostic: string, cause?: unknown);
}
/** Whether an assembled answer is actually an account-limit notice. */
export declare function looksLikeQuotaNotice(text: unknown): boolean;
/**
 * Binary-safe line splitter that enforces the per-frame content bound before the shared
 * {@link JsonRpcLineTransport} sees a frame. Line terminators (LF or CRLF) are not counted.
 * An oversized frame fails the stream so the transport rejects pending requests instead of
 * leaving them hanging; malformed JSON and protocol semantics stay the transport's job.
 */
export declare class BoundedLineInput extends Transform {
    readonly maxBytes: number;
    parts: Buffer[];
    bytes: number;
    oversizedFrames: number;
    failed: boolean;
    constructor(maxBytes?: number);
    contentBytesForCompleteLine(): number;
    failFrame(callback: TransformCallback): void;
    _transform(chunk: Buffer | string, _encoding: BufferEncoding, callback: TransformCallback): void;
    _flush(callback: TransformCallback): void;
}
/**
 * Build the argv for the ACP server child (no prompt on argv: ACP carries it over the wire).
 * @param {{ command?: string, agent?: string, skipPermissions?: boolean, sandbox?: boolean, addDirs?: readonly string[] }} spec
 * @returns {string[]}
 */
export declare function buildAcpArgv(spec: Pick<AgyRunSpec, 'command' | 'agent' | 'skipPermissions' | 'sandbox' | 'addDirs'>): string[];
/**
 * Start one ACP delegation and settle it with the shared subagent contract.
 * @param {{ cwd: string, prompt: Array<{ type: string, text?: string }>, signal: AbortSignal }} request
 * @param {object} spec
 */
/**
 * Run the opt-in conversation cleanup as a child of the same agy executable. A failure or
 * timeout is reported through `onDetail` and never throws: cleanup must not fail an already
 * settled run, and a bounded wait keeps `dispose()` from hanging on a stuck cleanup child.
 * @param {{
 *   spawn: Function,
 *   command: string,
 *   sessionId: string,
 *   cwd: string,
 *   env?: Readonly<Record<string, string>>,
 *   timeoutMs?: number,
 *   onDetail?: (message: string) => void,
 * }} options
 */
export declare function cleanupAgyConversation(options: {
    spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle;
    command: string;
    sessionId: string;
    cwd: string;
    env?: Readonly<Record<string, string>>;
    timeoutMs?: number;
    onDetail?: (message: string) => void;
}): Promise<void>;
/**
 * Start one ACP delegation: complete the initialize/session handshake and publish the run only
 * after the ACP session is ready (the same publication rule as the official Codex and Claude Code
 * providers). Startup failures reject instead of producing a run.
 * @param {{ cwd: string, prompt: Array<{ type: string, text?: string }>, signal: AbortSignal }} request
 * @param {object} spec
 */
export declare function startAgyAcpRun(request: ResolvedSubagentStartRequest, spec: AgyRunSpec): Promise<SubagentRun>;
//# sourceMappingURL=acp.d.ts.map