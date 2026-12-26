import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GALLERY, type Config } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import { feedPackages, isStable } from "./gallery.ts";
import { NotFoundError, type Authorize, type HttpClient, type HttpResponse } from "./http.ts";
import { errorCode } from "./removeTree.ts";
import { GALLERY_ADDRESS, kindOfRepository } from "./sources.ts";
import { compareVersions } from "./versions.ts";

/** Where packages come from: the PowerShell Gallery or an entry of "powershell.repositories". */

export interface PackagePlace {
  version: string;
  /** For the lock file: a web address or the path of a file. */
  url: string;
}

export interface Repository {
  name: string;
  /** As in winspace.yaml; the lock file contains it too. */
  address: string;
  /** For messages. */
  title: string;
  /** Place of one version, without one of the newest finished version. Undefined if it does not exist. */
  find(name: string, version: string | undefined, signal?: AbortSignal): Promise<PackagePlace | undefined>;
  /** Finished versions, newest first. */
  versions(name: string, signal?: AbortSignal): Promise<string[]>;
  /** False if a place in the lock file does not visibly belong to this repository. It is then asked again. */
  owns(url: string): boolean;
  /** Loads a place from the web, with a login if necessary. */
  open(url: string, signal?: AbortSignal): Promise<HttpResponse>;
  /** File on disk for a place. Undefined for web addresses. */
  fileOf(url: string): string | undefined;
}

type List = (name: string, signal?: AbortSignal) => Promise<PackagePlace[]>;

const plain = (version: string) => version.replace(/\+.*$/, "");
const sameHost = (a: string, b: string) => URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin;

/** Runs requests with the login of the repository. */
type WithLogin = <T>(action: (authorize?: Authorize) => Promise<T>, signal?: AbortSignal) => Promise<T>;

/** Everything that can be answered from a list of all versions. */
function fromList(list: List): Pick<Repository, "find" | "versions"> {
  const finished = async (name: string, signal?: AbortSignal) => (await list(name, signal)).filter((p) => isStable(name, p.version)).sort((a, b) => compareVersions(b.version, a.version));
  return {
    async find(name, version, signal) {
      if (version === undefined) return (await finished(name, signal))[0];
      return (await list(name, signal)).find((p) => compareVersions(p.version, version) === 0);
    },
    versions: async (name, signal) => [...new Set((await finished(name, signal)).map((p) => p.version))],
  };
}

/** Like NuGet.Server and the PowerShell Gallery. */
const listV2 = (address: string, http: HttpClient, login: WithLogin): List => async (name, signal) => (await login((authorize) => feedPackages(http, address, name, signal, authorize), signal)).filter((p) => p.url !== "");

