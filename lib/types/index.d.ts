/**
 * Profile-named Google Antigravity CLI (`agy`) one-shot subagent provider.
 * Every accepted run spawns `agy -p ... --output-format stream-json` in the
 * delegating Session's workspace through the shared subprocess service.
 *
 * @module dsh-agy-subagent
 */
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { type AgyMode, type AgyThoughtLevel, type AgyTransport } from './run.ts';
export declare const name = "subagent-agy";
export declare const inject: string[];
export type { AgyMode, AgyThoughtLevel, AgyTransport } from './run.ts';
/** Deployment-owned model, mode, permission, environment, and process-release settings. */
export interface Config {
    /** Provider name on `ctx.subagents` (default `agy`). */
    providerName?: string;
    /** Executable name or path for Google Antigravity CLI (default `agy`). */
    command?: string;
    /** Optional model id; omitted leaves agy's native model selection in force. */
    model?: string;
    /** Agent execution mode (default `accept-edits`). */
    mode?: AgyMode;
    /** Optional agy agent selected via `--agent`. */
    agent?: string;
    /** Optional reasoning level (ACP `thought_level` / print `--effort`). */
    thoughtLevel?: AgyThoughtLevel;
    /** ACP-only per-session MCP server definitions passed to `session/new` (default `[]`). */
    mcpServers?: Array<Record<string, unknown>>;
    /** ACP-only: delete the agy conversation created by this run (default `false`). */
    cleanupConversation?: boolean;
    /** Wire protocol: ACP over `agy acp --stdio`, or the legacy one-shot print mode (default `acp`). */
    transport?: AgyTransport;
    /** Pass `--dangerously-skip-permissions` and auto-approve ACP permission requests (default `false`). */
    skipPermissions?: boolean;
    /** Pass `--sandbox` to run with terminal restrictions enabled (default `false`). */
    sandbox?: boolean;
    /** Additional workspace directories passed via repeated `--add-dir` flags (default `[]`). */
    addDirs?: string[];
    /** Explicit environment entries layered over the credential-scrubbed parent environment. */
    env?: Record<string, string>;
    /** Print-mode timeout passed as `--print-timeout` when `> 0`; `0` waits until completion (default `0`). */
    printTimeoutMs?: number;
    /** Grace in milliseconds between subprocess managed-range termination tiers (default `3000`). */
    disposeGraceMs?: number;
}
export declare const Config: z<Config>;
/** Register one Profile-named Google Antigravity CLI (`agy`) subagent provider. */
export declare function apply(ctx: Context, config?: Config): void;
//# sourceMappingURL=index.d.ts.map