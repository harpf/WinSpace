import { createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { WinSpaceError } from "./errors.ts";
import { decodeText } from "./http.ts";
import { parseProjectPath } from "./projectPath.ts";

export interface UnpackOptions {
  /** Folder inside the archive whose content is wanted. Default: everything. */
  root?: string;
  /** NuGet packages write special characters as %2B. */
  decodeNames?: boolean;
  /** Entries to leave out, by their name after "root" with "/". */
  skip?: (name: string) => boolean;
  signal?: AbortSignal;
  /** Protects the disk from archives made to fill it. */
  maxBytes?: number;
}

const WORKERS = 8;

/**
 * Unpacks a ZIP file into a new folder. All names are checked before the first file is
 * written. If writing fails, the folder stays incomplete; the caller deletes the space.
 */
export async function unpack(archive: string, target: string, options: UnpackOptions = {}): Promise<{ files: number }> {
  const { signal, maxBytes = 8 * 2 ** 30 } = options;
  const invalid = invalidArchive(archive);
  const zip = await openArchive(archive, invalid);
  try {
    const files: { entry: Entry; segments: string[] }[] = [];
    const seen = new Set<string>();
    const prefix = options.root ? `${options.root.replace(/\/+$/, "")}/` : "";
    let bytes = 0;
    for (const entry of await readEntries(zip, invalid)) {
      let name = entry.fileName;
      if (options.decodeNames) {
        try {
          name = decodeURIComponent(name);
        } catch (e) {
          throw invalid(`the name "${name}" is not valid`, e);
        }
      }
      if (name.endsWith("/")) continue;
      // The upper half holds the file type if the archive was made on Unix
      if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) throw invalid(`"${name}" is a link`);
      const parsed = parseProjectPath(name);
      if ("reason" in parsed) throw invalid(`the name "${name}" is not allowed, it ${parsed.reason}`);
      name = parsed.segments.join("/");
      if (!name.startsWith(prefix)) continue;
      name = name.slice(prefix.length);
      if (options.skip?.(name)) continue;
      // Windows would write both into the same file
      if (seen.has(name.toLowerCase())) throw invalid(`"${name}" occurs twice`);
      seen.add(name.toLowerCase());
      bytes += entry.uncompressedSize;
      if (bytes > maxBytes) throw invalid(`its content is larger than ${Math.round(maxBytes / 2 ** 20)} MB`);
      files.push({ entry, segments: name.split("/") });
    }
    if (files.length === 0) throw invalid(options.root ? `it has no folder "${options.root}"` : "it is empty");

    signal?.throwIfAborted();
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.mkdir(target); // fails if it exists, so nothing is mixed
    const folders = new Set(files.map((f) => path.join(target, ...f.segments.slice(0, -1))));
    for (const folder of folders) await fs.mkdir(folder, { recursive: true });

    const next = files[Symbol.iterator]();
    const failed = new AbortController();
    const stop = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal;
    const worker = async () => {
      // Each worker opens the file itself: a stream that is cancelled while it waits for another
      // one of the same reader ends in an error that nobody can catch, see P43 in docs/problems.md
      const own = await openArchive(archive, invalid);
      try {
        for (const { entry, segments } of next) {
          stop.throwIfAborted();
          const stream = await new Promise<Readable>((resolve, reject) => own.openReadStream(entry, (e, s) => (e ? reject(e) : resolve(s))));
          await pipeline(stream, createWriteStream(path.join(target, ...segments), { flags: "wx" }), { signal: stop });
        }
      } finally {
        own.close();
      }
    };
    const results = await Promise.allSettled(Array.from({ length: Math.min(WORKERS, files.length) }, () => worker().catch((e: unknown) => {
      if (!failed.signal.aborted) failed.abort(e);
      throw e;
    })));
    if (results.some((r) => r.status === "rejected")) {
      signal?.throwIfAborted();
      const e = failed.signal.reason as NodeJS.ErrnoException;
      // Errors of the disk have a system call, all others come from the archive
      throw e.syscall ? e : invalid(e.message, e);
    }
    return { files: files.length };
  } finally {
    zip.close();
  }
}

/** Reads a small text file from an archive without unpacking it. */
export async function readArchiveText(archive: string, matches: (name: string) => boolean, maxBytes = 2 ** 20): Promise<string | undefined> {
  const invalid = invalidArchive(archive);
  const zip = await openArchive(archive, invalid);
  try {
    const entry = (await readEntries(zip, invalid)).find((e) => matches(e.fileName));
    if (!entry) return undefined;
    if (entry.uncompressedSize > maxBytes) throw invalid(`"${entry.fileName}" is too large`);
    const stream = await new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (e, s) => (e ? reject(e) : resolve(s))));
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return decodeText(Buffer.concat(chunks));
  } finally {
    zip.close();
  }
}

type Invalid = (reason: string, cause?: unknown) => WinSpaceError;

function invalidArchive(archive: string): Invalid {
  return (reason, cause) => new WinSpaceError("ARCHIVE_INVALID", `${path.basename(archive)} cannot be used: ${reason}.`, { cause });
}

async function openArchive(archive: string, invalid: Invalid): Promise<ZipFile> {
  try {
    return await new Promise((resolve, reject) => yauzl.open(archive, { lazyEntries: true, autoClose: false }, (e, z) => (e ? reject(e) : resolve(z))));
  } catch (e) {
    throw invalid(`it is not a complete ZIP file (${(e as Error).message})`, e);
  }
}

function readEntries(zip: ZipFile, invalid: Invalid): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: Entry[] = [];
    zip.on("error", (e) => reject(invalid(e.message, e)));
    zip.on("end", () => resolve(entries));
    zip.on("entry", (entry) => {
      entries.push(entry);
      zip.readEntry();
    });
    zip.readEntry();
  });
}
