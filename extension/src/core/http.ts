import * as http from "node:http";
import * as https from "node:https";
import { WinSpaceError } from "./errors.ts";
import type { Logins } from "./logins.ts";

export interface HttpOptions {
  /** Hosts that may be reached without HTTPS, from the setting "winspace.allowHttpFor". */
  allowHttpFor?: string[];
  /** Ends a connection that delivers nothing for this time. */
  idleTimeoutMs?: number;
}

export interface HttpResponse {
  body: http.IncomingMessage;
  /** Size in bytes, if the server names it. */
  size: number | undefined;
}

/** Address that replaces another one. */
export interface Mirror {
  from: string;
  to: string;
  /** Added to everything below "to". */
  ending?: string;
}

/** Value of the header "Authorization" for an address. Undefined: none. */
export type Authorize = (url: URL) => string | undefined;

/** Failure that may be gone at the next attempt, for example a lost connection. */
export class TemporaryError extends WinSpaceError {}

/** The server wants to know who asks. */
export class LoginError extends WinSpaceError {}

/** The server knows nothing under this address. */
export class NotFoundError extends WinSpaceError {}

const MAX_REDIRECTS = 10;

/**
 * Loads files with the https module of Node, because VS Code adds its proxy settings
 * there. fetch does not have them in older versions.
 */
export class HttpClient {
  readonly #allowHttp: Set<string>;
  readonly #idleTimeoutMs: number;
  /** Addresses that a company replaces. There is no way back to the original one. */
  mirrors: Mirror[] = [];
  /** Addresses that a company does not allow, with the message for the user. */
  forbidden: { address: string; message: string }[] = [];

  constructor({ allowHttpFor = [], idleTimeoutMs = 60_000 }: HttpOptions = {}) {
    this.#allowHttp = new Set(allowHttpFor.map((h) => h.toLowerCase()));
    this.#idleTimeoutMs = idleTimeoutMs;
  }

  /** Asks for logins of repositories. Without it, a repository with a login cannot be used. */
  logins: Logins | undefined;

  /** Follows redirects. Resolves when the content starts; the caller reads "body". */
  async get(original: string, signal?: AbortSignal, authorize?: Authorize): Promise<HttpResponse> {
    const forbidden = this.forbidden.find((f) => original === f.address || original.startsWith(`${f.address}/`));
    if (forbidden) throw new WinSpaceError("BLOCKED_BY_COMPANY", forbidden.message);
    const address = this.#replace(original, "from", "to");
    let url = this.#check(address, address);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const body = await this.#request(url, i === 0 ? url.href : withoutQuery(url), signal, authorize?.(url));
      const status = body.statusCode ?? 0;
      if (status === 200) {
        const size = Number(body.headers["content-length"]);
        return { body, size: Number.isSafeInteger(size) && body.headers["content-length"] ? size : undefined };
      }
      body.destroy();
      if ([301, 302, 303, 307, 308].includes(status) && body.headers.location) {
        url = this.#check(new URL(body.headers.location, url).href, address);
        continue;
      }
      // 403 comes from some repositories if the login is missing or not sufficient, but also from proxies
      if (status === 401 || (status === 403 && authorize?.(url) !== undefined)) throw new LoginError("REPOSITORY_LOGIN", `${address} ${authorize?.(url) === undefined ? "asks for a login" : "has refused the login"}.`);
      const Type = status === 408 || status === 429 || status >= 500 ? TemporaryError : status === 404 ? NotFoundError : WinSpaceError;
      throw new Type("DOWNLOAD_FAILED", `${address} answered with HTTP ${status}${body.statusMessage ? ` ${body.statusMessage}` : ""}.`);
    }
    throw new WinSpaceError("DOWNLOAD_FAILED", `${address} redirects too often.`);
  }

  async getText(address: string, signal?: AbortSignal, authorize?: Authorize): Promise<string> {
    const { body } = await this.get(address, signal, authorize);
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of body) chunks.push(chunk as Buffer);
    } catch (e) {
      throw failure(address, e, signal);
    }
    return decodeText(Buffer.concat(chunks));
  }

  /** Public address of something that a mirror has named, for example the next page of a list. */
  publicAddress(address: string): string {
    return this.#replace(address, "to", "from");
  }

  #replace(address: string, from: "from" | "to", to: "from" | "to"): string {
    const mirror = this.mirrors.find((m) => address === m[from] || (address.startsWith(m[from]) && /^[/?]/.test(address.slice(m[from].length))));
    return mirror ? mirror[to] + address.slice(mirror[from].length) + (to === "to" ? mirror.ending ?? "" : "") : address;
  }

  #check(address: string, origin: string): URL {
    if (!URL.canParse(address)) throw new WinSpaceError("DOWNLOAD_FAILED", `"${address}" is not a web address.`);
    const url = new URL(address);
    if (url.protocol === "https:" || (url.protocol === "http:" && this.#allowHttp.has(url.hostname.toLowerCase()))) return url;
    const via = address === origin ? "" : ` (redirected from ${origin})`;
    throw new WinSpaceError("DOWNLOAD_FAILED", `${address === origin ? address : withoutQuery(url)}${via} does not use HTTPS. Hosts without HTTPS must be allowed in the setting "winspace.allowHttpFor".`);
  }

  #request(url: URL, shown: string, signal?: AbortSignal, authorization?: string): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const request = (url.protocol === "http:" ? http : https).get(url, { headers: { "user-agent": "WinSpace", ...(authorization !== undefined && { authorization }) }, ...(signal && { signal }) }, resolve);
      request.setTimeout(this.#idleTimeoutMs, () => request.destroy(new Error(`no data for ${this.#idleTimeoutMs / 1000} s`)));
      request.on("error", (e) => reject(failure(shown, e, signal)));
    });
  }
}

/** Places of redirects often contain a signature that gives access for some time. It must not reach the log. */
const withoutQuery = (url: URL): string => url.origin + url.pathname;

/** Turns an error of the connection into one for the user. A cancel stays a cancel. */
export function failure(address: string, cause: unknown, signal?: AbortSignal): Error {
  if (signal?.aborted) return signal.reason as Error;
  if (cause instanceof WinSpaceError) return cause;
  const reason = cause instanceof Error ? cause.message || (cause as NodeJS.ErrnoException).code : String(cause);
  return new TemporaryError("DOWNLOAD_FAILED", `${address} could not be loaded: ${reason}. Check the network and the proxy settings of VS Code.`, { cause });
}

/**
 * Reads UTF-8 and UTF-16. Checksum files of PowerShell releases occur in both, see P17 in
 * docs/problems.md.
 */
export function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString("utf16le");
  return data.toString("utf8").replace(/^\uFEFF/, "");
}
