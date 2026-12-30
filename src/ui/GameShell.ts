import type { InputManager } from '../core/input/InputManager';
import type { Game, SceneState, GameShell as Shell } from '../game/Game';
import { OnboardingStore } from '../persistence/OnboardingStore';
import type { SaveManager } from '../persistence/SaveManager';
import type { SettingsStore } from '../persistence/SettingsStore';
import type { Simulation } from '../simulation/Simulation';
import type { BiomeId } from '../world/Biomes';
import { STREAM_GENERATOR_VERSION } from '../world/infinite/types';
import { biomeChoices, BiomeWalkHud } from './BiomeWalk';
import { developerMenu } from './DeveloperMenu';
import { translate } from './i18n';
import { settingsMenu } from './settings/SettingsMenu';
import './theme.css';
import { worldLibraryMenu } from './WorldLibraryMenu';

export class GameShell implements Shell {
  game!: Game;
  input?: InputManager;
  saves?: SaveManager;
  simulation?: Simulation;
  readonly onboarding = new OnboardingStore(localStorage);
  private video = document.createElement('video');
  private panel = document.createElement('section');
  private closeSettings: (() => void) | null = null;
  private t(text: string): string {
    return translate(this.settings.value.language, text);
  }
  private savePending = false;
  private closeDeveloper: (() => void) | undefined;
  private explorationHud: BiomeWalkHud;
  private previousFocus: HTMLElement | null = null;
  constructor(
    private settings: SettingsStore,
    private applySettings: () => void,
  ) {
    this.explorationHud = new BiomeWalkHud(
      () => this.showBiomes(),
      () => this.returnToSpawn(),
      () => this.leaveWorld(),
    );
    this.panel.id = 'game-overlay';
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-label', 'Forest RPG menu');
    this.video.src = '/assets/video/menu_vid.webm';
    this.video.poster = '/assets/images/background/woodland_menu.webp';
    this.video.muted = true;
    this.video.loop = true;
    this.video.playsInline = true;
    this.video.className = 'menu-backdrop';
    document.body.append(this.video, this.panel);
    this.panel.addEventListener('keydown', (e) => {
      if (this.panel.querySelector('[data-busy=true]')) {
        if (e.code === 'Escape') e.preventDefault();
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        if (
          this.panel.dataset.screen === 'settings' ||
          this.panel.dataset.screen === 'welcome' ||
          this.panel.dataset.screen === 'play' ||
          this.panel.dataset.screen === 'developer' ||
          this.panel.dataset.screen === 'biomes'
        )
          this.onSceneChanged(this.game.currentScene);
        else if (this.game.currentScene === 'paused') this.game.resume();
      }
      if (e.code !== 'Tab') return;
      const controls = [
        ...this.panel.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled)',
        ),
      ].filter((control) => control.getClientRects().length > 0);
      const first = controls[0],
        last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    });
  }
  onLoadingProgress(progress: number, status: string): void {
    document.querySelector('#loading-screen')?.classList.remove('hidden');
    const label = document.querySelector('#loading-screen span');
    if (label) label.textContent = `${status} ${Math.round(progress * 100)}%`;
  }
  onLoadingFailed(error: Error): void {
    const el = document.querySelector('#loading-screen');
    if (el) el.textContent = `Unable to start: ${error.message}`;
  }
  onSceneChanged(scene: SceneState): void {
    this.closeDeveloper?.();
    this.closeDeveloper = undefined;
    this.closeSettings?.();
    this.closeSettings = null;
    if (scene === 'loading' || scene === 'error') {
      this.panel.hidden = true;
      this.video.hidden = true;
      return;
    }
    document.querySelector('#loading-screen')?.classList.add('hidden');
    this.panel.hidden = scene === 'playing';
    this.video.hidden = scene !== 'menu';
    if (scene === 'menu')
      void this.video.play().catch(() => {
        this.video.hidden = true;
        this.panel.dataset.video = 'fallback';
      });
    else this.video.pause();
    if (scene === 'playing') {
      // Firefox blurs a control in the hidden panel later, and that focusout clears held keys.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && this.panel.contains(focused)) focused.blur();
      this.previousFocus?.focus();
      return;
    }
    this.previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.panel.dataset.screen = scene;
    this.panel.dataset.backdrop = scene === 'menu' ? 'menu' : 'world';
    this.panel.replaceChildren();
    const box = document.createElement('div');
    box.className = `menu-panel action-panel${scene === 'menu' ? ' main-menu-panel' : ''}`;
    this.panel.append(box);
    const title = document.createElement('h1');
    title.textContent =
      scene === 'menu'
        ? 'Forest RPG V2'
        : scene === 'paused'
          ? 'Paused'
          : scene === 'victory'
            ? 'Victory'
            : 'Game Over';
    title.textContent = this.t(title.textContent ?? '');
    box.append(title);
    if (scene === 'menu') {
      const subtitle = document.createElement('p');
      subtitle.className = 'menu-subtitle';
      subtitle.textContent = this.t('A journey through the wild');
      box.append(subtitle);
    }
    const button = (label: string, id: string, action: () => void) => {
      const el = document.createElement('button');
      el.textContent = this.t(label);
      el.dataset.testid = id;
      el.onclick = action;
      if (
        id === 'resume-button' ||
        id === 'continue-button' ||
        (id === 'new-game-button' && !(scene === 'menu' && this.saves?.exists()))
      )
        el.className = 'menu-button--primary';
      box.append(el);
    };

    if (scene === 'paused') button('Resume', 'resume-button', () => this.game.resume());
    else {
      if (scene === 'menu' && this.saves?.hasTutorialSave())
        button('Resume Tutorial', 'continue-button', () => {
          this.saves?.developerContext();
          this.withSave(() => this.saves?.load());
        });
      button('Play', 'new-game-button', () => this.showPlay());
      button('Tutorial', 'tutorial-button', () => {
        this.saves?.developerContext();
        this.game.startNewGame({ tutorial: true });
      });
      if (scene === 'menu')
        button('Developer · Demo', 'developer-button', () => this.showDeveloper());
    }
    if (scene === 'paused') {
      if (this.simulation?.stream?.exploration)
        button('Change Biome', 'change-biome-button', () => this.showBiomes());
      button('Save game', 'save-button', () => this.withSave(() => this.saves?.save()));
      button('Export save', 'export-button', () => this.exportSave());
    }

    button('Settings', 'settings-button', () => this.showSettings(scene));
    if (scene !== 'menu') button('Main Menu', 'main-menu-button', () => this.leaveWorld());
    this.panel.querySelector('button')?.focus();
  }
  onFrame(): void {
    this.explorationHud.update(this.game, this.simulation);
  }
  private leaveWorld(): void {
    this.game.pause();
    this.withSave(async () => {
      if (this.simulation?.stream) await this.saves?.save();
      this.game.returnToMenu();
    });
  }
  private returnToSpawn(): void {
    const stream = this.simulation?.stream;
    if (!stream?.exploration) return;
    this.game.pause();
    this.withSave(async () => {
      await this.simulation?.setGlobalPosition(stream.home.x, stream.home.y);
      this.game.resume();
    });
  }
  private showPlay(): void {
    this.closeDeveloper?.();
    this.closeDeveloper = undefined;
    this.panel.dataset.screen = 'play';
    const box = this.panel.firstElementChild as HTMLElement | null;
    const saves = this.saves;
    if (box && saves)
      this.withSave(() =>
        worldLibraryMenu(box, saves, this.settings.value.difficulty, () =>
          this.onSceneChanged('menu'),
        ),
      );
  }
  private showDeveloper(): void {
    this.closeDeveloper?.();
    this.panel.dataset.screen = 'developer';
    const box = this.panel.firstElementChild as HTMLElement | null;
    if (box)
      this.closeDeveloper = developerMenu(
        box,
        () => {
          this.closeDeveloper?.();
          this.showBiomes();
        },
        () => this.onSceneChanged('menu'),
      );
    if (box) {
      const b = document.createElement('button');
      b.textContent = 'Import exploration save';
      b.onclick = () => {
        this.saves?.developerContext();
        this.importSave();
      };
      box.append(b);
    }
  }
  private showBiomes(): void {
    if (this.game.currentScene === 'playing') this.game.pause();
    this.panel.hidden = false;
    this.panel.dataset.screen = 'biomes';
    const box = this.panel.firstElementChild as HTMLElement | null;
    if (!box) return;
    biomeChoices(
      box,
      (id) => this.withSave(() => this.exploreBiome(id)),
      () => {
        if (this.game.currentScene === 'menu') this.showDeveloper();
        else this.onSceneChanged('paused');
      },
    );
    for (const version of [15, 14])
      if (this.game.currentScene === 'menu' && this.saves?.exists(`walk-v${version}`)) {
        const previous = document.createElement('button');
        previous.textContent = `Resume previous landscape (v${version})`;
        previous.dataset.testid = `previous-landscape-v${version}`;
        previous.onclick = () => this.withSave(() => this.saves?.load(`walk-v${version}`));
        box.append(previous);
      }
  }
  private async exploreBiome(id: BiomeId): Promise<void> {
    this.saves?.developerContext();
    const menuEntry = this.game.currentScene === 'menu';
    const active = this.simulation?.stream;
    if (
      active?.exploration &&
      (!menuEntry || active.descriptor.generatorVersion === STREAM_GENERATOR_VERSION)
    ) {
      await this.game.changeBiome(id);
    } else {
      const currentSlot = `walk-v${STREAM_GENERATOR_VERSION}`;
      if (this.saves?.exists(currentSlot)) {
        await this.saves.load(currentSlot);
        await this.game.changeBiome(id);
      } else if (this.saves?.exists('biome-walk')) {
        await this.saves.load('biome-walk');
        if (this.simulation?.stream?.descriptor.generatorVersion === STREAM_GENERATOR_VERSION)
          await this.game.changeBiome(id);
        else {
          await this.saves.save(); // Atomically retain the previous version first.
          await this.game.startBiomeWalk(id);
        }
      } else await this.game.startBiomeWalk(id);
    }
    await this.saves?.save();
  }
  showCharacter(): void {
    if (!this.simulation || this.game.currentScene !== 'playing') return;
    this.game.pause();
    this.panel.dataset.screen = 'character';
    const box = this.panel.firstElementChild;
    if (!box) return;
    box.className = 'menu-panel action-panel';
    const render = () => {
      if (!this.simulation) return;
      box.replaceChildren();
      const stats = this.simulation.player.stats;
      const title = document.createElement('h1');
      title.textContent = `Level ${stats.level}`;
      box.append(title);
      const points = document.createElement('p');
      points.textContent = `Available stat points: ${stats.statPoints}`;
      box.append(points);
      const choices = [
        ['health', `Health ${stats.maxHealth} / 20`],
        ['damage', `Damage ${stats.baseDamage}`],
        ['mana', `Mana ${stats.maxMana}`],
        ['stamina', `Stamina ${stats.maxStamina}`],
      ] as const;
      for (const [stat, text] of choices) {
        const button = document.createElement('button');
        button.textContent = `${text}  +`;
        button.disabled = stats.statPoints === 0 || (stat === 'health' && stats.maxHealth >= 20);
        button.onclick = () => {
          this.simulation?.allocateStat(stat);
          render();
        };
        box.append(button);
      }
      const close = document.createElement('button');
      close.className = 'menu-button--primary';
      close.textContent = 'Resume';
      close.onclick = () => this.game.resume();
      box.append(close);
      close.focus();
    };
    render();
  }
  private withSave(action: () => void | Promise<void>): void {
    if (this.savePending) return;
    const failed = (error: unknown) => {
      const notice = document.createElement('p');
      notice.setAttribute('role', 'alert');
      notice.textContent = error instanceof Error ? error.message : 'Unable to access saved game';
      this.panel.firstElementChild?.append(notice);
    };
    try {
      const pending = action();
      if (pending instanceof Promise) {
        this.savePending = true;
        const buttons = [...this.panel.querySelectorAll('button')];
        for (const button of buttons) button.disabled = true;
        void pending.catch(failed).finally(() => {
          this.savePending = false;
          for (const button of buttons) button.disabled = false;
        });
      }
    } catch (error) {
      failed(error);
    }
  }
  private exportSave(): void {
    this.withSave(async () => {
      if (!this.saves) throw new Error('Save manager unavailable');
      const url = URL.createObjectURL(await this.saves.exportFile());
      const link = document.createElement('a');
      link.href = url;
      link.download = this.simulation?.stream ? 'forest-rpg-world.jsonl' : 'forest-rpg-save.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  private importSave(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,application/x-ndjson,.json,.jsonl';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file)
        this.withSave(async () => {
          if (file.name.endsWith('.jsonl')) await this.saves?.importArchive(file);
          else await this.saves?.import(await file.text());
        });
    };
    input.click();
  }

  private showSettings(scene: SceneState): void {
    this.closeSettings?.();
    this.closeSettings = settingsMenu({
      panel: this.panel,
      settings: this.settings,
      input: this.input,
      game: this.game,
      scene,
      applySettings: this.applySettings,
      onBack: (current) => this.onSceneChanged(current),
    });
  }
}
