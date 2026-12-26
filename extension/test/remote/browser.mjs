// Controls Chrome or Edge through its debugging interface, without a further package.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import * as path from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, check, ms = 60_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`Timeout: ${what}${last ? ` (${last.message})` : ""}`);
}

const PROGRAMS = [
  process.env.BROWSER_PATH,
  ...["ProgramFiles", "ProgramFiles(x86)"].flatMap((v) => ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"].map((p) => path.join(process.env[v] ?? "", p))),
  "/usr/bin/google-chrome",
];

export async function startBrowser(profile, options = []) {
  const file = PROGRAMS.find((p) => p && existsSync(p));
  if (!file) throw new Error("no browser found");
  const child = spawn(file, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--window-size=1400,900", ...options, ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
  const port = await until("browser starts", async () => (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
  return {
    /** Opens a page. */
    async open(url) {
      const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
      return connect(target.webSocketDebuggerUrl);
    },
    /** Text of the first frame whose address fits and that contains the word. Views of extensions are frames in frames. */
    async frameText(address, word) {
      for (const t of await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) {
        if (t.type !== "iframe" || !address.test(t.url)) continue;
        const frame = await connect(t.webSocketDebuggerUrl);
        try {
          const text = await frame.evaluate("[document, ...[...document.querySelectorAll('iframe')].map((f) => f.contentDocument)].map((d) => d?.body?.innerText ?? '').join('\\n')");
          if (text.includes(word)) return text.trim();
        } finally {
          frame.disconnect();
        }
      }
      return undefined;
    },
    close: () => child.kill(),
  };
}

async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("no connection to the page"));
  });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error.message));
    else w?.resolve(m.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const KEYS = { Enter: 13, Escape: 27, F1: 112, ArrowDown: 40 };
  // Without a window the page would never have the focus
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
  const page = {
    evaluate,
    disconnect: () => socket.close(),
    text: () => evaluate("document.body.innerText"),
    type: (text) => send("Input.insertText", { text }),
    async press(key) {
      const base = { key, code: key, windowsVirtualKeyCode: KEYS[key] };
      await send("Input.dispatchKeyEvent", { type: key === "Enter" ? "keyDown" : "rawKeyDown", ...base, ...(key === "Enter" && { text: "\r" }) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    /** Clicks the visible element whose text fits, in the way of a mouse. */
    click: (selector, pattern) => until(`${selector} ${pattern}`, () => page.tryClick(selector, pattern)),
    async tryClick(selector, pattern) {
      const at = await evaluate(`(() => {
        const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${pattern}.test(x.innerText || x.getAttribute("aria-label") || "") && x.getClientRects().length > 0);
        if (!e) return undefined;
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      if (!at) return false;
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      return true;
    },
    /** Runs a command of the palette by its full name. */
    async command(name) {
      await until("command palette", async () => {
        await page.press("F1");
        await sleep(1000);
        return evaluate("Boolean(document.activeElement?.closest('.quick-input-widget'))");
      });
      await page.type(name);
      await until(name, () => evaluate(`document.querySelector('.quick-input-list .monaco-list-row.focused')?.innerText.includes(${JSON.stringify(name)})`));
      await page.press("Enter");
    },
    /** Closes the page as a user does; VS Code can say goodbye. */
    async close() {
      await send("Page.close").catch(() => undefined);
      socket.close();
    },
  };
  return page;
}
