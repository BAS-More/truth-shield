#!/usr/bin/env node
// Tests for truth-shield-enforcer.js v4.1 (bulletproof)
// Run: node hooks/truth-shield-enforcer.test.js

'use strict';

const fs = require('fs');
const path = require('path');

// Read the source for structural tests
const source = fs.readFileSync(path.join(__dirname, 'truth-shield-enforcer.js'), 'utf8');

// ─── Import testable pure functions ───────────────────────────────────

const MAX_CLAIMS_TO_CHECK = 3;

const {
  responseHasFactualClaims,
  extractClaims,
  didVerifyInMessages,
  safeStringify,
  responseText,
  didVerifyInTranscript,
  isCheckableClaim
} = require('./truth-shield-enforcer.js');
const { spawnSync } = require('child_process');
const os = require('os');

// ─── Test runner ──────────────────────────────────────────────────────

let passed = 0, failed = 0, total = 0;
function test(name, fn) {
  total++;
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.log(`  ✗ ${name}\n    ${err.message}`); }
}
function assert(condition, msg) { if (!condition) throw new Error(msg || 'Assertion failed'); }
function assertEqual(actual, expected, msg) {
  if (actual !== expected) throw new Error(msg || `Expected ${expected}, got ${actual}`);
}

// ═══════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════

console.log('\nresponseHasFactualClaims:');

test('null/empty/undefined returns false', () => {
  assert(!responseHasFactualClaims(null));
  assert(!responseHasFactualClaims(''));
  assert(!responseHasFactualClaims(undefined));
});

test('short text returns false', () => {
  assert(!responseHasFactualClaims('Done!'));
  assert(!responseHasFactualClaims('OK, I will do that.'));
  assert(!responseHasFactualClaims('Sure thing.'));
});

test('already verified returns false', () => {
  assert(!responseHasFactualClaims('React uses virtual DOM. [shield: 1/1 verified]'));
  assert(!responseHasFactualClaims('Truth Shield Report\nClaims checked: 2'));
});

test('pure questions return false', () => {
  assert(!responseHasFactualClaims('What framework are you using? Which version? Do you have the config?'));
});

test('pure code blocks return false', () => {
  const code = '```js\nconst x = 1;\nconsole.log(x);\n```\n\n```bash\nnpm install\n```\nShort.';
  assert(!responseHasFactualClaims(code));
});

test('action confirmations return false', () => {
  assert(!responseHasFactualClaims('Done. I updated the file with the new configuration settings.'));
  assert(!responseHasFactualClaims('Created the new component file at src/components/Button.tsx.'));
  assert(!responseHasFactualClaims('Fixed the typo in the README file and updated the version number.'));
});

test('error messages return false', () => {
  assert(!responseHasFactualClaims('Error: Cannot find module "react-query-utils" in the current project dependencies.'));
  assert(!responseHasFactualClaims('TypeError: Cannot read properties of undefined (reading "map"). This happens when data is null.'));
});

test('git output returns false', () => {
  assert(!responseHasFactualClaims('On branch main\nYour branch is up to date with origin/main.\n\nChanges not staged for commit:\n  modified: README.md'));
  assert(!responseHasFactualClaims('commit ab56dcb refactor: rewrite hook from scratch\ncommit 1b2b13a fix: resolve issues'));
});

test('long action confirmation with facts returns true', () => {
  const text = 'Created the component. React hooks were introduced in React 16.8 and they allow you to use state without writing a class component. The useEffect hook runs after every render by default.';
  assert(responseHasFactualClaims(text));
});

test('factual claims return true', () => {
  const text = 'Express.js defaults to port 3000. The app.listen() method was added in Express 3.0 and accepts a callback as its second argument.';
  assert(responseHasFactualClaims(text));
});

test('medium-length factual text returns true', () => {
  const text = 'React uses a virtual DOM to minimize direct DOM manipulations. This approach was pioneered by React in 2013 and has since been adopted by many frameworks.';
  assert(responseHasFactualClaims(text));
});


