/**
 * Profile-named Google Antigravity CLI (`agy`) one-shot subagent provider.
 * Every accepted run spawns `agy -p ... --output-format stream-json` in the
 * delegating Session's workspace through the shared subprocess service.
 *
 * @module dsh-agy-subagent
 */

import { randomUUID } from 'node:crypto';
import z from '@deepseek-ai/schemastery';
import { brandString } from '@deepseek-ai/dsh-brand';
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout';
import {
  NO_START_CAPABILITIES,
  assertPositiveFinite,
  assertUsableCwd,
  settleRunResult,
  subprocessRunHandle,
} from '@deepseek-ai/dsh-subagent';
import {
  AGY_MODES,
  AGY_THOUGHT_LEVELS,
  DEFAULT_AGY_MODE,
  DEFAULT_COMMAND,
  DEFAULT_DISPOSE_GRACE_MS,
  startAgyRun,
} from './run.js';
import { ACP_TRANSPORT, PRINT_TRANSPORT, startAgyAcpRun } from './acp.js';

export const name = 'subagent-agy';
export const inject = ['subagents', 'subprocess'];

const DEFAULT_PROVIDER_NAME = 'agy';

/**
 * Deployment-owned model, mode, permission, environment, and process-release settings.
 * @typedef {Object} Config
 * @property {string} [providerName='agy'] Provider name on `ctx.subagents`.
 * @property {string} [command='agy'] Executable name or path for Google Antigravity CLI.
 * @property {string} [model] Optional model id passed via `--model` / ACP `session/set_model`.
 *   Omitted leaves the CLI's own model selection in force (matches the official providers).
 * @property {'default' | 'auto' | 'accept-edits' | 'plan'} [mode='accept-edits'] Agent execution mode.
 * @property {string} [agent] Optional agy agent selected via `--agent` / ACP `--agent`.
 * @property {'low' | 'medium' | 'high' | 'xhigh'} [thoughtLevel] Optional ACP `thought_level` / print `--effort`.
 * @property {Array<object>} [mcpServers=[]] ACP-only per-session MCP servers passed to `session/new`.
 * @property {boolean} [cleanupConversation=false] ACP-only: delete the agy conversation created by this run with `agy conversations clean --yes <sessionId>`.
 * @property {'acp' | 'print'} [transport='acp'] Wire protocol: ACP over `agy acp --stdio`, or one-shot print mode.
 * @property {boolean} [skipPermissions=false] Pass `--dangerously-skip-permissions` and approve ACP permission requests.
 *   Off by default: unattended approval prompts are denied unless this is explicitly enabled.
 * @property {boolean} [sandbox=false] Pass `--sandbox` to run with terminal restrictions enabled.
 * @property {string[]} [addDirs=[]] Additional workspace directories passed via repeated `--add-dir` flags.
 * @property {Record<string, string>} [env={}] Explicit environment entries layered over the credential-scrubbed parent environment.
 * @property {number} [printTimeoutMs=0] Print-mode timeout passed as `--print-timeout` when `> 0`; `0` waits until completion.
 * @property {number} [disposeGraceMs=3000] Grace in milliseconds between subprocess managed-range termination tiers.
 */

export const Config = z.object({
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

class AgyProvider {
  capabilities = NO_START_CAPABILITIES;
  inheritsParentContext = false;

  constructor(providerName, ctx, config) {
    this.name = providerName;
    this.ctx = ctx;
    this.config = config;
  }

  async start(request) {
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
    const spec = {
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
      spawn: (spawnSpec) => this.ctx.subprocess.spawn(spawnSpec),
      settleRunResult,
      subprocessRunHandle,
      assertUsableCwd,
      brandRunId: () => brandString(randomUUID()),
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
      logger: this.ctx.logger,
    };
    const starter = this.config.transport === PRINT_TRANSPORT ? startAgyRun : startAgyAcpRun;
    return starter({ ...request, cwd }, spec);
  }
}

/**
 * Register one Profile-named Google Antigravity CLI (`agy`) subagent provider.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Config} config
 */
export function apply(ctx, config = {}) {
  // `Config` is the single source of defaults and coercion; a hand-written merge drifts.
  const resolved = Config(config ?? {});
  const settings = {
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
