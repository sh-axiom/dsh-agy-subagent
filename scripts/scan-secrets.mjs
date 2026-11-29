#!/usr/bin/env node
/**
 * Scan the files this repository publishes for secrets and local-environment leakage.
 *
 * Checks tracked files only (what ships to GitHub and into the npm tarball). Findings are compared
 * against `.security-baseline.json`: reviewed pre-existing findings may stay until cleaned, while a
 * NEW finding fails the run. Values are never printed in full — only a short preview and a sha256,
 * so the report itself adds no leakage.
 *
 * Usage: node scripts/scan-secrets.mjs [--json] [--update-baseline]
 * Exit codes: 0 clean or baseline-only, 1 new findings, 2 usage problem.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = join(repo, '.security-baseline.json');
const asJson = process.argv.includes('--json');
const updateBaseline = process.argv.includes('--update-baseline');

// Patterns are deliberately linear-time (bounded quantifiers, no nested optional groups): the
// repository contains single-line JSON blobs where a backtracking email regex explodes.
const PATTERNS = [
  ['private-key', /BEGIN (?:RSA|OPENSSH|EC|DSA) PRIVATE KEY/g, 'critical', 'private key material'],
  ['npm-token', /npm_[A-Za-z0-9]{30,}/g, 'critical', 'npm publish token'],
  ['github-token', /gh[posu]_[A-Za-z0-9]{30,}/g, 'critical', 'GitHub token'],
  ['google-oauth', /ya29\.[A-Za-z0-9_-]{20,}/g, 'critical', 'Google OAuth access token'],
  ['aws-key', /AKIA[0-9A-Z]{16}/g, 'critical', 'AWS access key id'],
  ['api-key-generic', /sk-[A-Za-z0-9]{32,}/g, 'critical', 'generic API key'],
  // Narrow, account-specific heuristic: a bare 10-digit number would also match ordinary constants.
  ['account-id', /21016[0-9]{5}/g, 'high', 'cloud account id'],
  ['session-id', /session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'medium', 'harness session id'],
  ['abs-home-path', /\/home\/[A-Za-z0-9._-]{1,32}\//g, 'medium', 'absolute home path (local user name)'],
  ['abs-install-path', /\/usr\/lib\/node_modules\//g, 'low', 'absolute global install path'],
  ['email', /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}\.[A-Za-z]{2,24}/g, 'medium', 'email address'],
];

/** Files that may legitimately contain these patterns (the scanner, the baseline, docs about them). */
const ALLOW_PATHS = new Set(['scripts/scan-secrets.mjs', '.security-baseline.json']);
const MAX_BYTES = 512 * 1024;

function tracked() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
}

function preview(value) {
  // Never store the value itself: shape only, so the baseline adds no leakage.
  const shape = value.replace(/[A-Za-z0-9]/g, '#').replace(/#{4,}/g, '###');
  return `${shape.slice(0, 32)} (len ${value.length})`;
}

const findings = [];
let skippedLarge = 0;
for (const path of tracked()) {
  if (ALLOW_PATHS.has(path)) continue;
  const absolute = join(repo, path);
  try {
    if (statSync(absolute).size > MAX_BYTES) {
      skippedLarge += 1;
      continue;
    }
  } catch {
    continue;
  }
  let text;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch {
    continue;
  }
  const isReceipt = path.startsWith('evidence/');
  for (const [id, regex, severity, why] of PATTERNS) {
    // Receipts capture command output verbatim; identity/path patterns there are report-only,
    // while any credential pattern still fails the scan.
    const receiptOnly = isReceipt && severity !== 'critical';
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const value = match[0];
      findings.push({
        path,
        pattern: id,
        severity,
        why,
        preview: preview(value),
        sha256: createHash('sha256').update(value).digest('hex'),
        line: text.slice(0, match.index).split('\n').length,
        reportOnly: receiptOnly,
      });
      if (match.index === regex.lastIndex) regex.lastIndex += 1;
    }
  }
}

const baseline = existsSync(baselinePath)
  ? JSON.parse(readFileSync(baselinePath, 'utf8'))
  : { version: 1, accepted: [] };
const key = (f) => `${f.path}|${f.pattern}|${f.sha256}`;
const accepted = new Set(baseline.accepted.map(key));
const fresh = findings.filter((f) => !accepted.has(key(f)) && !f.reportOnly);
const present = new Set(findings.map(key));
const stale = baseline.accepted.filter((entry) => !present.has(key(entry)));

if (updateBaseline) {
  const next = {
    version: 1,
    note: 'Reviewed pre-existing findings in this public repository. This list may only shrink; a NEW finding fails the scan.',
    generatedAt: new Date().toISOString(),
    accepted: findings
      .filter((f) => !f.reportOnly)
      .map(({ path, pattern, severity, why, sha256, preview }) => ({ path, pattern, severity, why, sha256, preview }))
      .sort((a, b) => key(a).localeCompare(key(b))),
  };
  writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`scan-secrets: baseline updated with ${next.accepted.length} accepted finding(s), ${skippedLarge} large file(s) skipped`);
  process.exit(0);
}

if (asJson) {
  console.log(JSON.stringify({ findings, fresh, stale, skippedLarge }, null, 2));
} else {
  const reportOnlyCount = findings.filter((f) => f.reportOnly).length;
  console.log(`scan-secrets: ${findings.length} total (${reportOnlyCount} report-only in receipts), ${fresh.length} new, ${stale.length} baseline entries gone, ${skippedLarge} large file(s) skipped`);
  for (const f of fresh) {
    console.error(`  NEW ${f.severity.toUpperCase()} ${f.pattern} at ${f.path}:${f.line} (${f.why}) — ${f.preview}`);
  }
  if (stale.length > 0 && fresh.length === 0) {
    console.log('  note: some baseline entries no longer appear; tighten the baseline with --update-baseline');
  }
}

process.exit(fresh.length === 0 ? 0 : 1);
