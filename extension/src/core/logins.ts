import { WinSpaceError } from "./errors.ts";
import { LoginError, type Authorize } from "./http.ts";

/**
 * Logins for repositories. A login belongs to exactly one address of winspace.yaml. It is sent
 * only to the host of this address and only through HTTPS, and it never reaches a space, a
 * file or the log.
 */

export interface Login {
  user: string;
  token: string;
}

/** Where logins stay, in VS Code its secret storage. */
export interface Vault {
  get(address: string): Promise<Login | undefined>;
  store(address: string, login: Login): Promise<void>;
}

export interface Question {
  /** Name in winspace.yaml. */
  name: string;
  address: string;
  /** The last login was refused. */
  rejected: boolean;
}

/** Undefined if the user cancels. */
export type Ask = (question: Question, signal?: AbortSignal) => Promise<Login | undefined>;

const LOCAL = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Header for requests to the host of the repository, nothing for all others, for example after a redirect. */
export function authorizeFor(address: string, { user, token }: Login): Authorize {
  const { origin } = new URL(address);
  return (url) => (url.origin === origin ? `Basic ${Buffer.from(`${user}:${token}`).toString("base64")}` : undefined);
}

interface State {
  login: Login | undefined;
  stored: boolean;
  /** Counts how often the user has cancelled. */
  cancelled: number;
  asking: Promise<Login | undefined> | undefined;
}

export class Logins {
  readonly #vault: Vault;
  readonly #ask: Ask;
  readonly #states = new Map<string, Promise<State>>();

  constructor(vault: Vault, ask: Ask) {
    this.#vault = vault;
    this.#ask = ask;
  }

  /** Forgets what is in memory, for example after the user has deleted a login. */
  forget(address: string): void {
    this.#states.delete(address);
  }

  /** Runs requests to a repository, with a login if it wants one. */
  async run<T>(name: string, address: string, action: (authorize?: Authorize) => Promise<T>, signal?: AbortSignal): Promise<T> {
    let loading = this.#states.get(address);
    if (!loading) {
      loading = this.#vault.get(address).then((login) => ({ login, stored: login !== undefined, cancelled: 0, asking: undefined }));
      this.#states.set(address, loading);
      // An unreadable storage must not stay the answer
      loading.catch(() => this.#states.delete(address));
    }
    const state = await loading;
    const { cancelled } = state;
    for (;;) {
      const used = state.login;
      try {
        // A stored login is sent at once; others only after the repository has asked for one
        const result = await action(used && this.#authorize(address, used));
        if (used && !state.stored && state.login === used) {
          state.stored = true;
          await this.#vault.store(address, used);
        }
        return result;
      } catch (e) {
        if (!(e instanceof LoginError)) throw e;
        // Another request has asked in the meantime
        if (state.login !== used) continue;
        const stop = (text: string) => new WinSpaceError("REPOSITORY_LOGIN", `The repository ${name} (${address}) ${text}`, { cause: e });
        if (!isSafe(address)) throw stop("asks for a login, but its address does not use HTTPS. WinSpace does not send logins without encryption.");
        if (state.cancelled !== cancelled) throw stop("needs a login. Renew the space to enter it.");
        state.asking ??= this.#ask({ name, address, rejected: used !== undefined }, signal).finally(() => (state.asking = undefined));
        const answer = await state.asking;
        signal?.throwIfAborted();
        if (!answer) {
          state.cancelled++;
          throw stop(used ? "has refused the login. Renew the space to enter another one, or delete the stored one with \"WinSpace: Delete Stored Login\"." : "needs a login. Renew the space to enter it.");
        }
        [state.login, state.stored] = [answer, false];
      }
    }
  }

  #authorize(address: string, login: Login): Authorize | undefined {
    return isSafe(address) ? authorizeFor(address, login) : undefined;
  }
}

function isSafe(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return protocol === "https:" || LOCAL.has(hostname);
}
