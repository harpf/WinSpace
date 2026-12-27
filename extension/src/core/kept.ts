import { randomBytes, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import type { Readable } from "node:stream";
import { isRunning, isSpaceName, realSubfolder } from "./delete.ts";
import { WinSpaceError, type ErrorCode } from "./errors.ts";
import { onEndRequest } from "./inventory.ts";
import { run, type Command } from "./processes.ts";
import type { Space } from "./space.ts";

/**
 * A space that serves several calls of the command line. A process in the background owns it, the
 * keeper. It starts every program itself, because its guard cannot take programs of other processes,
 * see P37 in docs/problems.md. A call sends its input through a named pipe and gets the output back.
 */

const FILE = "kept.json";
const MAX_MESSAGE = 64 * 1024 * 1024;

interface KeptFile {
  version: 1;
  pipe: string;
  /** Whoever can read the folder of the space may use it, nobody else. */
  secret: string;
  idleMinutes: number;
}

/** What a call wants to run. All paths are complete, because the keeper has another current folder. */
export interface KeptRequest {
  powershell?: string;
  /** Text or script for PowerShell, otherwise "program". */
  text?: string;
  script?: { file: string; args: string[] };
  program?: string[];
}

type Answer = { code: number } | { error: { code?: ErrorCode; message: string } } | { note: string };

// Frames in both directions: kind (1 byte), length (4 bytes), content
const JSON_TEXT = 1;
/** To the keeper: input, to the call: standard output. */
const DATA = 2;
/** To the keeper: end of the input, to the call: error output. */
const OTHER = 3;

function frame(kind: number, content: Buffer | object = Buffer.alloc(0)): Buffer {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(JSON.stringify(content));
  const head = Buffer.alloc(5);
  head[0] = kind;
  head.writeUInt32LE(body.length, 1);
  return Buffer.concat([head, body]);
}

/** Calls "onFrame" for every complete frame, however the pipe has cut them. */
export function readFrames(socket: Readable, onFrame: (kind: number, content: Buffer) => void): void {
  let parts: Buffer[] = [];
  let size = 0;
  let needed = 5;
  socket.on("data", (data: Buffer) => {
    parts.push(data);
    size += data.length;
    while (size >= needed) {
      const all = parts.length === 1 ? parts[0] ?? data : Buffer.concat(parts);
      const length = all.readUInt32LE(1);
      if (length > MAX_MESSAGE) {
        socket.destroy(new Error("The message is too long."));
        return;
      }
      parts = [all];
      needed = 5 + length;
      if (size < needed) return;
      const rest = all.subarray(needed);
      parts = [rest];
      size = rest.length;
      const content = all.subarray(5, needed);
      needed = 5;
      onFrame(all[0] ?? 0, content);
    }
  });
}

export interface KeeperOptions {
  idleMinutes: number;
  /** Rejects if the request does not fit the space. */
  command: (request: KeptRequest) => Promise<Command>;
  /** Hint for the error output of a call, for example that winspace.yaml has changed. */
  note?: () => Promise<string | undefined>;
  /** For tests. */
  msPerMinute?: number;
}

export class Keeper {
  /** Resolves when the space has ended. */
  readonly ended: Promise<void>;
  readonly #space: Space;
  readonly #options: KeeperOptions;
  readonly #server: net.Server;
  readonly #secret = randomBytes(32).toString("hex");
  readonly #calls = new Set<AbortController>();
  #resolve: () => void = () => undefined;
  #stopWaiting: () => void = () => undefined;
  #idle: NodeJS.Timeout | undefined;
  #ending = false;

  private constructor(space: Space, options: KeeperOptions) {
    this.#space = space;
    this.#options = options;
    this.ended = new Promise((resolve) => (this.#resolve = resolve));
    this.#server = net.createServer((socket) => this.#connected(socket));
  }

  /** Makes a space available for calls. The keeper ends it from now on. */
  static async open(space: Space, options: KeeperOptions): Promise<Keeper> {
    const keeper = new Keeper(space, options);
    // Nobody can guess the name and wait there in place of the keeper
    const name = `winspace-${randomBytes(16).toString("hex")}`;
    const pipe = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : path.join(tmpdir(), `${name}.sock`);
    await new Promise<void>((resolve, reject) => keeper.#server.once("error", reject).listen(pipe, resolve));
    keeper.#server.on("error", () => undefined);
    const file: KeptFile = { version: 1, pipe, secret: keeper.#secret, idleMinutes: options.idleMinutes };
    const target = path.join(space.paths.root, FILE);
    await fs.writeFile(`${target}.tmp`, JSON.stringify(file), { mode: 0o600 });
    await fs.rename(`${target}.tmp`, target);
    keeper.#stopWaiting = onEndRequest(space.paths.root, () => void keeper.end(), 300);
    keeper.#wait();
    return keeper;
  }

  /** Ends running calls and the space. */
  async end(): Promise<void> {
    if (this.#ending) return this.ended;
    this.#ending = true;
    clearTimeout(this.#idle);
    this.#stopWaiting();
    this.#server.close();
    for (const call of this.#calls) call.abort(new WinSpaceError("SPACE_NOT_FOUND", `The space ${this.#space.id} has ended.`));
    try {
      await this.#space.dispose();
    } finally {
      this.#resolve();
    }
  }

  #wait(): void {
    clearTimeout(this.#idle);
    if (this.#calls.size === 0 && !this.#ending) this.#idle = setTimeout(() => void this.end(), this.#options.idleMinutes * (this.#options.msPerMinute ?? 60_000));
  }

  /** The time of the file tells "winspace list" when the space was used last. */
  #used(): void {
    const now = new Date();
    if (!this.#ending) void fs.utimes(path.join(this.#space.paths.root, FILE), now, now).catch(() => undefined);
  }

  #connected(socket: net.Socket): void {
    const control = new AbortController();
    let started = false;
    const input = new Input();
    socket.on("error", () => undefined);
    socket.on("close", () => control.abort(new Error("The call has ended.")));
    // A connection that says nothing must not stay
    const silent = setTimeout(() => socket.destroy(), 10_000);
    readFrames(socket, (kind, content) => {
      if (started) {
        if (kind === DATA) input.write(content);
        else if (kind === OTHER) input.end();
        return;
      }
      clearTimeout(silent);
      started = true;
      const request = this.#check(kind, content);
      if (!request) return void socket.destroy();
      void this.#call(request, socket, input, control);
    });
    socket.on("close", () => clearTimeout(silent));
  }

  #check(kind: number, content: Buffer): KeptRequest | undefined {
    if (kind !== JSON_TEXT) return undefined;
    try {
      const { secret, request } = JSON.parse(content.toString("utf8")) as { secret?: unknown; request?: KeptRequest };
      const [given, own] = [Buffer.from(String(secret)), Buffer.from(this.#secret)];
      return given.length === own.length && timingSafeEqual(given, own) ? request : undefined;
    } catch {
      return undefined;
    }
  }

  async #call(request: KeptRequest, socket: net.Socket, input: Input, control: AbortController): Promise<void> {
    const answer = (a: Answer) => frame(JSON_TEXT, a);
    if (this.#ending) return void socket.destroy();
    this.#calls.add(control);
    clearTimeout(this.#idle);
    this.#used();
    try {
      const note = await this.#options.note?.();
      if (note !== undefined) socket.write(answer({ note }));
      const command = await this.#options.command(request);
      const { code } = await run(this.#space, command, {
        signal: control.signal,
        relay: {
          input: (stdin) => input.connect(stdin),
          // Waits while the call reads slowly, so that the output does not pile up here
          output: (stream, data) => (socket.write(frame(stream === "stdout" ? DATA : OTHER, data)) || socket.destroyed ? undefined : new Promise((resolve) => {
            const done = () => {
              socket.off("drain", done).off("close", done);
              resolve();
            };
            socket.on("drain", done).on("close", done);
          })),
        },
      });
      socket.end(answer({ code }));
    } catch (e) {
      const { message } = e as Error;
      socket.end(answer({ error: { ...(e instanceof WinSpaceError && { code: e.code }), message } }));
    } finally {
      this.#calls.delete(control);
      this.#used();
      this.#wait();
    }
  }
}

/** Input can arrive before the program has started. */
class Input {
  #waiting: Buffer[] = [];
  #ended = false;
  #target: NodeJS.WritableStream | undefined;

  write(data: Buffer): void {
    if (this.#target) this.#target.write(data);
    else this.#waiting.push(data);
  }

  end(): void {
    this.#ended = true;
    this.#target?.end();
  }

  connect(target: NodeJS.WritableStream): void {
    this.#target = target;
    for (const data of this.#waiting.splice(0)) target.write(data);
    if (this.#ended) target.end();
  }
}

export interface CallIo {
  /** Without it, the program gets an empty input. */
  stdin?: Readable;
  stdout: (data: Buffer) => void;
  stderr: (data: Buffer) => void;
  note: (text: string) => void;
  signal: AbortSignal;
}

const gone = (id: string) => new WinSpaceError("SPACE_NOT_FOUND", `There is no kept space ${id}. It has ended, or another program owns it. "winspace list" shows all of them.`);

async function readKept(root: string, id: string): Promise<KeptFile & { used: Date } | undefined> {
  if (!isSpaceName(id) || !isRunning(Number(id.split("-")[0]))) return undefined;
  const file = path.join(root, "spaces", id, FILE);
  try {
    const kept = JSON.parse(await fs.readFile(file, "utf8")) as KeptFile;
    return { ...kept, used: (await fs.stat(file)).mtime };
  } catch {
    return undefined;
  }
}

/** Runs something in a kept space and returns its exit code. */
export async function callKept(root: string, id: string, request: KeptRequest, { stdin, stdout, stderr, note, signal }: CallIo): Promise<number> {
  signal.throwIfAborted();
  const kept = await readKept(root, id);
  if (!kept) throw gone(id);
  const socket = net.connect(kept.pipe);
  const cancel = () => socket.destroy();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await new Promise<number>((resolve, reject) => {
      socket.on("error", () => reject(gone(id)));
      socket.on("close", () => reject(signal.aborted ? (signal.reason as Error) : new WinSpaceError("SPACE_NOT_FOUND", `The space ${id} ended during the call.`)));
      socket.on("connect", () => {
        socket.write(frame(JSON_TEXT, { secret: kept.secret, request }));
        if (!stdin) return void socket.write(frame(OTHER));
        stdin.on("data", (data: Buffer | string) => socket.write(frame(DATA, Buffer.from(data as string))));
        stdin.once("end", () => socket.write(frame(OTHER)));
        stdin.once("error", () => socket.write(frame(OTHER)));
      });
      readFrames(socket, (kind, content) => {
        if (kind === DATA) return stdout(content);
        if (kind === OTHER) return stderr(content);
        const answer = JSON.parse(content.toString("utf8")) as Answer;
        if ("note" in answer) note(answer.note);
        else if ("code" in answer) resolve(answer.code);
        else reject(answer.error.code ? new WinSpaceError(answer.error.code, answer.error.message) : new Error(answer.error.message));
      });
    });
  } finally {
    signal.removeEventListener("abort", cancel);
    socket.destroy();
    stdin?.pause();
  }
}

export interface KeptSpace {
  id: string;
  project: string;
  profile: string;
  created: string;
  lastUse: string;
  idleMinutes: number;
}

/** All kept spaces of this user, the one that was used last comes first. */
export async function listKept(root: string): Promise<KeptSpace[]> {
  const names = await realSubfolder(root, "spaces").then((folder) => fs.readdir(folder)).catch(() => []);
  const found = await Promise.all(names.map(async (id) => {
    const kept = await readKept(root, id);
    const info = kept && await fs.readFile(path.join(root, "spaces", id, "space.json"), "utf8").then((t) => JSON.parse(t) as { project: string; profile: string; created: string }, () => undefined);
    return kept && info ? [{ id, project: info.project, profile: info.profile, created: info.created, lastUse: kept.used.toISOString(), idleMinutes: kept.idleMinutes }] : [];
  }));
  return found.flat().sort((a, b) => b.lastUse.localeCompare(a.lastUse));
}

/** Whether calls can use this space. Spaces of VS Code must not be ended by the command line. */
export async function isKept(root: string, id: string): Promise<boolean> {
  return (await readKept(root, id)) !== undefined;
}
