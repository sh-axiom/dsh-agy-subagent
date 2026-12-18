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
import { Transform } from 'node:stream';
import { JsonRpcLineTransport } from '@deepseek-ai/dsh-sdk-protocol';
import { DEFAULT_DISPOSE_GRACE_MS, textTask } from "./run.js";
/** Transport id for the ACP (Agent Client Protocol) client. */
export const ACP_TRANSPORT = 'acp';
/** Transport id for the legacy one-shot print mode. */
export const PRINT_TRANSPORT = 'print';
/** ACP protocol version this client speaks. */
export const ACP_PROTOCOL_VERSION = 1;
/** Default ACP executable name resolved on PATH. */
export const ACP_SUBCOMMAND = 'acp';
/** Maximum content bytes in one JSON-RPC frame; a larger frame fails the run. */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** Maximum UTF-8 byte length for a provider-authored diagnostic. */
const MAX_DIAGNOSTIC_BYTES = 4096;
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
    if (bytes.byteLength <= maxBytes)
        return text;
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
function buildDiagnostic({ stage, category = 'unknown', stopReason = null, modeId = null, modelId = null, reason = null, offered = null, stderrBytes = 0, exitCode = null, signal = null, oversizedFrames = 0, }) {
    // Fixed facts only: product-authored text (CLI errors, answers, tool titles) never enters the
    // parent Session; it is logged on the host through the provider's logger instead.
    const fields = [
        'product: agy',
        'transport: acp',
        `stage: ${sanitizeToken(stage, 32)}`,
        `category: ${sanitizeToken(category, 32)}`,
    ];
    if (reason)
        fields.push(`reason: ${sanitizeToken(reason, 64)}`);
    if (offered)
        fields.push(`offered: ${sanitizeToken(offered, 200)}`);
    if (stopReason)
        fields.push(`stop: ${sanitizeToken(stopReason, 48)}`);
    if (modeId)
        fields.push(`mode: ${sanitizeToken(modeId, 32)}`);
    if (modelId)
        fields.push(`model: ${sanitizeToken(modelId, 64)}`);
    if (exitCode !== null && exitCode !== undefined)
        fields.push(`exit code: ${String(exitCode)}`);
    if (signal !== null && signal !== undefined)
        fields.push(`signal: ${sanitizeToken(signal, 32)}`);
    if (stderrBytes > 0)
        fields.push(`stderr bytes: ${String(stderrBytes)}`);
    if (oversizedFrames > 0)
        fields.push(`oversized frames: ${String(oversizedFrames)}`);
    return limitDiagnosticBytes(`Subagent failure (${fields.join('; ')})`);
}
/**
 * Binary-safe line splitter that enforces the per-frame content bound before the shared
 * {@link JsonRpcLineTransport} sees a frame. Line terminators (LF or CRLF) are not counted.
 * An oversized frame fails the stream so the transport rejects pending requests instead of
 * leaving them hanging; malformed JSON and protocol semantics stay the transport's job.
 */
