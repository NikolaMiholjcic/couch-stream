import type { GamePhase, GameState } from '@couch/shared';
import type { GameEntry } from './games';

/** How long a launched game may take to show up as running (Steam may update first). */
export const START_GRACE_MS = 180_000;
/** How long after "close" before laptops are offered "force close". */
export const CLOSE_GRACE_MS = 10_000;

export interface RunnerDeps {
  now(): number;
  /** Starts the game; rejects with a message for the player. */
  start(g: GameEntry): Promise<void>;
  /** Asks (or forces) programs in the game's folder to close; resolves with how many were asked. */
  close(g: GameEntry, force: boolean): Promise<number>;
}

export type RunnerResult = { ok: true; text?: string } | { ok: false; text: string };

/**
 * Which library game runs. Games with a watch folder are tracked by polling (`observe`); others count
 * as running from the moment they start until another game starts.
 */
export class GameRunner {
  private phase: GamePhase = 'idle';
  private id: string | null = null;
  private since = 0;
  private busy = false;

  constructor(
    private readonly deps: RunnerDeps,
    private readonly lookup: (id: string) => GameEntry | undefined,
  ) {}

  state(canLaunch: boolean): GameState {
    const g = this.id ? this.lookup(this.id) : undefined;
    if (this.phase === 'idle' || !g) return { phase: 'idle', id: null, tracked: false, canLaunch };
    return { phase: this.phase, id: g.id, tracked: g.watchDir !== null, canLaunch };
  }

  /** Seconds since the close request, for the "force close" offer. */
  closingFor(): number {
    return this.phase === 'closing' ? this.deps.now() - this.since : 0;
  }

  async launch(id: string): Promise<RunnerResult> {
    const g = this.lookup(id);
    if (!g) return { ok: false, text: 'That game is no longer in the library.' };
    if (this.busy) return { ok: false, text: 'Another game is being started. Try again in a moment.' };
    const cur = this.id ? this.lookup(this.id) : undefined;
    if (cur && this.phase !== 'idle') {
      if (cur.id === id && this.phase !== 'closing') return { ok: true, text: `${g.name} is already ${this.phase === 'starting' ? 'starting' : 'running'}.` };
      // A tracked game is known to be running: closing it first avoids two games fighting over the controllers.
      if (cur.watchDir !== null) return { ok: false, text: `${cur.name} is still running. Close it first.` };
    }
    this.busy = true;
    try {
      await this.deps.start(g);
    } catch (e) {
      return { ok: false, text: `${g.name} did not start: ${(e as Error).message}` };
    } finally {
      this.busy = false;
    }
    this.id = g.id;
    this.phase = g.watchDir ? 'starting' : 'running';
    this.since = this.deps.now();
    return { ok: true, text: `Starting ${g.name}…` };
  }

  async close(force: boolean): Promise<RunnerResult> {
    const g = this.id ? this.lookup(this.id) : undefined;
    if (!g || this.phase === 'idle') return { ok: false, text: 'No game is running.' };
    if (!g.watchDir) {
      // Cannot see or close it: just forget it, so a new game can be picked.
      this.setIdle();
      return { ok: true, text: `${g.name} is marked as closed. Pick the next game.` };
    }
    const asked = await this.deps.close(g, force);
    if (asked === 0 && !force) return { ok: false, text: `${g.name} has no window to close. Use Force close.` };
    if (this.phase !== 'closing') this.since = this.deps.now();
    this.phase = 'closing';
    return { ok: true, text: force ? `Ending ${g.name}…` : `Closing ${g.name}…` };
  }

  /** Forget the current game without touching it (the host's "mark as closed"). */
  clear(): void {
    this.setIdle();
  }

  /**
   * Latest poll: ids of library games with a program running in their folder. Returns true when the
   * state changed.
   */
  observe(running: ReadonlySet<string>): boolean {
    const before = `${this.phase}:${this.id}`;
    const cur = this.id ? this.lookup(this.id) : undefined;
    if (this.id && !cur) this.setIdle();
    if (cur?.watchDir) {
      if (running.has(cur.id)) {
        if (this.phase === 'starting') this.phase = 'running';
      } else if (this.phase === 'running' || this.phase === 'closing') {
        this.setIdle();
      } else if (this.phase === 'starting' && this.deps.now() - this.since > START_GRACE_MS) {
        this.setIdle();
      }
    }
    // A library game started some other way (from the desktop) also counts, when nothing else is current.
    if (this.phase === 'idle' || (cur && !cur.watchDir)) {
      const first = [...running][0];
      if (first && this.lookup(first)) {
        this.id = first;
        this.phase = 'running';
        this.since = this.deps.now();
      }
    }
    return `${this.phase}:${this.id}` !== before;
  }

  private setIdle(): void {
    this.phase = 'idle';
    this.id = null;
    this.since = this.deps.now();
  }
}
