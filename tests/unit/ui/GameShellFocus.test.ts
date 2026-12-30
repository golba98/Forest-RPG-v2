// @vitest-environment happy-dom
import { InputManager } from '@/core/input/InputManager';
import type { Game } from '@/game/Game';
import { SettingsStore } from '@/persistence/SettingsStore';
import { GameShell } from '@/ui/GameShell';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test('resuming releases menu focus before play, so a later browser blur cannot drop held keys', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  // Browsers cannot focus a plain body, unlike happy-dom.
  vi.spyOn(document.body, 'focus').mockImplementation(() => undefined);
  const shell = new GameShell(new SettingsStore(localStorage), () => undefined);
  shell.game = { currentScene: 'paused', resume: vi.fn() } as unknown as Game;
  const input = new InputManager();
  input.attach(window);

  shell.onSceneChanged('paused');
  const resume = document.querySelector<HTMLElement>('[data-testid="resume-button"]')!;
  expect(document.activeElement).toBe(resume);

  shell.onSceneChanged('playing');
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  // Firefox blurs a control inside a hidden panel on a later frame, if it is still focused.
  if (document.activeElement === resume) resume.blur();

  expect(input.getMovementVector().y).toBeLessThan(0);
  input.detach();
});
