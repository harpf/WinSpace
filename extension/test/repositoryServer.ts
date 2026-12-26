import * as http from "node:http";
import type { AddressInfo } from "node:net";

/** name -> version -> content of the package */
export type Packages = Record<string, Record<string, Buffer>>;

/** A small repository that speaks both versions of NuGet, for tests. "asked" collects the paths of all requests
 * except those that are refused because "login" (user:token) is missing or wrong. */
export async function startRepository(packages: Packages, login?: string): Promise<{ v2: string; v3: string; asked: string[]; close: () => void }> {
  const asked: string[] = [];
  const find = (name: string) => Object.entries(packages).find(([n]) => n.toLowerCase() === decodeURIComponent(name).toLowerCase());
  let base = "";
  const server = http.createServer((q, r) => {
    const url = q.url ?? "";
    if (login !== undefined && q.headers.authorization !== `Basic ${Buffer.from(login).toString("base64")}`) return r.writeHead(401, { "www-authenticate": "Basic realm=\"test\"" }).end();
    asked.push(url);
    const id = /^\/nuget\/FindPackagesById\(\)\?id=%27(.+?)%27/.exec(url)?.[1] ?? /^\/nuget\/FindPackagesById\(\)\?id='(.+?)'/.exec(url)?.[1];
    if (id !== undefined) {
      const [name = "", versions = {}] = find(id) ?? [];
      // A relative place, as some servers answer
      return r.end(`<?xml version="1.0"?><feed>${Object.keys(versions).map((v) => `<entry><title>${name}</title><content type="application/zip" src="/files/${name}/${v}"/><m:properties><d:Version>${v}</d:Version></m:properties></entry>`).join("")}</feed>`);
    }
    if (url === "/v3/index.json") return r.end(JSON.stringify({ version: "3.0.0", resources: [{ "@id": `${base}/search`, "@type": "SearchQueryService" }, { "@id": `${base}/flat`, "@type": "PackageBaseAddress/3.0.0" }] }));
    const [, list] = /^\/flat\/([^/]+)\/index\.json$/.exec(url) ?? [];
    const [, flat, version] = /^\/flat\/([^/]+)\/([^/]+)\/[^/]+\.nupkg$/.exec(url) ?? /^\/(?:files|package)\/([^/]+)\/([^/]+)$/.exec(url) ?? [];
    const found = find(list ?? flat ?? "")?.[1];
    if (list !== undefined && found) return r.end(JSON.stringify({ versions: Object.keys(found) }));
    const content = found?.[version ?? ""];
    if (content) return r.end(content);
    r.writeHead(url.startsWith("/private") ? 401 : 404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { v2: `${base}/nuget/`, v3: `${base}/v3/index.json`, asked, close: () => server.close() };
}
