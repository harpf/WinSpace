import { spawn } from "node:child_process";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { WinSpaceError, type ErrorCode } from "../core/errors.ts";
import { HttpClient } from "../core/http.ts";
import { Keeper } from "../core/kept.ts";
import { lockFile, readLock } from "../core/lock.ts";
import { prepareSpace, readConfig, type PrepareInput } from "../core/prepare.ts";
import { profileFile } from "../core/profiles.ts";
import { CompanyRules } from "../core/rules.ts";
import { forSpace } from "../core/session.ts";
import { cleanLeftovers } from "../core/space.ts";
import type { Options } from "./arguments.ts";
import { commandFor, json, loginsOf, rootOf, type Io } from "./main.ts";

/** First argument of the process in the background. Not a command for people. */
export const KEEP = "__keep";

interface Order {
  options: Options;
  /** Complete paths, because the background process has another current folder. */
  project: string;
  root: string;
}
type Message = { step: string } | { id: string } | { failed: { code?: ErrorCode; message: string; details?: string } };

/** Creates a space in a process of its own and returns as soon as it can be used. */
export async function start(options: Options, io: Io): Promise<number> {
  const order: Order = { options, project: path.resolve(io.cwd, options.project ?? ""), root: rootOf(options, io) };
  io.signal.throwIfAborted();
  // Its folder must not be the project, which could not be moved or deleted then
  const child = spawn(process.execPath, [io.self, KEEP], { cwd: path.parse(process.execPath).root, env: io.env ?? process.env, detached: true, windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"] });
  // The other process cancels as soon as the connection is closed before the space is ready
  const cancel = () => {
    if (child.connected) child.disconnect();
  };
  io.signal.addEventListener("abort", cancel, { once: true });
  try {
    const id = await new Promise<string>((resolve, reject) => {
      child.once("error", reject);
      child.once("disconnect", () => reject(io.signal.aborted ? (io.signal.reason as Error) : new Error("The process for the space has ended unexpectedly.")));
      child.on("message", (message: Message) => {
        if ("step" in message) {
          if (!options.quiet) io.err(`${message.step}\n`);
        } else if ("id" in message) resolve(message.id);
        else reject(message.failed.code ? new WinSpaceError(message.failed.code, message.failed.message, { ...(message.failed.details !== undefined && { details: message.failed.details }) }) : new Error(message.failed.message));
      });
      child.send(order, (e) => {
        if (e) reject(e);
      });
    });
    io.out(options.json ? json({ ok: true, id, project: order.project, profile: options.profile, idleMinutes: options.idle }) : `${id}\n`);
    return 0;
  } finally {
    io.signal.removeEventListener("abort", cancel);
    child.removeAllListeners("disconnect");
    cancel();
    child.unref();
  }
}

/** The process in the background. Returns when the space has ended. */
export async function keep(scripts: string, signal: AbortSignal): Promise<void> {
  const send = (message: Message) => {
    if (process.connected) process.send?.(message, undefined, undefined, () => undefined);
  };
  const { options, project, root } = await new Promise<Order>((resolve) => process.once("message", (m) => resolve(m as Order)));
  const abandoned = new AbortController();
  const abandon = () => abandoned.abort(new Error("Cancelled"));
  process.once("disconnect", abandon);
  const both = AbortSignal.any([signal, abandoned.signal]);
  try {
    const { profile } = options;
    const http = new HttpClient({ allowHttpFor: options.allowHttp });
    const rules = new CompanyRules(http);
    if (options.logins.length > 0) http.logins = await loginsOf(options, project, process.env);
    // Needed only now, and this process can run for a long time
    for (const { variable } of options.logins) Reflect.deleteProperty(process.env, variable);
    await cleanLeftovers(root);
    const input: PrepareInput = { project, profile, root, scripts, http, readRules: () => rules.read(), log: (step) => send({ step }), locked: options.locked };
    const prepared = await prepareSpace(input, { signal: both, onStep: (step) => send({ step: `${step} ...` }) });
    http.logins = undefined;
    // Test runs add entries for the matrix only, so these two parts tell whether something has changed
    const state = async () => {
      const [config, { tools, powershellModules }] = [forSpace(await readConfig(project, profile)), await readLock(project, profile)];
      return { config, tools, powershellModules };
    };
    const before = await state();
    const note = async () => {
      const now = await state().catch(() => undefined);
      return isDeepStrictEqual(now, before) ? undefined : `Note: ${profileFile(profile)} or ${lockFile(profile)} has changed. The space still has the state of its start.`;
    };
    if (both.aborted) {
      await prepared.space.dispose();
      return;
    }
    const keeper = await Keeper.open(prepared.space, { idleMinutes: options.idle, note, command: (request) => commandFor(prepared, input, request) });
    const end = () => void keeper.end();
    signal.addEventListener("abort", end, { once: true });
    process.off("disconnect", abandon);
    if (both.aborted) end();
    send({ id: prepared.space.id });
    await keeper.ended;
  } catch (e) {
    const { message } = e as Error;
    send({ failed: { ...(e instanceof WinSpaceError && { code: e.code, ...(e.details !== undefined && { details: e.details }) }), message } });
  }
}
