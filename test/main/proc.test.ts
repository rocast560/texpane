import { describe, expect, it } from 'vitest';
import { killTree, runCapture, spawnCli } from '../../src/main/proc';

describe('runCapture', () => {
  it('captures stdout', async () => {
    const r = await runCapture('node', ['-e', 'console.log(1)'], 5000);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe('1');
  });

  it('reports a missing command without throwing', async () => {
    const r = await runCapture('definitely-not-a-command-xyz', [], 5000);
    expect(r.code).not.toBe(0);
  });
});

describe('killTree', () => {
  it('stops a running child', async () => {
    const child = spawnCli('node', ['-e', 'setInterval(()=>{},1000)'], { cwd: process.cwd() });
    const exited = new Promise<void>((resolve) => child.on('exit', () => resolve()));
    await killTree(child.pid);
    await exited;
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });

  it('ignores an undefined pid', async () => {
    await expect(killTree(undefined)).resolves.toBeUndefined();
  });
});