/** Like Azure Artifacts, GitHub Packages and Artifactory. */
function listV3(address: string, http: HttpClient, login: WithLogin): List {
  let base: Promise<string> | undefined;
  const json = async (from: string, signal?: AbortSignal): Promise<Record<string, unknown>> => {
    try {
      const value = JSON.parse(await login((authorize) => http.getText(from, signal, authorize), signal)) as unknown;
      if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    throw new WinSpaceError("DOWNLOAD_FAILED", `${from} does not answer like a NuGet repository of version 3.`);
  };
  const findBase = async (signal?: AbortSignal): Promise<string> => {
    const { resources } = await json(address, signal).catch((e: unknown): never => {
      throw e instanceof NotFoundError ? new WinSpaceError("DOWNLOAD_FAILED", `There is no repository at ${address}. Check the address in winspace.yaml.`, { cause: e }) : e;
    });
    const found = (Array.isArray(resources) ? resources as { "@id"?: unknown; "@type"?: unknown }[] : []).find((r) => String(r["@type"]).startsWith("PackageBaseAddress/"))?.["@id"];
    if (typeof found !== "string") throw new WinSpaceError("DOWNLOAD_FAILED", `${address} does not offer packages for download (PackageBaseAddress is missing).`);
    return found.replace(/\/*$/, "/");
  };
  return async (name, signal) => {
    // A failed question must not stay the answer
    const at = await (base ??= findBase(signal).catch((e: unknown) => {
      base = undefined;
      throw e;
    }));
    const id = encodeURIComponent(name.toLowerCase());
    const { versions } = await json(`${at}${id}/index.json`, signal);
    return (Array.isArray(versions) ? versions : []).filter((v) => typeof v === "string").map((v) => {
      const lower = encodeURIComponent(plain(v).toLowerCase());
      return { version: plain(v), url: `${at}${id}/${lower}/${id}.${lower}.nupkg` };
    });
  };
}

/** A folder with <name>.<version>.nupkg, or with the subfolders <name>\<version> of NuGet. */
function listFolder(folder: string, address: string): List {
  const read = async (sub: string, optional: boolean): Promise<string[]> => {
    try {
      return await fs.readdir(path.join(folder, sub));
    } catch (e) {
      if (optional && ["ENOENT", "ENOTDIR"].includes(errorCode(e) ?? "")) return [];
      const hint = /^[\\/]{2}/.test(folder) ? " Through Remote-SSH or a tunnel, a share can be missing although it works at the computer itself." : "";
      throw new WinSpaceError("DOWNLOAD_FAILED", `The repository ${folder} cannot be read (${errorCode(e) ?? String(e)}).${hint}`, { cause: e });
    }
  };
  const separator = address.includes("/") ? "/" : "\\";
  const place = (version: string, ...parts: string[]): PackagePlace => ({ version, url: [address.replace(/[\\/]+$/, ""), ...parts].join(separator) });
  return async (name) => {
    const escaped = name.replace(/[.\-]/g, "\\$&");
    // The name of another module can begin with this one: only a version may follow
    const file = new RegExp(`^${escaped}\\.(\\d+(?:\\.\\d+){1,3}(?:-[A-Za-z0-9.-]+)?)\\.nupkg$`, "i");
    const top = await read("", false);
    const found = top.flatMap((f) => {
      const version = file.exec(f)?.[1];
      return version === undefined ? [] : [place(version, f)];
    });
    const own = top.find((f) => f.toLowerCase() === name.toLowerCase());
    for (const version of own === undefined ? [] : await read(own, true)) {
      const inner = (await read(path.join(own ?? "", version), true)).find((f) => file.test(f));
      if (inner !== undefined) found.push(place(file.exec(inner)?.[1] ?? version, own ?? "", version, inner));
    }
    return found;
  };
}

export function openRepository(name: string, address: string, { http, project }: { http: HttpClient; project: string }): Repository {
  const kind = kindOfRepository(address);
  const base = address.replace(/[\\/]+$/, "");
  const common = { name, address, title: `the repository ${name} (${address})` };
  if (kind !== "folder") {
    const login: WithLogin = (action, signal) => (http.logins ? http.logins.run(name, address, action, signal) : action());
    return {
      ...common, ...fromList(kind === "v3" ? listV3(address, http, login) : listV2(base, http, login)), owns: (url) => sameHost(url, address), fileOf: () => undefined,
      open: (url, signal) => login((authorize) => http.get(url, signal, authorize), signal),
    };
  }
  const folder = path.resolve(project, address);
  return {
    ...common, ...fromList(listFolder(folder, address)),
    open: (url) => Promise.reject(new Error(`${url} is a file`)),
    // Nothing above the folder, whatever the lock file says
    owns: (url) => url.startsWith(base) && /^[\\/]/.test(url.slice(base.length)) && !url.slice(base.length).split(/[\\/]/).includes(".."),
    fileOf: (url) => path.join(folder, ...url.slice(base.length).split(/[\\/]/)),
  };
}

/** The PowerShell Gallery names the place of a package without being asked. */
export function openGallery(http: HttpClient, address = GALLERY_ADDRESS): Repository {
  const place = (name: string, version?: string) => `${address}/package/${encodeURIComponent(name)}${version === undefined ? "" : `/${version}`}`;
  return {
    name: GALLERY, address, title: "the PowerShell Gallery",
    find: (name, version) => Promise.resolve({ version: version ?? "", url: place(name, version) }),
    versions: fromList(listV2(address, http, (action) => action())).versions,
    open: (url, signal) => http.get(url, signal),
    owns: (url) => url.startsWith(`${address}/package/`),
    fileOf: () => undefined,
  };
}

/** All repositories of a configuration by name. */
export function repositoriesOf(config: Pick<Config, "powershell">, options: { http: HttpClient; project: string; galleryAddress?: string }): Map<string, Repository> {
  return new Map([
    [GALLERY, openGallery(options.http, options.galleryAddress)],
    ...Object.entries(config.powershell.repositories).map(([name, address]): [string, Repository] => [name, openRepository(name, address, options)]),
  ]);
}
