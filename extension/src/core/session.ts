import { isDeepStrictEqual } from "node:util";
import type { Config } from "./config.ts";
import type { Prepared } from "./prepare.ts";
import type { Space } from "./space.ts";

export type SessionState =
  | { kind: "none" }
  | { kind: "creating"; step: string }
  | { kind: "ready" }
  /** Usable, but winspace.yaml has changed since. */
  | { kind: "outdated" }
  | { kind: "disposing" }
  | { kind: "failed"; error: Error };

/** The start was replaced by a later request or stopped by the user. Not an error to show. */
export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

/** The test matrix and the tasks do not concern the space of a session. */
export const forSpace = (config: Config): Config => ({ ...config, tasks: {}, powershell: { ...config.powershell, testMatrix: { dependencies: {} } } });

export type Prepare = (control: { signal: AbortSignal; onStep: (step: string) => void }) => Promise<Prepared>;

/**
 * The space of one project. Only one change runs at a time; a new request cancels a start
 * that is still running.
 */
export class Session {
  readonly #prepare: Prepare;
  readonly #onChange: (state: SessionState) => void;
  #state: SessionState = { kind: "none" };
  #prepared: Prepared | undefined;
  /** Spaces that may no longer be used and wait for their deletion. */
  readonly #retired: Space[] = [];
  /** winspace.yaml was saved while the space was being created. */
  #saved: { config: Config | undefined } | undefined;
  #control = new AbortController();
  #queue: Promise<unknown> = Promise.resolve();
  #starting: Promise<Prepared> | undefined;

  constructor(prepare: Prepare, onChange: (state: SessionState) => void = () => undefined) {
    this.#prepare = prepare;
    this.#onChange = onChange;
  }

  get state(): SessionState {
    return this.#state;
  }

  /** The current space, if it can be used. */
  get prepared(): Prepared | undefined {
    return this.#prepared;
  }

  /** Returns the space and creates it first if necessary. */
  start(): Promise<Prepared> {
    if (this.#starting) return this.#starting;
    if (this.#prepared) return Promise.resolve(this.#prepared);
    return this.#create();
  }

  /** Replaces the space with an empty one. */
  renew(): Promise<Prepared> {
    return this.#create();
  }

  /** Cancels a running start and deletes the space. */
  async stop(): Promise<void> {
    this.#control.abort(new CancelledError());
    this.#starting = undefined;
    this.#retire();
    await this.#enqueue(async () => {
      try {
        await this.#dispose();
      } finally {
        this.#set({ kind: "none" });
      }
    });
  }

  /** To be called with the new configuration after winspace.yaml was saved. */
  configChanged(config: Config | undefined): void {
    if (this.#starting) this.#saved = { config };
    if (!this.#prepared || this.#starting) return;
    const same = config !== undefined && isDeepStrictEqual(forSpace(config), forSpace(this.#prepared.config));
    if (same !== (this.#state.kind === "ready")) this.#set({ kind: same ? "ready" : "outdated" });
  }

  #create(): Promise<Prepared> {
    this.#control.abort(new CancelledError());
    const control = (this.#control = new AbortController());
    this.#retire();
    const starting = this.#enqueue(async () => {
      try {
        await this.#dispose();
        control.signal.throwIfAborted();
        this.#saved = undefined;
        this.#set({ kind: "creating", step: "Starting" });
        const prepared = await this.#prepare({
          signal: control.signal,
          onStep: (step) => {
            if (!control.signal.aborted) this.#set({ kind: "creating", step });
          },
        });
        if (control.signal.aborted) {
          await prepared.space.dispose();
          throw control.signal.reason;
        }
        this.#prepared = prepared;
        this.#set({ kind: "ready" });
        return prepared;
      } catch (e) {
        // A cancel can surface as another error, for example from a closed connection
        const cancelled = control.signal.aborted;
        const error = cancelled ? (control.signal.reason as Error) : e instanceof Error ? e : new Error(String(e));
        this.#set(cancelled ? { kind: "none" } : { kind: "failed", error });
        throw error;
      }
    }).finally(() => {
      if (this.#starting !== starting) return;
      this.#starting = undefined;
      if (this.#saved) this.configChanged(this.#saved.config);
    });
    return (this.#starting = starting);
  }

  /** Takes effect at once, so that nobody gets a space that is about to be deleted. */
  #retire(): void {
    if (this.#prepared) this.#retired.push(this.#prepared.space);
    this.#prepared = undefined;
  }

  async #dispose(): Promise<void> {
    if (this.#retired.length === 0) return;
    this.#set({ kind: "disposing" });
    await Promise.all(this.#retired.splice(0).map((space) => space.dispose()));
  }

  #enqueue<T>(action: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(action, action);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  #set(state: SessionState): void {
    this.#state = state;
    this.#onChange(state);
  }
}