console.log('\nextractClaims:');

test('extracts factual sentences', () => {
  const text = 'Express defaults to port 3000. The app.listen method was added in Express 3.0. How does this help?';
  const claims = extractClaims(text);
  assert(claims.length === 2, `Expected 2 claims, got ${claims.length}`);
});

test('skips questions', () => {
  const text = 'What framework are you using? Which version do you need?';
  assertEqual(extractClaims(text).length, 0);
});

test('skips hedged statements', () => {
  const text = 'I think this might work. Perhaps you could try using useState instead. Maybe the issue is in the config.';
  assertEqual(extractClaims(text).length, 0);
});

test('skips meta-statements', () => {
  const text = "I'll create the file now. Let me check the configuration for you. Here's what I found in the docs.";
  assertEqual(extractClaims(text).length, 0);
});

test('limits to MAX_CLAIMS_TO_CHECK', () => {
  const text = 'React was created by Facebook. Vue was created by Evan You. Angular was created by Google. Svelte was created by Rich Harris. Solid was created by Ryan Carniato.';
  const claims = extractClaims(text);
  assert(claims.length <= MAX_CLAIMS_TO_CHECK, `Expected <= ${MAX_CLAIMS_TO_CHECK}, got ${claims.length}`);
});

test('strips code blocks before extracting', () => {
  const text = '```js\nconst x = 1;\n```\nReact uses a virtual DOM for efficient rendering across all platforms.';
  const claims = extractClaims(text);
  assert(claims.length >= 1, 'Should find claim outside code block');
  assert(!claims.some(c => c.includes('const x')), 'Should not include code');
});

test('preserves inline code text without backticks', () => {
  const text = 'The `useState` hook returns a stateful value and an updater for it.';
  const claims = extractClaims(text);
  assert(claims.length === 1, 'Should find 1 claim');
  assert(!claims[0].includes('CODE'), 'Should not substitute CODE');
  assertEqual(claims[0], 'The useState hook returns a stateful value and an updater for it.');
});

test('returns empty for null/empty', () => {
  assertEqual(extractClaims(null).length, 0);
  assertEqual(extractClaims('').length, 0);
});

test('handles abbreviations without splitting', () => {
  const text = 'Dr. Smith published the study in the U.S. Journal of Medicine. The results showed a significant improvement over baseline.';
  const claims = extractClaims(text);
  // Should NOT split "Dr. Smith" or "U.S. Journal" into separate sentences
  assert(claims.some(c => c.includes('Dr.') || c.includes('U.S.')), 'Should keep abbreviations intact');
});

test('skips bullet points', () => {
  const text = '- Fix the authentication bug in the login module.\n- Update the API documentation with new endpoints.\n* Add unit tests for the payment service.';
  assertEqual(extractClaims(text).length, 0);
});

test('skips table rows', () => {
  const text = '| Framework | Version | Creator | Release Year |\n| React | 18.2 | Facebook | 2013 |\n| Vue | 3.3 | Evan You | 2014 |';
  const claims = extractClaims(text);
  assertEqual(claims.length, 0, 'Should not extract table rows as claims');
});

test('truncates enormous output', () => {
  const huge = 'React was created by Facebook. '.repeat(5000); // ~150KB
  const claims = extractClaims(huge);
  // Should not crash, should return some claims
  assert(claims.length > 0 && claims.length <= MAX_CLAIMS_TO_CHECK);
});

test('strips numbered prefixes from factual claims', () => {
  const text = '1. React was created by Facebook.';
  const claims = extractClaims(text);
  assert(claims.length === 1, `Expected 1 claim, got ${claims.length}`);
  assertEqual(claims[0], 'React was created by Facebook.');
});

test('skips numbered action items', () => {
  const text = '1. Fix the authentication bug.';
  assertEqual(extractClaims(text).length, 0);
});


