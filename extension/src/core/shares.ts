import { errorCode } from "./removeTree.ts";

const HOST = /^[\\/]{2}([^\\/]+)/;

/** What the user can do if a folder on another computer cannot be read. Empty for local folders. */
export function shareHint(folder: string, error: unknown): string {
  const host = HOST.exec(folder)?.[1];
  if (host === undefined) return "";
  // A protection of VS Code. Only the user may decide which servers get the Windows login
  if (errorCode(error) === "ERR_UNC_HOST_NOT_ALLOWED") return ` VS Code blocks servers that are not allowed yet. If you trust "${host}", add it to the setting security.allowedUNCHosts and restart VS Code.`;
  // Windows does not take every login along, see P06
  return " Through Remote-SSH or a tunnel, a share can be missing although it works at the computer itself.";
}
