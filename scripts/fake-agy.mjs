#!/usr/bin/env node
/**
 * A deterministic stand-in for the `agy` CLI, for wiring tests that must not consume account quota.
 * It mimics the headless contract the provider depends on:
 *   - accepts `-p <prompt> --output-format stream-json --model <id> ...`
 *   - writes an artifact in the working directory when the prompt asks for one
 *   - prints one NDJSON event per line: init, step_update, result
 *   - exits 0 on success, 3 on a simulated quota rejection (`--fake-quota` in the prompt or env)
 *
 * Usage (through the provider): `scripts/provider-e2e.mjs --agy-command scripts/fake-agy.mjs`
 */
const argv = process.argv.slice(2);
const promptIndex = argv.indexOf('-p');
const prompt = promptIndex !== -1 ? argv[promptIndex + 1] ?? '' : '';
const conversationId = `fake-${process.pid}`;

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}
function finish(status, extra) {
  emit({ event: 'result', result: { conversation_id: conversationId, status, num_turns: 1, usage: { input_tokens: 11, output_tokens: 7, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 18 }, duration_seconds: 0, ...extra } });
}

emit({ event: 'init', conversation_id: conversationId, init: { model: 'fake-model', cwd: process.cwd(), tools: ['write_file', 'run_command'], permission_mode: 'always-proceed' } });
emit({ event: 'step_update', step_update: { conversation_id: conversationId, step_index: 0, state: 'DONE', step_type: 'user_input' } });

if (process.env.FAKE_AGY_QUOTA === '1' || prompt.includes('FAKE_QUOTA')) {
  finish('ERROR', { response: '', error: 'Individual quota reached. Please upgrade your subscription.', finished_reason: 'error' });
  process.exit(3);
}

if (prompt.includes('FAKE_FAIL')) {
  finish('ERROR', { response: 'partial text before failing', error: 'simulated model failure', finished_reason: 'error' });
  process.exit(1);
}

emit({ event: 'step_update', step_update: { conversation_id: conversationId, step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'write_file', tool_info: { name: 'write_file', parameters: { Path: 'e2e.txt' } } } });
const { writeFileSync } = await import('node:fs');
writeFileSync(new URL('./e2e.txt', `file://${process.cwd()}/`), 'E2E_OK\n');
emit({ event: 'step_update', step_update: { conversation_id: conversationId, step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'write_file', duration_seconds: 0, tool_info: { name: 'write_file', parameters: { Path: 'e2e.txt' }, output: '1 lines, 8 bytes' } } });
emit({ event: 'step_update', step_update: { conversation_id: conversationId, step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: 'Created e2e.txt and wrote E2E_OK.\n' } });
finish('SUCCESS', { response: 'Created e2e.txt and wrote E2E_OK.\n' });
process.exit(0);