console.log('\ndidVerifyInMessages:');

test('detects WebSearch in assistant message after user', () => {
  const messages = [
    { role: 'user', content: 'What is React?' },
    { role: 'assistant', content: 'Let me check via WebSearch...' }
  ];
  assert(didVerifyInMessages(messages));
});

test('detects truth-shield markers', () => {
  const messages = [
    { role: 'user', content: 'verify this' },
    { role: 'assistant', content: 'Truth Shield Report\nClaims checked: 2' }
  ];
  assert(didVerifyInMessages(messages));
});

test('detects [VERIFIED] marker', () => {
  const messages = [
    { role: 'user', content: 'check this' },
    { role: 'assistant', content: 'Port 3000 [VERIFIED — Express docs]' }
  ];
  assert(didVerifyInMessages(messages));
});

test('ignores verification before last user message', () => {
  const messages = [
    { role: 'user', content: 'old question' },
    { role: 'assistant', content: 'WebSearch result...' },
    { role: 'user', content: 'new unrelated question' },
    { role: 'assistant', content: 'Here is my answer without verification.' }
  ];
  assert(!didVerifyInMessages(messages));
});

test('returns false for no messages', () => {
  assert(!didVerifyInMessages(null));
  assert(!didVerifyInMessages([]));
});

test('handles multipart user content', () => {
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'check this' }] },
    { role: 'assistant', content: 'Claims checked: 3' }
  ];
  assert(didVerifyInMessages(messages));
});

test('handles circular references in messages', () => {
  const obj = { role: 'assistant', content: 'WebSearch result' };
  obj.self = obj;  // circular!
  const messages = [
    { role: 'user', content: 'check this' },
    obj
  ];
  // Should not throw
  assert(didVerifyInMessages(messages));
});


console.log('\nsafeStringify:');

test('handles normal objects', () => {
  const result = safeStringify({ a: 1, b: 'test' });
  assert(result.includes('"a":1'));
});

test('handles circular references', () => {
  const obj = { a: 1 };
  obj.self = obj;
  const result = safeStringify(obj);
  assert(result.includes('[Circular]'));
  assert(!result.includes('undefined'));
});

test('handles null and primitives', () => {
  assertEqual(safeStringify(null), 'null');
  assertEqual(safeStringify(42), '42');
  assertEqual(safeStringify('hello'), '"hello"');
});


console.log('\nStructural hardening checks:');

test('always-on: no shield state logic', () => {
  assert(!source.includes('readState()'), 'Should not read shield state');
  assert(!source.includes('shieldOn'), 'Should not reference shieldOn');
  assert(!source.includes('STATE_FILE'), 'Should not use state file');
  assert(!source.includes("=== 'shield on'"), 'Should not parse shield on');
  assert(!source.includes("=== 'shield off'"), 'Should not parse shield off');
  assert(!source.includes('detectShieldState'), 'Should not detect shield state');
});

test('has global safety timeout', () => {
  assert(source.includes('GLOBAL_TIMEOUT_MS'), 'Should have global timeout constant');
  assert(source.includes('globalTimer'), 'Should set global timer');
  assert(source.includes('25000'), 'Should be 25s (under 30s hook timeout)');
});

test('has safe exit with stdout drain', () => {
  assert(source.includes('safeExit'), 'Should have safeExit function');
  assert(source.includes('stdout.end'), 'Should drain stdout before exit');
  assert(source.includes('writableEnded'), 'Should check if stdout already ended');
});

test('has atomic lock file writes', () => {
  assert(source.includes('.tmp'), 'Should write to temp file first');
  assert(source.includes('renameSync'), 'Should rename atomically');
});

test('stdin reader is race-safe', () => {
  assert(source.includes('resolved = false'), 'Should have resolved flag');
  assert(source.includes('if (resolved) return'), 'Should check flag before resolving');
  assert(source.includes('setEncoding'), 'Should set encoding on stdin');
});

