/**
 * Extract the first JSON value from npm CLI output. npm versions differ: older releases print an
 * array, npm 12 prints an object keyed by package name, and some versions append notices after the
 * JSON. The caller only needs the packed manifest, so ignore any surrounding text.
 * @param {string} text
 * @returns {unknown}
 */
export function parseJsonPrefix(text) {
  const source = String(text);
  const starts = [];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '[' || source[i] === '{') starts.push(i);
  }
  if (starts.length === 0) throw new Error('no JSON value found in npm output');
  // Leading npm notices may themselves contain brackets, so try every candidate start.
  for (const start of starts) {
    for (let end = source.length - 1; end > start; end -= 1) {
      const ch = source[end];
      if (ch !== ']' && ch !== '}') continue;
      try {
        const parsed = JSON.parse(source.slice(start, end + 1));
        if (parsed !== null && typeof parsed === 'object') return parsed;
      } catch {
        // Not the end of a JSON value for this start; keep looking.
      }
    }
  }
  throw new Error('no complete JSON value found in npm output');
}
