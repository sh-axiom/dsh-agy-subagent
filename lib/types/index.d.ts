import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';

/** Supported execution modes for Google Antigravity CLI (`--mode` / ACP `session/set_mode`). */
export type AgyMode = 'auto' | 'accept-edits' | 'plan';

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
  /** Model id passed via `--model` (default `gemini-4-carbon-high`). */
  model?: string;
  /** Agent execution mode passed via `--mode` or ACP `session/set_mode` (default `accept-edits`). */
  mode?: AgyMode;
  /** Wire protocol: ACP over `agy acp --stdio`, or the legacy one-shot print mode (default `acp`). */
  transport?: AgyTransport;
  /** Pass `--dangerously-skip-permissions` to auto-approve tool calls in headless runs (default `true`). */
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
