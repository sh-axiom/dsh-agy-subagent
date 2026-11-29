import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAgyStreamCollector, parseAgyLine } from '../lib/events.js';

describe('parseAgyLine', () => {
  it('returns null for blank lines and non-string values without throwing', () => {
    assert.equal(parseAgyLine(''), null);
    assert.equal(parseAgyLine('   \t\r\n  '), null);
    assert.equal(parseAgyLine(null), null);
    assert.equal(parseAgyLine(undefined), null);
    assert.equal(parseAgyLine(123), null);
  });

  it('returns null for malformed JSON and non-object JSON values', () => {
    assert.equal(parseAgyLine('{not-valid-json'), null);
    assert.equal(parseAgyLine('plain text log line'), null);
    assert.equal(parseAgyLine('123'), null);
    assert.equal(parseAgyLine('"hello"'), null);
    assert.equal(parseAgyLine('null'), null);
    assert.equal(parseAgyLine('true'), null);
    assert.equal(parseAgyLine('[1, 2, 3]'), null);
  });

  it('parses valid stream-json object lines', () => {
    const parsed = parseAgyLine('{"event":"init","conversation_id":"c-1","init":{"model":"gemini-4-hydrogen-xhigh"}}');
    assert.deepEqual(parsed, {
      event: 'init',
      conversation_id: 'c-1',
      init: { model: 'gemini-4-hydrogen-xhigh' },
    });
  });
});

describe('createAgyStreamCollector', () => {
  it('collects SUCCESS result with response, usage, and conversationId', () => {
    const collector = createAgyStreamCollector();
    collector.push(JSON.stringify({
      event: 'init',
      conversation_id: 'conv-1',
      init: { model: 'gemini-4-hydrogen-xhigh', cwd: '/tmp/work' },
    }));
    collector.push(JSON.stringify({
      event: 'step_update',
      step_update: {
        conversation_id: 'conv-1',
        step_index: 1,
        step_type: 'agent_response',
        state: 'DONE',
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      },
    }));
    collector.push(JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'conv-1',
        status: 'SUCCESS',
        response: 'All checks passed.',
        duration_seconds: 1.25,
        num_turns: 1,
        usage: {
          input_tokens: 100,
          output_tokens: 25,
          thinking_tokens: 10,
          cache_read_tokens: 0,
          total_tokens: 125,
        },
      },
    }));

    assert.deepEqual(collector.result(), {
      kind: 'success',
      text: 'All checks passed.',
      usage: {
        input_tokens: 100,
        output_tokens: 25,
        thinking_tokens: 10,
        cache_read_tokens: 0,
        total_tokens: 125,
      },
      status: 'SUCCESS',
      deniedActions: [],
      errorText: null,
      finishedReason: null,
      conversationId: 'conv-1',
      malformedLines: 0,
    });
  });

  it('collects SUCCESS result with empty response and denied_actions', () => {
    const collector = createAgyStreamCollector();
    collector.push(JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'conv-2',
        status: 'SUCCESS',
        response: '',
        duration_seconds: 5.9,
        num_turns: 1,
        usage: {
          input_tokens: 17846,
          output_tokens: 468,
          thinking_tokens: 411,
          cache_read_tokens: 0,
          total_tokens: 18314,
        },
        denied_actions: [{ action: 'write_file', display_name: 'WriteFile' }],
      },
    }));

    const res = collector.result();
    assert.equal(res.kind, 'success');
    assert.equal(res.text, '');
    assert.equal(res.status, 'SUCCESS');
    assert.deepEqual(res.deniedActions, [{ action: 'write_file', display_name: 'WriteFile' }]);
    assert.equal(res.conversationId, 'conv-2');
    assert.equal(res.malformedLines, 0);
  });

  it('maps non-SUCCESS statuses (FAILED, ERROR, CANCELLED) to failure with partial text', () => {
    const collector = createAgyStreamCollector();
    collector.push(JSON.stringify({
      event: 'result',
      result: {
        conversation_id: 'conv-fail',
        status: 'FAILED',
        response: 'Partial explanation before failure',
        usage: { input_tokens: 50, output_tokens: 12, total_tokens: 62 },
        denied_actions: [{ action: 'run_command', display_name: 'RunCommand' }],
      },
    }));

    assert.deepEqual(collector.result(), {
      kind: 'failure',
      text: 'Partial explanation before failure',
      usage: { input_tokens: 50, output_tokens: 12, total_tokens: 62 },
      status: 'FAILED',
      deniedActions: [{ action: 'run_command', display_name: 'RunCommand' }],
      errorText: null,
      finishedReason: null,
      conversationId: 'conv-fail',
      malformedLines: 0,
    });
  });

  it('accumulates agent_response text_delta as fallback when result is absent or empty', () => {
    const collector = createAgyStreamCollector();
    collector.push(JSON.stringify({
      event: 'step_update',
      step_update: { step_index: 0, step_type: 'user_input', state: 'DONE', text_delta: 'ignored' },
    }));
    collector.push(JSON.stringify({
      event: 'step_update',
      step_update: { step_index: 1, step_type: 'agent_response', state: 'ACTIVE', text_delta: 'Hello ' },
    }));
    collector.push(JSON.stringify({
      event: 'step_update',
      step_update: { step_index: 1, step_type: 'agent_response', state: 'DONE', text_delta: 'world!' },
    }));

    assert.equal(collector.result().kind, 'none');
    assert.equal(collector.result().text, 'Hello world!');

    // If result arrives with empty response, accumulated text_delta remains fallback.
    collector.push(JSON.stringify({
      event: 'result',
      result: { status: 'ERROR', response: '' },
    }));
    assert.equal(collector.result().kind, 'failure');
    assert.equal(collector.result().text, 'Hello world!');

    // A duplicate terminal result never overrides the first one.
    collector.push(JSON.stringify({
      event: 'result',
      result: { status: 'SUCCESS', response: 'Authoritative final text' },
    }));
    assert.equal(collector.result().kind, 'failure');
    assert.equal(collector.result().status, 'ERROR');
    assert.equal(collector.result().text, 'Hello world!');

    // A first non-empty response wins over the accumulated deltas.
    const fresh = createAgyStreamCollector();
    fresh.push(JSON.stringify({
      event: 'step_update',
      step_update: { step_index: 1, step_type: 'agent_response', state: 'DONE', text_delta: 'partial ' },
    }));
    fresh.push(JSON.stringify({
      event: 'result',
      result: { status: 'SUCCESS', response: 'Authoritative final text' },
    }));
    assert.equal(fresh.result().kind, 'success');
    assert.equal(fresh.result().text, 'Authoritative final text');
  });

  it('counts malformed lines without counting blank lines or failing on unknown events', () => {
    const collector = createAgyStreamCollector();
    collector.push('');
    collector.push('   ');
    collector.push('{broken-json');
    collector.push(JSON.stringify({ event: 'future_event', custom_field: { nested: true } }));
    collector.push('42');
    collector.push(JSON.stringify({
      event: 'result',
      result: { status: 'SUCCESS', response: 'ok', extra_flag: true },
    }));
    collector.push('');

    const res = collector.result();
    assert.equal(res.kind, 'success');
    assert.equal(res.text, 'ok');
    assert.equal(res.malformedLines, 2);
  });
});
