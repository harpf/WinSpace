import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { deleteArchive } from "./delete.ts";
import { WinSpaceError } from "./errors.ts";
import { failure, TemporaryError, type HttpClient, type HttpResponse } from "./http.ts";
import { kindOf, whileBusy } from "./removeTree.ts";

export interface Artifact {
  url: string;
  /** File that is copied instead of loading "url". */
  source?: string;
  /** Loads "url" in another way than without a login. */
  open?: (url: string, signal?: AbortSignal) => Promise<HttpResponse>;
  /** SHA-256 from the lock file or the publisher. */
  sha256?: string;
}

export interface StoredArchive {
  file: string;
  sha256: string;
  /** False if the file was already there. */
  downloaded: boolean;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (received: number, size: number | undefined) => void;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function isSha256(value: string): boolean {
  return SHA256.test(value);
}

/**
 * Keeps verified archives in "archives", named after their checksum. A file under its
 * final name is always complete.
 */
export class Store {
  readonly #root: string;
  readonly #http: HttpClient;
  readonly #retryDelaysMs: number[];
  /** Downloads that run now, so that the same file is not loaded twice. */
  readonly #running = new Map<string, Promise<StoredArchive>>();

  constructor(root: string, http: HttpClient, retryDelaysMs: number[] = [1000, 4000]) {
    this.#root = root;
    this.#http = http;
    this.#retryDelaysMs = retryDelaysMs;
  }

  /**
   * Returns the archive, from disk if possible. The checksum is calculated every time,
   * also for a file on disk.
   */
  async get(artifact: Artifact, options: DownloadOptions = {}): Promise<StoredArchive> {
    const expected = artifact.sha256?.toLowerCase();
    if (expected !== undefined && !isSha256(expected)) throw new WinSpaceError("CHECKSUM_MISMATCH", `The checksum "${artifact.sha256}" of ${artifact.url} is not a SHA-256 value.`);
    options.signal?.throwIfAborted();
    // A shared download must not end because one of two callers cancels
    if (options.signal) return this.#load(artifact, expected, options);
    const key = `${expected ?? ""} ${artifact.url}`;
    let running = this.#running.get(key);
    if (!running) {
      running = this.#load(artifact, expected, options).finally(() => this.#running.delete(key));
      this.#running.set(key, running);
    }
    return running;
  }

  async #load(artifact: Artifact, expected: string | undefined, options: DownloadOptions): Promise<StoredArchive> {
    const folder = path.join(this.#root, "archives");
    await fs.mkdir(folder, { recursive: true });
    if (expected !== undefined) {
      const file = path.join(folder, `${expected}.zip`);
      if ((await kindOf(file)) === "file") {
        if ((await hashFile(file, options.signal)) === expected) return { file, sha256: expected, downloaded: false };
        // Damaged on disk: load it again
        await deleteArchive(this.#root, path.basename(file));
      }
    }
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#download(folder, artifact, expected, options);
      } catch (e) {
        const delay = this.#retryDelaysMs[attempt];
        if (!(e instanceof TemporaryError) || delay === undefined) throw e;
        await sleep(delay, options.signal);
      }
    }
  }

  async #download(folder: string, { url, source, open }: Artifact, expected: string | undefined, { signal, onProgress }: DownloadOptions): Promise<StoredArchive> {
    const part = `${process.pid}-${randomBytes(4).toString("hex")}.part`;
    try {
      const { body, size } = source !== undefined ? await openFile(source) : open ? await open(url, signal) : await this.#http.get(url, signal);
      const hash = createHash("sha256");
      let received = 0;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          received += chunk.length;
          onProgress?.(received, size);
          done(null, chunk);
        },
      });
      try {
        await pipeline(body, count, createWriteStream(path.join(folder, part), { flags: "wx" }), signal ? { signal } : {});
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? "";
        // Problems of the disk do not get better by loading again
        if (!signal?.aborted && ["ENOSPC", "EACCES", "EPERM", "EROFS", "ENOENT"].includes(code)) {
          throw new WinSpaceError("DOWNLOAD_FAILED", `${url} could not be saved in ${folder}: ${(e as Error).message}`, { cause: e });
        }
        throw failure(url, e, signal);
      }
      if (size !== undefined && received !== size) throw new TemporaryError("DOWNLOAD_FAILED", `${url} ended after ${received} of ${size} bytes.`);

      const sha256 = hash.digest("hex");
      if (expected !== undefined && sha256 !== expected) {
        throw new WinSpaceError("CHECKSUM_MISMATCH", `${url} has changed. Expected SHA-256 ${expected}, received ${sha256}. The file was deleted. Do not continue until the reason is known.`);
      }
      const file = path.join(folder, `${sha256}.zip`);
      await whileBusy(async () => {
        try {
          await fs.rename(path.join(folder, part), file);
        } catch (e) {
          // Another window was faster and already uses the same file
          if ((await kindOf(file)) !== "file" || (await hashFile(file)) !== sha256) throw e;
        }
      });
      return { file, sha256, downloaded: true };
    } finally {
      await deleteArchive(this.#root, part);
    }
  }
}

async function openFile(source: string): Promise<{ body: Readable; size: number }> {
  try {
    const file = await fs.open(source);
    return { body: file.createReadStream(), size: (await file.stat()).size };
  } catch (e) {
    throw new WinSpaceError("DOWNLOAD_FAILED", `${source} cannot be read: ${(e as Error).message}`, { cause: e });
  }
}

export async function hashFile(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash, signal ? { signal } : {});
  return hash.digest("hex");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