test('has MiniCheck warm-check', () => {
  assert(source.includes('isMiniCheckAvailable'), 'Should pre-check MiniCheck');
  assert(source.includes('/api/show'), 'Should use show endpoint for warm check');
  assert(source.includes('miniCheckWarm'), 'Should track warm state');
});

test('has cold-start timeout', () => {
  assert(source.includes('HTTP_TIMEOUT_COLD_MS'), 'Should have cold timeout');
  assert(source.includes('HTTP_TIMEOUT_WARM_MS'), 'Should have warm timeout');
  assert(source.includes('8000'), 'Cold timeout should be 8s');
  assert(source.includes('4000'), 'Warm timeout should be 4s');
});

test('has HTTP response size cap', () => {
  assert(source.includes('MAX_HTTP_RESPONSE'), 'Should cap HTTP responses');
  assert(source.includes('1048576'), 'Should be 1MB cap');
  assert(source.includes('response too large'), 'Should abort oversized responses');
});

test('has output truncation', () => {
  assert(source.includes('MAX_OUTPUT_BYTES'), 'Should cap output processing');
  assert(source.includes('32768'), 'Should be 32KB cap');
  assert(source.includes('truncated'), 'Should truncate before processing');
});

test('has log rotation', () => {
  assert(source.includes('MAX_LOG_BYTES'), 'Should have log size limit');
  assert(source.includes('262144'), 'Should be 256KB limit');
  assert(source.includes('.old'), 'Should rotate to .old');
});

test('has abbreviation-aware splitting', () => {
  assert(source.includes('ABBREVIATIONS'), 'Should define abbreviation patterns');
  assert(source.includes('ABBR'), 'Should use abbreviation placeholder');
  assert(source.includes('Dr|Mr'), 'Should include common abbreviations');
});

test('OLLAMA_HOST env var support', () => {
  assert(source.includes('OLLAMA_HOST'), 'Should read OLLAMA_HOST env var');
  assert(source.includes('process.env.OLLAMA_HOST'), 'Should use env var');
});

test('has Content-Length header', () => {
  assert(source.includes('Content-Length'), 'Should set Content-Length for HTTP requests');
});

test('HTTP status code checking', () => {
  assert(source.includes('statusCode'), 'Should check HTTP status codes');
  assert(source.includes('res.statusCode < 200'), 'Should reject non-2xx');
});

test('num_predict limit on MiniCheck', () => {
  assert(source.includes('num_predict'), 'Should limit MiniCheck output tokens');
});

test('skips error messages and git output', () => {
  assert(source.includes('TypeError'), 'Should skip error messages');
  assert(source.includes('diff --git'), 'Should skip git output');
});

test('no process.exit(1) or process.exit(2)', () => {
  // Only safeExit(0) and process.exit(0) should appear
  const exitCalls = source.match(/process\.exit\(\d+\)/g) || [];
  const nonZero = exitCalls.filter(e => !e.includes('(0)'));
  assert(nonZero.length === 0, `Found non-zero exits: ${nonZero.join(', ')}`);
});

test('never throws unhandled — main wrapped in try/catch', () => {
  assert(source.includes('} catch (err) {'), 'Should have top-level catch');
  assert(source.includes('truly last resort') || source.includes('NEVER crash'), 'Should document crash protection');
});


console.log('\nresponseText (real Claude Code Stop input):');

test('reads last_assistant_message, the field Claude Code sends on Stop', () => {
  assertEqual(responseText({ last_assistant_message: 'abc' }), 'abc');
});

test('falls back to output when last_assistant_message is absent', () => {
  assertEqual(responseText({ output: 'xyz' }), 'xyz');
});

test('prefers last_assistant_message over output', () => {
  assertEqual(responseText({ last_assistant_message: 'real', output: 'old' }), 'real');
});

test('non-string or missing fields give empty text', () => {
  assertEqual(responseText({}), '');
  assertEqual(responseText({ last_assistant_message: 42 }), '');
  assertEqual(responseText(null), '');
});

