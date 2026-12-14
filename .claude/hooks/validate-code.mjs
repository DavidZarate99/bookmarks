#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits or writes
// a .ts/.tsx file under web/src. Reports errors only; never fixes them.
//
// Exit codes:
//   0 - type check passed, or the file is out of scope
//   1 - infrastructure error (bad input, npm/tsc could not run, timeout)
//   2 - TypeScript errors (details on stderr, fed back to Claude)

import { spawnSync } from 'node:child_process';
import path from 'node:path';

const TAG = '[validate-code]';
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 100_000;
const TSC_COMMAND = 'npm exec -w web -- tsc --noEmit';

function fail(message) {
  process.stderr.write(`${TAG} Infrastructure error: ${message}\n`);
  process.exit(1);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

let event;
try {
  event = JSON.parse(await readStdin());
} catch (err) {
  fail(`could not parse hook input as JSON (${err.message})`);
}

const filePath = event?.tool_input?.file_path;
if (typeof filePath !== 'string' || filePath.length === 0) {
  process.exit(0); // Nothing to validate.
}

const projectDir = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();

// Normalize to a forward-slash path relative to the repo root so the
// scope check behaves the same on Windows and macOS.
const relative = path
  .relative(projectDir, path.resolve(projectDir, filePath))
  .split(path.sep)
  .join('/');

const inScope = relative.startsWith('web/src/') && /\.tsx?$/.test(relative);
if (!inScope) {
  process.exit(0);
}

// A single command string with shell: true resolves npm.cmd on Windows and
// npm on macOS, without the deprecated args-plus-shell form.
const result = spawnSync(TSC_COMMAND, {
  cwd: projectDir,
  shell: true,
  encoding: 'utf8',
  timeout: TSC_TIMEOUT_MS,
  windowsHide: true,
});

if (result.error) {
  if (result.error.code === 'ETIMEDOUT') {
    fail(`type check timed out after ${TSC_TIMEOUT_MS / 1000} s`);
  }
  fail(`could not run "${TSC_COMMAND}" (${result.error.message})`);
}

if (result.status === 0) {
  process.stdout.write(`${TAG} TypeScript check passed after editing ${relative}\n`);
  process.exit(0);
}

// tsc prints diagnostics to stdout; anything on stderr is included too.
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();

// tsc reports errors as "file(line,col): error TSxxxx: ...". If none are
// present, the failure came from npm or the environment, not from the code.
if (!/error TS\d+/.test(output)) {
  fail(`"${TSC_COMMAND}" exited with code ${result.status}\n${output}`);
}

process.stderr.write(
  `${TAG} TypeScript check FAILED after editing ${relative}\n` +
    `${output}\n` +
    `${TAG} Errors were reported only; no automatic fixes were applied.\n`,
);
process.exit(2);
