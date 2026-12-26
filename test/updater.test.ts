import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, test, vi } from 'vitest';

const updater = Object.assign(new EventEmitter(), { quitAndInstall: vi.fn(), checkForUpdates: vi.fn(async () => {}) }) as any;
vi.mock('electron', () => ({ app: { isPackaged: true, on: () => {} } }));
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('a requested update says what it waits for, and installs once nothing is running', async () => {
  const { startUpdater, installNow, updateState } = await import('../src/main/updater.js');
  let wait: 'search' | 'assistant' | null = 'search';
  const broadcast = vi.fn();
  const backup = vi.fn();
  startUpdater({ waitingFor: () => wait, broadcast, backup });
  const ready = () => updater.emit('update-downloaded', { version: '9.9.9' });

  ready();
  assert.deepEqual(updateState(), { status: 'ready', version: '9.9.9', waitingFor: undefined });
  installNow();
  assert.equal((updateState() as any).waitingFor, 'search');

  // The search ends while the Assistant works: the button follows, once.
  wait = 'assistant';
  broadcast.mockClear();
  vi.advanceTimersByTime(45_000);
  assert.equal((updateState() as any).waitingFor, 'assistant');
  assert.equal(broadcast.mock.calls.length, 1);

  // The hourly check reports the same update again.
  updater.emit('update-available', { version: '9.9.9' });
  ready();
  assert.equal((updateState() as any).waitingFor, 'assistant');
  assert.equal(updater.quitAndInstall.mock.calls.length, 0);

  wait = null;
  vi.advanceTimersByTime(15_001);
  assert.equal(updater.quitAndInstall.mock.calls.length, 1);
  assert.equal(backup.mock.calls.length, 1);
});
