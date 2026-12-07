// One child-process runner for the CLI adapters (codex, command): prompt on stdin, stdout and stderr
// collected, the whole tree killed once on timeout or when stdout passes maxOutput bytes.
// Resolves { status, error, stopped: null | 'timeout' | 'too large', stdout (utf8 string), stderr (Buffer) };
// never rejects: a spawn() that throws (Windows .cmd/.bat without a shell: EINVAL) comes back as error.
import { spawn } from 'node:child_process';
import { killTree } from '../build.mjs';

export function exec(bin, args, { cwd, env, input, timeoutMs, maxOutput = Infinity, shell = false, kill = killTree }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env, shell, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ status: null, error: e, stopped: null, stdout: '', stderr: Buffer.alloc(0) });
      return;
    }
    const out = [];
    const err = [];
    let size = 0;
    let stopped = null;
    const stop = (why) => {
      if (stopped) return;
      stopped = why;
      kill(child);
    };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.stdout.on('data', (c) => {
      if (stopped) return;
      size += c.length;
      if (size > maxOutput) stop('too large');
      else out.push(c);
    });
    child.stderr.on('data', (c) => err.push(c));
    child.stdin.on('error', () => { /* child exited before reading stdin: reported by its exit */ });
    child.stdin.end(input);
    const done = (status, error) => {
      clearTimeout(timer);
      resolve({ status, error, stopped, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err) });
    };
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code, null));
  });
}
