/**
 * Profile-named Google Antigravity CLI (`agy`) one-shot subagent provider.
 * Every accepted run spawns `agy -p ... --output-format stream-json` in the
 * delegating Session's workspace through the shared subprocess service.
 *
 * @module dsh-agy-subagent
 */

import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { brandString } from '@deepseek-ai/dsh-brand';
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout';
import {
  NO_START_CAPABILITIES,
  assertPositiveFinite,
  assertUsableCwd,
  settleRunResult,
  subprocessRunHandle,
  type ResolvedSubagentStartRequest,
  type SubagentProvider,
  type SubagentRun,
} from '@deepseek-ai/dsh-subagent';
import type { SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess';
import {
  AGY_MODES,
  AGY_THOUGHT_LEVELS,
  DEFAULT_AGY_MODE,
  DEFAULT_COMMAND,
  DEFAULT_DISPOSE_GRACE_MS,
  startAgyRun,
  type AgyLogger,
  type AgyMode,
  type AgyRunSpec,
  type AgyThoughtLevel,
  type AgyTransport,
} from './run.ts';
import { ACP_TRANSPORT, PRINT_TRANSPORT, startAgyAcpRun } from './acp.ts';

export const name = 'subagent-agy';
export const inject = ['subagents', 'subprocess'];

export type { AgyMode, AgyThoughtLevel, AgyTransport } from './run.ts';

const DEFAULT_PROVIDER_NAME = 'agy';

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

/** Config after the schema defaults have been applied. */
type ResolvedConfig = Omit<Required<Config>, 'model' | 'agent' | 'thoughtLevel'> & {
  model?: string;
  agent?: string;
  thoughtLevel?: AgyThoughtLevel;
};

export const Config: z<Config> = z.object({
  providerName: z.string().min(1).default(DEFAULT_PROVIDER_NAME),
  command: z.string().min(1).default(DEFAULT_COMMAND),
  model: z.string().min(1),
  mode: z.union([...AGY_MODES]).default(DEFAULT_AGY_MODE),
  agent: z.string().min(1),
  thoughtLevel: z.union([...AGY_THOUGHT_LEVELS]),
  mcpServers: z.array(z.any()).default([]),
  cleanupConversation: z.boolean().default(false),
  transport: z.union([ACP_TRANSPORT, PRINT_TRANSPORT]).default(ACP_TRANSPORT),
  skipPermissions: z.boolean().default(false),
  sandbox: z.boolean().default(false),
  addDirs: z.array(z.string()).default([]),
  env: z.dict(z.string()).default({}),
  printTimeoutMs: z.number().min(0).default(0),
  disposeGraceMs: z.number().default(DEFAULT_DISPOSE_GRACE_MS),
});

class AgyProvider implements SubagentProvider {
  readonly capabilities = NO_START_CAPABILITIES;
  readonly inheritsParentContext = false;
  readonly name: string;
  private readonly ctx: Context;
  private readonly config: ResolvedConfig;

  constructor(providerName: string, ctx: Context, config: ResolvedConfig) {
    this.name = providerName;
    this.ctx = ctx;
    this.config = config;
  }

  async start(request: ResolvedSubagentStartRequest): Promise<SubagentRun> {
    if (request?.signal?.aborted) {
      throw new Error('subagent-agy: request was aborted before startup');
    }
    let cwd;
    try {
      cwd = assertUsableCwd('subagent-agy', 'child cwd', request.cwd);
    } catch {
      // Fixed safe facts only: a raw filesystem error would leak host paths to the parent.
      throw new Error('subagent-agy: the child working directory is not a usable absolute directory');
    }
    let command = this.config.command;
    if (typeof this.ctx.subprocess.resolveExecutable === 'function') {
      try {
        command = await this.ctx.subprocess.resolveExecutable(
          this.config.command,
          this.config.env,
          request?.signal,
        );
      } catch {
        // Fixed safe facts only: a raw lookup error can contain host paths and PATH entries.
        throw new Error('subagent-agy: the configured agy executable was not found on this host');
      }
    }
    const spec: AgyRunSpec = {
      model: this.config.model,
      mode: this.config.mode,
      agent: this.config.agent,
      thoughtLevel: this.config.thoughtLevel,
      mcpServers: this.config.mcpServers,
      cleanupConversation: this.config.cleanupConversation,
      transport: this.config.transport,
      skipPermissions: this.config.skipPermissions,
      sandbox: this.config.sandbox,
      addDirs: this.config.addDirs,
      env: this.config.env,
      command,
      printTimeoutMs: this.config.printTimeoutMs,
      disposeGraceMs: this.config.disposeGraceMs,
      spawn: (spawnSpec: SubprocessSpawnSpec) => this.ctx.subprocess.spawn(spawnSpec),
      settleRunResult,
      subprocessRunHandle,
      assertUsableCwd,
      brandRunId: () => brandString(randomUUID()) as SubagentRun['id'],
      onUsage: (usage) => {
        // Usage already went through the collector's numeric-key whitelist.
        this.ctx.logger.info(
          `subagent-agy "${this.name}" usage (model=${this.config.model ?? 'session-default'}): ${JSON.stringify(usage)}`,
        );
      },
      onError: (error, stopReason) => {
        this.ctx.logger.warn(
          `subagent-agy "${this.name}": child run failed (${stopReason}): ${error.message}`,
        );
      },
      logger: this.ctx.logger as AgyLogger,
    };
    const starter = this.config.transport === PRINT_TRANSPORT ? startAgyRun : startAgyAcpRun;
    return starter({ ...request, cwd }, spec);
  }
}

/** Register one Profile-named Google Antigravity CLI (`agy`) subagent provider. */
export function apply(ctx: Context, config: Config = {}): void {
  // `Config` is the single source of defaults and coercion; a hand-written merge drifts.
  const resolved = Config(config ?? {}) as ResolvedConfig;
  const settings: ResolvedConfig = {
    providerName: resolved.providerName,
    command: resolved.command,
    model: resolved.model,
    mode: resolved.mode,
    agent: resolved.agent,
    thoughtLevel: resolved.thoughtLevel,
    mcpServers: Array.isArray(resolved.mcpServers) ? [...resolved.mcpServers] : [],
    cleanupConversation: resolved.cleanupConversation,
    transport: resolved.transport,
    skipPermissions: resolved.skipPermissions,
    sandbox: resolved.sandbox,
    addDirs: Array.isArray(resolved.addDirs) ? [...resolved.addDirs] : [],
    env: resolved.env && typeof resolved.env === 'object' ? { ...resolved.env } : {},
    printTimeoutMs: resolved.printTimeoutMs,
    disposeGraceMs: resolved.disposeGraceMs,
  };

  assertPositiveFinite('subagent-agy', 'disposeGraceMs', settings.disposeGraceMs);
  if (settings.disposeGraceMs > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `subagent-agy: disposeGraceMs must be no greater than ${MAX_TIMER_DELAY_MS}`,
    );
  }
  if (!Number.isFinite(settings.printTimeoutMs) || settings.printTimeoutMs < 0) {
    throw new Error('subagent-agy: printTimeoutMs must be a non-negative finite number');
  }
  for (const [index, server] of settings.mcpServers.entries()) {
    if (!server || typeof server !== 'object' || Array.isArray(server)) {
      throw new Error(`subagent-agy: mcpServers[${String(index)}] must be an object`);
    }
  }

  ctx.subagents.registerProvider(
    new AgyProvider(settings.providerName, ctx, settings),
  );
}