test('end to end: blocks an unverified claim sent as last_assistant_message', () => {
  // Private temp dir: the child's anti-loop lock never touches a live session's lock.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-'));
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: 'When were React hooks introduced?' } }) + '\n');
  const input = {
    session_id: 'real-shape-' + process.pid, transcript_path: transcript, cwd: dir,
    hook_event_name: 'Stop', stop_hook_active: false,
    last_assistant_message: 'React hooks were introduced in React 16.0 and completely replaced class components. The useEffect hook runs before the first render, making it ideal for data fetching.'
  };
  const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir, TRUTH_SHIELD_OFFLINE: '1' };
  const r = spawnSync(process.execPath, [path.join(__dirname, 'truth-shield-enforcer.js')], { input: JSON.stringify(input), encoding: 'utf8', timeout: 20000, env });
  fs.rmSync(dir, { recursive: true, force: true });
  assert(r.stdout.includes('"decision":"block"'), 'expected a block decision, got: ' + JSON.stringify(r.stdout));
});

console.log('\ndidVerifyInTranscript (Claude Code JSONL):');

function writeTranscript(entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-tr-'));
  const file = path.join(dir, 't.jsonl');
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return { file, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const tUser = (text) => ({ type: 'user', message: { role: 'user', content: text } });
const tTool = (name) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input: {} }] } });
const tResult = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'result' }] } });

test('a tool_result entry (type user) is not taken as the user\'s prompt', () => {
  const t = writeTranscript([tUser('question'), tTool('WebSearch'), tResult()]);
  try { assert(didVerifyInTranscript(t.file), 'WebSearch followed by its result should count as verified'); } finally { t.done(); }
});

test('verification before the latest real prompt still does not count', () => {
  const t = writeTranscript([tUser('old question'), tTool('WebSearch'), tResult(), tUser('new question')]);
  try { assert(!didVerifyInTranscript(t.file), 'an older turn\'s search must not verify this turn'); } finally { t.done(); }
});

test('WebFetch counts as verification', () => {
  const t = writeTranscript([tUser('question'), tTool('WebFetch'), tResult()]);
  try { assert(didVerifyInTranscript(t.file), 'WebFetch should count'); } finally { t.done(); }
});

test('text inside a tool result does not count as verification', () => {
  const tResultText = (text) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: text }] } });
  const t = writeTranscript([tUser('question'), tTool('Edit'), tResultText('TODO: use WebSearch later; no sources checked yet.')]);
  try { assert(!didVerifyInTranscript(t.file), 'a tool result that mentions WebSearch is not a WebSearch'); } finally { t.done(); }
});

test('running a command, reading or searching files counts as verification (FD-16)', () => {
  for (const name of ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob']) {
    const t = writeTranscript([tUser('question'), tTool(name), tResult()]);
    try { assert(didVerifyInTranscript(t.file), name + ' should count'); } finally { t.done(); }
  }
});

test('the word "Read" in the assistant\'s text is not a Read tool call', () => {
  const tText = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const t = writeTranscript([tUser('question'), tText('Read the log first, then Grep for errors and Bash it.')]);
  try { assert(!didVerifyInTranscript(t.file), 'plain text naming a tool is not a tool call'); } finally { t.done(); }
});

test('naming a verification tool in prose is not a verification', () => {
  const tText = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const t = writeTranscript([tUser('question'), tText('I have not used WebFetch or WebSearch for this.')]);
  try { assert(!didVerifyInTranscript(t.file), 'prose naming WebFetch is not a WebFetch call'); } finally { t.done(); }
});

