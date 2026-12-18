import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonPrefix } from '../scripts/parse-json-prefix.mjs';

describe('parseJsonPrefix', () => {
  it('parses both the npm 12 object shape and the older array shape', () => {
    assert.deepEqual(parseJsonPrefix('{"dsh-agy-subagent":[{"files":[]}]}'), { 'dsh-agy-subagent': [{ files: [] }] });
    assert.deepEqual(parseJsonPrefix('[{"files":[]}]'), [{ files: [] }]);
  });

  it('ignores leading text and trailing npm notices', () => {
    const parsed = parseJsonPrefix('npm notice start\n{"pkg":[{"files":[]}]}\nnpm notice done {not json}');
    assert.deepEqual(parsed, { pkg: [{ files: [] }] });
    assert.deepEqual(parseJsonPrefix('npm notice [notice] something\n[{"files":[]}]'), [{ files: [] }]);
    assert.deepEqual(parseJsonPrefix('npm notice {noise}\n{"pkg":[{"files":[]}]}'), { pkg: [{ files: [] }] });
  });

  it('throws when there is no complete JSON value', () => {
    assert.throws(() => parseJsonPrefix('npm notice only'), /no JSON value/);
    assert.throws(() => parseJsonPrefix('{"pkg": [}'), /no complete JSON value/);
  });
});
