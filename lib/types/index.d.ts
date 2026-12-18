import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';

/** Supported execution modes for Google Antigravity CLI (`--mode` / ACP `session/set_mode`). */
export type AgyMode = 'default' | 'auto' | 'accept-edits' | 'plan';

/** Supported reasoning levels (ACP `thought_level` / print `--effort`). */
export type AgyThoughtLevel = 'low' | 'medium' | 'high' | 'xhigh';

/** Wire protocol used to drive the CLI. */
export type AgyTransport = 'acp' | 'print';

export declare const name = 'subagent-agy';
export declare const inject: string[];

/** Deployment-owned model, mode, permission, environment, and process-release settings. */
export interface Config {
  /** Provider name on `ctx.subagents` (default `agy`). */
  providerName?: string;
  /** Executable name or path for Google Antigravity CLI (default `agy`). */
  command?: string;
  /** Optional model id; omitted inherits agy's native model selection. When set it is validated against the session's catalogue. */
  model?: string;
  /** Agent execution mode passed via `--mode` or ACP `session/set_mode` (default `accept-edits`). */
  mode?: AgyMode;
  /** Optional agy agent selected via `--agent`. */
  agent?: string;
  /** Optional reasoning level (ACP `thought_level` / print `--effort`). */
  thoughtLevel?: AgyThoughtLevel;
  /** ACP-only per-session MCP server definitions passed to `session/new` (default `[]`). */
  mcpServers?: Array<Record<string, unknown>>;
  /** ACP-only: delete the agy conversation created by this run with `agy conversations clean --yes <sessionId>` (default `false`). */
  cleanupConversation?: boolean;
  /** Wire protocol: ACP over `agy acp --stdio`, or the legacy one-shot print mode (default `acp`). */
  transport?: AgyTransport;
  /** Pass `--dangerously-skip-permissions` and auto-approve ACP permission requests (default `false`; unattended approvals are denied). */
  skipPermissions?: boolean;
  /** Pass `--sandbox` to run with terminal restrictions enabled (default `false`). */
  sandbox?: boolean;
  /** Additional workspace directories passed via repeated `--add-dir` flags (default `[]`). */
  addDirs?: string[];
  /**
   * Explicit environment entries layered over the subprocess seam's
   * credential-scrubbed parent environment.
   */
  env?: Record<string, string>;
  /** Print-mode timeout passed as `--print-timeout` when `> 0`; `0` waits until completion (default `0`). */
  printTimeoutMs?: number;
  /** Grace in milliseconds between subprocess managed-range termination tiers (default `3000`). */
  disposeGraceMs?: number;
}

export declare const Config: z<Config>;

/**
 * Register one Profile-named Google Antigravity CLI (`agy`) subagent provider.
 * @param ctx - context carrying shared subagent and subprocess services.
 * @param config - provider name, CLI command/model/mode, permissions, directories, environment, and timeouts.
 */
export declare function apply(ctx: Context, config: Config): void;
