#!/usr/bin/env node
/**
 * Deterministic stand-in for `agy acp --stdio`, for wiring tests that must not consume account
 * quota. It mirrors the ACP subset the provider depends on:
 *
 *   - `initialize` -> protocolVersion 1 plus agent capabilities
 *   - `session/new` -> a session id, the model catalog and the mode catalog
 *   - `session/set_model` -> validates the id (`-32602` when unknown)
 *   - `session/set_mode` -> accepts a catalog mode
 *   - `session/prompt` -> streams `session/update` chunks, writes the requested artifact, and
 *     answers with a `stopReason`
 *
 * Prompt keywords select failure shapes so tests can assert the provider's mapping:
 *   FAKE_QUOTA     account limit reported as an ordinary message with `end_turn`
 *   FAKE_REFUSAL   refusal stop reason
 *   FAKE_EMPTY     empty answer with `end_turn`
 *   FAKE_PERMISSION asks `session/request_permission`, then reports whether it was allowed
 *
 * Usage (through the provider): `node scripts/provider-e2e.mjs --agy-command scripts/fake-agy-acp.mjs --transport acp`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Conversation cleanup spawn: `agy conversations clean --yes <id>` (flags before the id).
if (process.argv.includes('conversations') && process.argv.includes('clean')) {
  const cleanIndex = process.argv.indexOf('clean');
  const yesIndex = process.argv.indexOf('--yes');
  const cleanupArgs = process.argv.slice(2);
  const conversationId = cleanupArgs[cleanupArgs.length - 1] ?? '';
  if (yesIndex !== cleanIndex + 1 || yesIndex + 1 !== process.argv.length - 1 || conversationId.length === 0) {
    process.stderr.write('fake-agy-acp: expected `conversations clean --yes <id>`\n');
    process.exit(2);
  }
  writeFileSync(join(process.cwd(), 'cleanup.txt'), `${JSON.stringify(cleanupArgs)}\n`);
  process.stdout.write('cleaned\n');
  process.exit(0);
}

if (!process.argv.includes('acp') || !process.argv.includes('--stdio')) {
  process.stderr.write('fake-agy-acp: expected `acp --stdio`\n');
  process.exit(2);
}

const MODELS = ['gemini-4-carbon-high', 'gemini-4-neon-high', 'gemini-4-hydrogen-high'];
const MODES = ['default', 'accept-edits', 'auto', 'plan'];
const THOUGHT_LEVELS = ['low', 'medium', 'high', 'xhigh'];
const sessionId = `fake-acp-${String(process.pid)}`;
let modelId = 'gemini-4-neon-high';
let modeId = 'default';
let thoughtLevel = 'high';
let receivedMcpServers = [];
let promptAllowedByUser = false;

function send(frame) {
  process.stdout.write(`${JSON.stringify(frame)}\n`);
}
function notify(update) {
  send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
}
function chunk(text) {
  notify({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
}

let nextServerRequestId = 9000;
const permissionOutcome = new Promise((resolve) => {
  process.stdinPermissionResolve = resolve;
});

function requestPermission(toolTitle) {
  const id = nextServerRequestId++;
  send({
    jsonrpc: '2.0',
    id,
    method: 'session/request_permission',
    params: {
      sessionId,
      toolCall: { toolCallId: 'call-1', title: toolTitle, kind: 'edit' },
      options: [
        { optionId: 'allow-once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject-once', kind: 'reject_once', name: 'Reject' },
      ],
    },
  });
  return new Promise((resolve) => {
    pendingPermission = (frame) => {
      if (frame.id !== id) return;
      pendingPermission = undefined;
      const option = frame.result?.outcome?.optionId;
      promptAllowedByUser = option === 'allow-once';
      resolve(option);
    };
  });
}
let pendingPermission;

process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', (text) => {
  buffer += text;
  let newline = buffer.indexOf('\n');
  while (newline !== -1) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (line.length > 0) handle(line);
    newline = buffer.indexOf('\n');
  }
});
process.stdin.on('end', () => process.exit(0));

function handle(line) {
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    return;
  }
  if (pendingPermission && frame.id !== undefined && frame.method === undefined) {
    pendingPermission(frame);
    return;
  }
  const reply = (result) => send({ jsonrpc: '2.0', id: frame.id, result });
  const fail = (code, message) => send({ jsonrpc: '2.0', id: frame.id, error: { code, message } });

  switch (frame.method) {
    case 'initialize':
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: false, embeddedContext: true },
          sessionCapabilities: { resume: {}, close: {}, load: {}, list: {} },
        },
      });
      return;
    case 'session/new':
      receivedMcpServers = Array.isArray(frame.params?.mcpServers) ? frame.params.mcpServers : [];
      reply({
        sessionId,
        models: {
          availableModels: MODELS.map((id) => ({ modelId: id, name: id })),
          currentModelId: modelId,
        },
        modes: {
          currentModeId: modeId,
          availableModes: MODES.map((id) => ({ id, name: id })),
        },
        configOptions: [
          { id: 'model', type: 'select', currentValue: 'gemini-4-neon', options: [] },
          {
            id: 'thought_level',
            type: 'select',
            currentValue: thoughtLevel,
            options: THOUGHT_LEVELS.map((value) => ({ value, name: value })),
          },
        ],
      });
      return;
    case 'session/set_model':
      if (!MODELS.includes(frame.params?.modelId)) {
        fail(-32602, `Unknown model ID: ${String(frame.params?.modelId)}`);
        return;
      }
      modelId = frame.params.modelId;
      notify({ sessionUpdate: 'config_option_update', id: 'model', currentValue: modelId });
      reply({});
      return;
    case 'session/set_mode':
      if (!MODES.includes(frame.params?.modeId)) {
        fail(-32602, `Unknown mode ID: ${String(frame.params?.modeId)}`);
        return;
      }
      modeId = frame.params.modeId;
      notify({ sessionUpdate: 'current_mode_update', currentModeId: modeId });
      reply({});
      return;
    case 'session/set_config_option':
      if (frame.params?.configId !== 'thought_level' || !THOUGHT_LEVELS.includes(frame.params?.value)) {
        fail(-32602, `Unknown config option or value: ${String(frame.params?.configId)}=${String(frame.params?.value)}`);
        return;
      }
      thoughtLevel = frame.params.value;
      reply({ configOptions: [] });
      return;
    case 'session/prompt':
      void runPrompt(frame);
      return;
    default:
      if (frame.id !== undefined) fail(-32601, `Method not found: ${String(frame.method)}`);
  }
}

async function runPrompt(frame) {
  const prompt = (frame.params?.prompt ?? [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n\n');

  if (prompt.includes('FAKE_PERMISSION')) {
    const option = await requestPermission('write e2e.txt');
    chunk(`permission outcome: ${String(option)}\n`);
  }

  if (prompt.includes('FAKE_MCP')) {
    chunk(`mcp servers: ${JSON.stringify(receivedMcpServers)}\n`);
  }

  if (prompt.includes('FAKE_QUOTA')) {
    chunk('⚠ Individual quota reached. Please upgrade your subscription. Resets in 2h.\n');
    send({ jsonrpc: '2.0', id: frame.id, result: { stopReason: 'end_turn' } });
    return;
  }
  if (prompt.includes('FAKE_REFUSAL')) {
    send({ jsonrpc: '2.0', id: frame.id, result: { stopReason: 'refusal' } });
    return;
  }
  if (prompt.includes('FAKE_EMPTY')) {
    send({ jsonrpc: '2.0', id: frame.id, result: { stopReason: 'end_turn' } });
    return;
  }

  chunk('Writing e2e.txt…\n');
  writeFileSync(new URL('./e2e.txt', `file://${process.cwd()}/`), 'E2E_OK\n');
  notify({
    sessionUpdate: 'tool_call',
    toolCallId: 'call-2',
    title: 'write_file e2e.txt',
    kind: 'edit',
    status: 'completed',
  });
  chunk('Created e2e.txt and wrote E2E_OK.\n');
  send({ jsonrpc: '2.0', id: frame.id, result: { stopReason: 'end_turn' } });
}