test('an MCP fact tool and a truth-shield report marker still count', () => {
  const t1 = writeTranscript([tUser('q'), tTool('mcp__memory__fact_query'), tResult()]);
  try { assert(didVerifyInTranscript(t1.file), 'fact_query tool should count'); } finally { t1.done(); }
  const tText = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const t2 = writeTranscript([tUser('q'), tText('Truth Shield Report\nClaims checked: 2')]);
  try { assert(didVerifyInTranscript(t2.file), 'report marker should count'); } finally { t2.done(); }
});

test('no tool use after the prompt is not verified', () => {
  const t = writeTranscript([tUser('question')]);
  try { assert(!didVerifyInTranscript(t.file)); } finally { t.done(); }
});

console.log('\nisCheckableClaim:');

test('versions, years, amounts and percentages are checkable', () => {
  assert(isCheckableClaim('The git switch command was introduced in Git 2.23.'));
  assert(isCheckableClaim('The rate is 11.5% from 1 July 2025.'));
  assert(isCheckableClaim('The Hobby plan costs $5 per month.'));
});

test('a hyphenated package name next to install or package is checkable', () => {
  assert(isCheckableClaim('Install the express-auto-validator package from npm to validate bodies.'));
});

test('a fact verb about a named thing is checkable', () => {
  assert(isCheckableClaim('PostgreSQL uses MVCC for transaction isolation.'));
  assert(isCheckableClaim('The useState hook returns a stateful value.'));
});

test('plans, questions back, apologies, opinions and greetings are not', () => {
  assert(!isCheckableClaim('I will read the config file first, then run the tests.'));
  assert(!isCheckableClaim('Could you send me the error message you are seeing?'));
  assert(!isCheckableClaim('Sorry, I got that wrong earlier and will check the scheduler now.'));
  assert(!isCheckableClaim('My suggestion is to start with the smaller repository.'));
  assert(!isCheckableClaim('Thanks for the quick reply, Tuesday works for me.'));
});

test('an opener does not hide a strong signal', () => {
  assert(isCheckableClaim('I checked, and Vite 5 dropped support for Node 16.'));
});

test('a first-person confirmation keeps its factual payload', () => {
  assert(isCheckableClaim("I've confirmed that React uses a real DOM rather than a virtual DOM for every render."));
});

test('"X is Y" with named things on both sides is checkable', () => {
  assert(isCheckableClaim('The capital of Australia is Sydney, which is also the seat of the federal government.'));
});

test('markdown emphasis does not hide a named subject', () => {
  assert(isCheckableClaim('**PostgreSQL** supports automatic sharding across servers without any extensions.'));
});

test('a plan that mentions "that server" stays a plan', () => {
  assert(!isCheckableClaim('I cannot reach that server from here, because it only accepts connections from your PC.'));
});

test('all-uppercase standards count as named subjects', () => {
  assert(isCheckableClaim('The HTTP protocol requires a separate TCP connection for every request and cannot reuse connections.'));
});

test('a two-letter acronym like PC is too generic to make a claim', () => {
  assert(!isCheckableClaim('A PC session can run the check for you.'));
});

test('a count of things is checkable even outside the unit list', () => {
  assert(isCheckableClaim('The Earth has 17 moons orbiting it, all of which are visible without a telescope.'));
  assert(!isCheckableClaim('Should I mark pull request 3 as ready for review?'));
});

test('a singular count is checkable too', () => {
  assert(isCheckableClaim('Mars has 1 moon orbiting it, visible from the surface throughout the night.'));
});

test('a lower-case payload after an opener is still judged', () => {
  assert(isCheckableClaim("I've confirmed that the HTTP protocol requires a separate TCP connection for every request."));
});

test('non-strings are not checkable', () => {
  assert(!isCheckableClaim(null));
  assert(!isCheckableClaim(42));
});

// ─── Summary ──────────────────────────────────────────────────────────

console.log(`\n${'═'.repeat(50)}`);
console.log(`${passed}/${total} tests passed${failed > 0 ? `, ${failed} FAILED` : ' ✓'}`);
console.log(`${'═'.repeat(50)}\n`);
process.exit(failed > 0 ? 1 : 0);
