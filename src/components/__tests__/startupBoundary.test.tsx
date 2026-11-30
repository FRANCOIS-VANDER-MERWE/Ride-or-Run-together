import React from 'react';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { deferred } from '../../../tests/fixtures';

const m = vi.hoisted(() => ({
  getAuthState: vi.fn(),
  restoreProcessGlobal: vi.fn(),
}));

vi.mock('../../music/providers/AppleMusicProvider', () => ({
  appleMusicProvider: {
    getAuthState: () => m.getAuthState(),
  },
  restoreProcessGlobal: () => m.restoreProcessGlobal(),
}));

import AppBoundary from '../AppBoundary';
import KitGate from '../KitGate';

const originalProcess = globalThis.process;
let root: ReactTestRenderer | null = null;

const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as { process?: unknown }).process = originalProcess;
});

afterEach(async () => {
  (globalThis as { process?: unknown }).process = originalProcess;
  vi.useRealTimers();
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
});

test('AppBoundary renders fallback while process is undefined and self-heals once restored', async () => {
  vi.useFakeTimers();
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  let shouldThrow = true;

  function Child() {
    if (shouldThrow) {
      throw new TypeError("Cannot read properties of undefined (reading 'env')");
    }
    return React.createElement('div', null, 'app-ready');
  }

  try {
    (globalThis as { process?: unknown }).process = undefined;
    await act(async () => {
      root = create(
        React.createElement(AppBoundary, null, React.createElement(Child))
      );
    });
    // Fallback rendered cleanly with globalThis.process still undefined.
    expect(text(root!.root)).toContain('Loading Apple Music');
  } finally {
    (globalThis as { process?: unknown }).process = originalProcess;
  }

  shouldThrow = false;
  await act(async () => {
    vi.advanceTimersByTime(350);
  });
  expect(text(root!.root)).toContain('app-ready');
  consoleError.mockRestore();
});

test('AppBoundary renders crash fallback with reload button for normal errors', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

  function Boom(): React.ReactNode {
    throw new Error('unexpected failure');
  }

  await act(async () => {
    root = create(
      React.createElement(AppBoundary, null, React.createElement(Boom))
    );
  });
  expect(text(root!.root)).toContain('Something crashed');
  expect(text(root!.root)).toContain('unexpected failure');
  expect(text(root!.root)).toContain('Reload the app');
  consoleError.mockRestore();
});

test('KitGate holds children until MusicKit restore settles and stays renderable with process hidden', async () => {
  const authGate = deferred<{ isConnected: boolean }>();
  m.getAuthState.mockReturnValue(authGate.promise);

  let childMounts = 0;
  function Child() {
    childMounts += 1;
    return React.createElement('div', null, 'mounted-shell');
  }

  await act(async () => {
    root = create(
      React.createElement(KitGate, null, React.createElement(Child))
    );
  });
  expect(childMounts).toBe(0);
  expect(text(root!.root)).toContain('PACELOCK');

  // Re-rendering KitGate mid-load while process is hidden must not throw.
  try {
    (globalThis as { process?: unknown }).process = undefined;
    await act(async () => {
      root!.update(
        React.createElement(KitGate, null, React.createElement(Child))
      );
    });
    expect(childMounts).toBe(0);
    expect(text(root!.root)).toContain('Loading');
  } finally {
    (globalThis as { process?: unknown }).process = originalProcess;
  }

  await act(async () => {
    authGate.resolve({ isConnected: true });
    await authGate.promise;
  });
  expect(m.restoreProcessGlobal).toHaveBeenCalled();
  expect(childMounts).toBe(1);
  expect(text(root!.root)).toContain('mounted-shell');
});

test('KitGate backstop restores process global before opening the gate', async () => {
  vi.useFakeTimers();
  m.getAuthState.mockReturnValue(new Promise(() => {}));

  await act(async () => {
    root = create(
      React.createElement(
        KitGate,
        null,
        React.createElement('div', null, 'opened-after-backstop')
      )
    );
  });
  expect(text(root!.root)).toContain('PACELOCK');

  await act(async () => {
    vi.advanceTimersByTime(45_000);
    await Promise.resolve();
  });
  expect(m.restoreProcessGlobal).toHaveBeenCalled();
  expect(text(root!.root)).toContain('opened-after-backstop');
});