export class BoundedLineInput extends Transform {
    maxBytes;
    parts = [];
    bytes = 0;
    oversizedFrames = 0;
    failed = false;
    constructor(maxBytes = MAX_FRAME_BYTES) {
        super();
        this.maxBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : MAX_FRAME_BYTES;
    }
    contentBytesForCompleteLine() {
        // Last byte is LF; a CR immediately before it belongs to the terminator, not the frame.
        let contentBytes = this.bytes - 1;
        if (this.bytes >= 2) {
            const last = this.parts[this.parts.length - 1];
            let crBeforeLf;
            if (last.length >= 2) {
                crBeforeLf = last[last.length - 2] === 0x0d;
            }
            else {
                const previous = this.parts[this.parts.length - 2];
                crBeforeLf = last.length === 1 && previous !== undefined && previous.length > 0
                    && previous[previous.length - 1] === 0x0d;
            }
            if (crBeforeLf)
                contentBytes -= 1;
        }
        return contentBytes;
    }
    failFrame(callback) {
        this.failed = true;
        this.oversizedFrames += 1;
        this.parts = [];
        this.bytes = 0;
        callback(new Error(`ACP frame exceeded ${String(this.maxBytes)} bytes`));
    }
    _transform(chunk, _encoding, callback) {
        if (this.failed) {
            callback();
            return;
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        let start = 0;
        for (let i = 0; i < buf.length; i += 1) {
            if (buf[i] !== 0x0a)
                continue;
            const segment = buf.subarray(start, i + 1);
            start = i + 1;
            this.parts.push(segment);
            this.bytes += segment.length;
            if (this.contentBytesForCompleteLine() > this.maxBytes) {
                this.failFrame(callback);
                return;
            }
            this.push(Buffer.concat(this.parts));
            this.parts = [];
            this.bytes = 0;
        }
        if (start < buf.length) {
            const rest = buf.subarray(start);
            this.parts.push(rest);
            this.bytes += rest.length;
            // At most CRLF (2 bytes) can still turn out to be line terminators.
            if (this.bytes > this.maxBytes + 2) {
                this.failFrame(callback);
                return;
            }
        }
        callback();
    }
    _flush(callback) {
        // A trailing fragment without a newline is never a frame for the shared transport.
        this.parts = [];
        this.bytes = 0;
        callback();
    }
}
/** Choose an allow option when the run may auto-approve, else the first reject option. */
function choosePermissionOption(options, autoApprove) {
    if (!Array.isArray(options))
        return undefined;
    const wanted = autoApprove
        ? ['allow_once', 'allow_always', 'allow']
        : ['reject_once', 'reject_always', 'reject'];
    for (const kind of wanted) {
        const hit = options.find((option) => option && typeof option.optionId === 'string' && (option.kind === kind || option.kind === `${kind}_option`));
        if (hit)
            return hit.optionId;
    }
    // No matching option: fail the request instead of guessing (a first-option fallback could
    // silently approve a tool call when no reject option is offered).
    return undefined;
}
/**
 * Build the argv for the ACP server child (no prompt on argv: ACP carries it over the wire).
 * @param {{ command?: string, agent?: string, skipPermissions?: boolean, sandbox?: boolean, addDirs?: readonly string[] }} spec
 * @returns {string[]}
 */
export function buildAcpArgv(spec) {
    const command = typeof spec?.command === 'string' && spec.command.length > 0 ? spec.command : 'agy';
    const argv = [command, ACP_SUBCOMMAND, '--stdio'];
    if (typeof spec?.agent === 'string' && spec.agent.length > 0)
        argv.push('--agent', spec.agent);
    if (spec?.skipPermissions)
        argv.push('--dangerously-skip-permissions');
    if (spec?.sandbox)
        argv.push('--sandbox');
    if (Array.isArray(spec?.addDirs)) {
        for (const dir of spec.addDirs) {
            if (typeof dir === 'string' && dir.length > 0)
                argv.push('--add-dir', dir);
        }
    }
    return argv;
}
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
export async function cleanupAgyConversation(options) {
    const { spawn, command, sessionId, cwd } = options;
    const onDetail = typeof options.onDetail === 'function' ? options.onDetail : () => { };
    const report = (message) => {
        try {
            onDetail(message);
        }
        catch {
            // Cleanup reporting must never fail the run.
        }
    };
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(sessionId)) {
        report('invalid session id; skipped cleanup');
        return;
    }
    if (typeof spawn !== 'function') {
        report('no subprocess spawn available; skipped cleanup');
        return;
    }
    const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : 3000;
    let child;
    try {
        child = spawn({
            argv: [command, 'conversations', 'clean', '--yes', sessionId],
            cwd,
            stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
            graceMs: timeoutMs,
            env: options.env,
        });
    }
    catch (error) {
        report(`spawn failed: ${toError(error).message}`);
        return;
    }
    if (!child) {
        report('spawn returned no handle');
        return;
    }
    child.stdout?.on?.('data', () => { });
    child.stderr?.on?.('data', () => { });
    let timer;
    const done = Promise.resolve(child.done).then((outcome) => {
        if (outcome && (outcome.exitCode !== 0 || outcome.signal)) {
            report(`cleanup exited with code=${String(outcome.exitCode)} signal=${String(outcome.signal)}`);
        }
    }, (error) => {
        report(`cleanup failed: ${toError(error).message}`);
    });
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => {
            report(`cleanup timed out after ${String(timeoutMs)}ms`);
            try {
                child.terminate?.();
            }
            catch {
                // Best-effort termination.
            }
            resolve(undefined);
        }, timeoutMs);
    });
    try {
        await Promise.race([done, timeout]);
    }
    finally {
        clearTimeout(timer);
    }
}
class AcpStartupFailure extends Error {
    fields;
    constructor(fields) {
        super(fields?.reason ?? 'startup failure');
        this.name = 'AcpStartupFailure';
        this.fields = fields;
    }
}
/**
 * Start one ACP delegation: complete the initialize/session handshake and publish the run only
 * after the ACP session is ready (the same publication rule as the official Codex and Claude Code
 * providers). Startup failures reject instead of producing a run.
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
        graceMs: spec.disposeGraceMs ?? DEFAULT_DISPOSE_GRACE_MS,
        env: spec.env,
        signal: request?.signal,
    });
    if (!child || !child.stdin || !child.stdout) {
        if (child)
            await disposeChild(child).catch(() => { });
        throw new Error('subagent-agy: subprocess handle did not provide piped stdin/stdout for ACP');
    }
    let stderrBytes = 0;
    const onStderr = (chunk) => {
        const text = typeof chunk === 'string' ? chunk : utf8Decoder.decode(chunk);
        stderrBytes += utf8Encoder.encode(text).byteLength;
    };
    child.stderr?.on?.('data', onStderr);
    // Shared DSH JSON-RPC transport (the same framing the official Codex provider uses), fed
    // through a bounded line splitter so one oversized frame cannot grow unbounded in memory.
    const frameInput = new BoundedLineInput(MAX_FRAME_BYTES);
    const transport = new JsonRpcLineTransport(frameInput, child.stdin);
    const forwardInputError = (error) => {
        frameInput.destroy(error);
    };
    child.stdout?.on?.('error', forwardInputError);
    const onStdinFailure = () => {
        // The shared transport does not watch its output: a dead pipe would leave pending requests hanging.
        transport.close();
    };
    child.stdin?.on?.('error', onStdinFailure);
    child.stdin?.on?.('close', onStdinFailure);
    const textParts = [];
    let thinkingChunks = 0;
    const toolNames = new Set();
    let sessionId;
    let resolvedModelId = typeof spec.model === 'string' && spec.model.length > 0 ? spec.model : null;
    let modeId = typeof spec.mode === 'string' && spec.mode.length > 0 ? spec.mode : null;
    let terminalStopReason = null;
    let cancelled = false;
    let terminated = false;
    let processOutcome;
    let processError;
    const terminateBestEffort = () => {
        if (terminated)
            return;
        terminated = true;
        try {
            child.terminate?.();
        }
        catch {
            // Best-effort termination.
        }
    };
    const logDetail = (label, value) => {
        try {
            const firstLine = String(value ?? '').split(/\r?\n/, 1)[0];
            if (firstLine.trim().length === 0)
                return;
            spec.logger?.warn?.(`subagent-agy: ${label}: ${sanitizeToken(firstLine, 300)}`);
        }
        catch {
            // Logging must never fail a run.
        }
    };
    // Opt-in: delete only the saved conversation created by this run (session id === conversation id).
    const cleanupConversation = async () => {
        if (!spec.cleanupConversation || typeof sessionId !== 'string' || sessionId.length === 0)
            return;
        if (typeof spec.spawn !== 'function')
            return;
        await cleanupAgyConversation({
            spawn: spec.spawn,
            command: spec.command ?? 'agy',
            sessionId,
            cwd,
            env: spec.env,
            timeoutMs: spec.disposeGraceMs,
            onDetail: (message) => logDetail('conversation cleanup failed', message),
        });
    };
    const buildFailureDiagnostic = (fields) => buildDiagnostic({
        modeId,
        modelId: resolvedModelId,
        stopReason: terminalStopReason,
        stderrBytes,
        exitCode: processOutcome?.exitCode ?? null,
        signal: processOutcome?.signal ?? null,
        oversizedFrames: frameInput.oversizedFrames,
        ...fields,
    });
    // A child exit during startup aborts the handshake: the run is not published yet.
    const processFailure = Promise.resolve(child.done).then((outcome) => {
        processOutcome = outcome;
        throw new Error('child exited before the session was ready');
    }, (error) => {
        processError = toError(error);
        throw processError;
    });
    processFailure.catch(() => { });
    let resolveAbort;
    const abortPromise = new Promise((resolve) => {
        resolveAbort = resolve;
    });
    const ABORT = Symbol('abort');
    let cancelNotified = false;
    const requestCancel = () => {
        if (cancelled)
            return;
        cancelled = true;
        if (sessionId !== undefined && !cancelNotified) {
            cancelNotified = true;
            try {
                transport.notify('session/cancel', { sessionId });
            }
            catch {
                // Best-effort cancellation notification.
            }
        }
        terminateBestEffort();
        resolveAbort(ABORT);
    };
    const onAbort = () => requestCancel();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted)
        requestCancel();
    transport.onNotification((method, params) => {
        if (method !== 'session/update')
            return;
        const update = (params?.update ?? {});
        switch (update.sessionUpdate) {
            case 'agent_message_chunk': {
                const content = update.content;
                if (content && content.type === 'text' && typeof content.text === 'string') {
                    textParts.push(content.text);
                }
                else if (typeof content?.text === 'string') {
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
                if (typeof name === 'string' && name.length > 0)
                    toolNames.add(sanitizeToken(name, 48));
                break;
            }
            case 'config_option_update':
                if (typeof update.currentValue === 'string')
                    resolvedModelId = update.currentValue;
                break;
            case 'current_mode_update':
                if (typeof update.currentModeId === 'string')
                    modeId = update.currentModeId;
                break;
            default:
                break;
        }
    });
    transport.onRequest(async (method, params) => {
        if (method === 'session/request_permission') {
            // Unattended runs never approve a permission request unless the deployment explicitly
            // enables skipPermissions (the official providers' "no human approval path" posture).
            const autoApprove = Boolean(spec.skipPermissions);
            if (!autoApprove)
                logDetail('ACP permission decision', 'denied a permission request (no interactive approval path)');
            const optionId = choosePermissionOption(params?.options, autoApprove);
            if (optionId === undefined) {
                throw Object.assign(new Error('ACP permission request offered no selectable option'), { code: -32602 });
            }
            return { outcome: { outcome: 'selected', optionId } };
        }
        // fs/*, terminal/*, and any other client capability this provider does not offer.
        throw Object.assign(new Error(`unsupported client method: ${sanitizeToken(method, 64)}`), { code: -32601 });
    });
    transport.start();
    child.stdout?.pipe?.(frameInput);
    const raceHandshake = async (promise) => {
        const outcome = await Promise.race([promise, processFailure, abortPromise]);
        if (outcome === ABORT || cancelled)
            throw new Error('aborted before run publication');
        return outcome;
    };
    const cleanupStartup = async () => {
        signal?.removeEventListener('abort', onAbort);
        transport.close();
        child.stdin?.off?.('error', onStdinFailure);
        child.stdin?.off?.('close', onStdinFailure);
        child.stdout?.off?.('error', forwardInputError);
        try {
            child.stdout?.unpipe?.(frameInput);
        }
        catch {
            // Best-effort detach.
        }
        frameInput.destroy();
        child.stderr?.off?.('data', onStderr);
        await disposeChild(child, terminateBestEffort).catch(() => { });
    };
    let startupStage = 'initialize';
    try {
        const initialized = await raceHandshake(transport.request('initialize', {
            protocolVersion: ACP_PROTOCOL_VERSION,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        }, signal));
        if (initialized?.protocolVersion !== ACP_PROTOCOL_VERSION) {
            throw new AcpStartupFailure({
                stage: 'initialize',
                category: 'transport',
                reason: 'unexpected protocol version',
                detail: String(initialized?.protocolVersion),
            });
        }
        startupStage = 'session/new';
        const session = await raceHandshake(transport.request('session/new', {
            cwd,
            mcpServers: Array.isArray(spec.mcpServers) ? spec.mcpServers : [],
            ...(Array.isArray(spec.addDirs) && spec.addDirs.length > 0
                ? { additionalDirectories: spec.addDirs.filter((dir) => typeof dir === 'string' && dir.length > 0) }
                : {}),
        }, signal));
        if (typeof session?.sessionId !== 'string' || session.sessionId.length === 0) {
            throw new AcpStartupFailure({ stage: 'session/new', category: 'transport', reason: 'missing session id' });
        }
        sessionId = session.sessionId;
        const available = Array.isArray(session.models?.availableModels)
            ? session.models.availableModels.map((entry) => entry?.modelId).filter((id) => typeof id === 'string')
            : [];
        if (typeof session.models?.currentModelId === 'string')
            resolvedModelId = session.models.currentModelId;
        if (typeof session.modes?.currentModeId === 'string')
            modeId = session.modes.currentModeId;
        if (typeof spec.model === 'string' && spec.model.length > 0) {
            startupStage = 'session/set_model';
            if (available.length > 0 && !available.includes(spec.model)) {
                throw new AcpStartupFailure({
                    stage: 'session/set_model',
                    category: 'invalid-request',
                    reason: 'configured model is not offered',
                    offered: available.slice(0, 8).join(', '),
                    modelId: spec.model,
                });
            }
            await raceHandshake(transport.request('session/set_model', { sessionId, modelId: spec.model }, signal));
            resolvedModelId = spec.model;
        }
        if (typeof spec.mode === 'string' && spec.mode.length > 0) {
            startupStage = 'session/set_mode';
            await raceHandshake(transport.request('session/set_mode', { sessionId, modeId: spec.mode }, signal));
            modeId = spec.mode;
        }
        if (typeof spec.thoughtLevel === 'string' && spec.thoughtLevel.length > 0) {
            startupStage = 'session/set_config_option';
            const thoughtOption = Array.isArray(session.configOptions)
                ? session.configOptions.find((option) => option?.id === 'thought_level')
                : undefined;
            const offered = Array.isArray(thoughtOption?.options)
                ? thoughtOption.options.map((entry) => entry?.value).filter((value) => typeof value === 'string')
                : [];
            if (offered.length > 0 && !offered.includes(spec.thoughtLevel)) {
                throw new AcpStartupFailure({
                    stage: 'session/set_config_option',
                    category: 'invalid-request',
                    reason: 'configured thought level is not offered',
                    offered: offered.join(', '),
                });
            }
            await raceHandshake(transport.request('session/set_config_option', {
                sessionId,
                configId: 'thought_level',
                value: spec.thoughtLevel,
            }, signal));
        }
    }
    catch (error) {
        if (cancelled || signal?.aborted) {
            await cleanupStartup();
            await cleanupConversation();
            throw new Error('subagent-agy: request was aborted before run publication');
        }
        let fields;
        if (error instanceof AcpStartupFailure) {
            fields = { ...error.fields };
        }
        else if (processOutcome !== undefined || processError !== undefined) {
            fields = {
                stage: startupStage,
                category: 'process',
                reason: 'child process exited before the session was ready',
                detail: processError?.message ?? null,
            };
        }
        else {
            fields = {
                stage: startupStage,
                category: 'transport',
                reason: 'protocol failure',
                detail: toError(error).message,
            };
        }
        const { detail, ...rest } = fields;
        if (detail)
            logDetail('ACP startup failure detail', detail);
        // Build before cleanup so our own termination signal is not reported as the child's outcome.
        const startupDiagnostic = buildFailureDiagnostic(rest);
        await cleanupStartup();
        await cleanupConversation();
        throw new AgyAcpFailure(startupDiagnostic);
    }
    let diagnostic;
    const collectOutput = () => {
        const text = textParts.join('');
        return text.length > 0 ? [{ type: 'text', text }] : [];
    };
    const failWith = (fields) => {
        const { detail, ...rest } = fields;
        if (detail)
            logDetail('ACP failure detail', detail);
        diagnostic = buildFailureDiagnostic(rest);
        throw new AgyAcpFailure(diagnostic);
    };
    const result = spec.settleRunResult({
        attempt: async () => {
            try {
                const promptResponse = await transport.request('session/prompt', {
                    sessionId,
                    prompt: [{ type: 'text', text: promptText }],
                }, signal);
                if (typeof promptResponse?.stopReason === 'string')
                    terminalStopReason = promptResponse.stopReason;
                const answerText = textParts.join('');
                if (cancelled || terminalStopReason === 'cancelled') {
                    return { output: collectOutput(), stopReason: 'aborted' };
                }
                if (looksLikeQuotaNotice(answerText)) {
                    // The CLI masks account limits as an ordinary message plus `end_turn`; never report that as success.
                    failWith({
                        stage: 'session/prompt',
                        category: 'limit',
                        reason: 'account limit reported as a message',
                        detail: answerText,
                    });
                }
                if (terminalStopReason === 'refusal') {
                    failWith({ stage: 'session/prompt', category: 'product-error', reason: 'agent refused the task' });
                }
                if (answerText.trim().length === 0) {
                    failWith({
                        stage: 'session/prompt',
                        category: 'invalid-result',
                        reason: toolNames.size > 0 ? 'empty answer after tool calls' : 'empty answer',
                        detail: toolNames.size > 0 ? `tools: ${[...toolNames].slice(0, 4).join(', ')}` : null,
                    });
                }
                if (thinkingChunks > 0) {
                    try {
                        spec.logger?.debug?.(`subagent-agy: ACP run produced ${String(thinkingChunks)} thinking chunks`);
                    }
                    catch {
                        // Logging must never fail a completed run.
                    }
                }
                if (typeof spec.onUsage === 'function' && promptResponse?.usage && typeof promptResponse.usage === 'object') {
                    try {
                        spec.onUsage(promptResponse.usage);
                    }
                    catch {
                        // Usage logging must never fail a completed run.
                    }
                }
                return { output: collectOutput(), stopReason: 'completed' };
            }
            catch (error) {
                if (error instanceof AgyAcpFailure)
                    throw error;
                if (cancelled)
                    return { output: collectOutput(), stopReason: 'aborted' };
                failWith({
                    stage: sessionId === undefined ? 'handshake' : 'session',
                    category: 'transport',
                    reason: 'protocol failure',
                    detail: toError(error).message,
                });
                throw new Error('unreachable: failWith always throws');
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
        if (teardownPromise !== undefined)
            return teardownPromise;
        teardownPromise = (async () => {
            signal?.removeEventListener('abort', onAbort);
            transport.close();
            child.stdin?.off?.('error', onStdinFailure);
            child.stdin?.off?.('close', onStdinFailure);
            child.stdout?.off?.('error', forwardInputError);
            try {
                child.stdout?.unpipe?.(frameInput);
            }
            catch {
                // Best-effort detach.
            }
            frameInput.destroy();
            child.stderr?.off?.('data', onStderr);
            await disposeChild(child, terminateBestEffort).catch(() => { });
            await cleanupConversation();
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
    }
    else {
        try {
            child.terminate?.();
        }
        catch {
            // Best-effort termination.
        }
    }
    try {
        await child.waitForExit?.();
    }
    finally {
        await Promise.resolve(child.done).catch(() => { });
    }
}
//# sourceMappingURL=acp.js.map