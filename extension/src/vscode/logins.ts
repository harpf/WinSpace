import * as vscode from "vscode";
import { Logins, type Ask, type Login, type Vault } from "../core/logins.ts";

const KEY = "winspace.login:";
/** Only addresses. The secret storage cannot list its content in every version of VS Code. */
const LIST = "winspace.logins";

/** Logins in the secret storage of VS Code. */
export class LoginStorage implements Vault {
  readonly #context: vscode.ExtensionContext;
  readonly logins: Logins;

  constructor(context: vscode.ExtensionContext, ask: Ask = askInWindow) {
    this.#context = context;
    this.logins = new Logins(this, ask);
    // Another window has stored or deleted one
    context.subscriptions.push(context.secrets.onDidChange(({ key }) => {
      if (key.startsWith(KEY)) this.logins.forget(key.slice(KEY.length));
    }));
  }

  get addresses(): string[] {
    return this.#context.globalState.get<string[]>(LIST) ?? [];
  }

  async get(address: string): Promise<Login | undefined> {
    const text = await this.#context.secrets.get(KEY + address);
    return text === undefined ? undefined : (JSON.parse(text) as Login);
  }

  async store(address: string, login: Login): Promise<void> {
    await this.#context.secrets.store(KEY + address, JSON.stringify(login));
    await this.#context.globalState.update(LIST, [...new Set([...this.addresses, address])].sort());
  }

  async delete(address: string): Promise<void> {
    await this.#context.secrets.delete(KEY + address);
    await this.#context.globalState.update(LIST, this.addresses.filter((a) => a !== address));
    this.logins.forget(address);
  }

  /** Lets the user choose which ones to delete. */
  async deleteChosen(): Promise<void> {
    if (this.addresses.length === 0) return void vscode.window.showInformationMessage("WinSpace: no logins are stored.");
    const picked = await vscode.window.showQuickPick(this.addresses, { canPickMany: true, ignoreFocusOut: true, placeHolder: "Which logins should be deleted?" });
    for (const address of picked ?? []) await this.delete(address);
  }
}

/** Two fields, one after the other. The full address is always visible: a project of somebody else could name any. */
async function askInWindow({ name, address, rejected }: Parameters<Ask>[0], signal?: AbortSignal): Promise<Login | undefined> {
  const source = new vscode.CancellationTokenSource();
  const stop = () => source.cancel();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const title = `${rejected ? "Login refused, try again: " : "Login for "}${address}`;
    const user = await vscode.window.showInputBox({
      title, ignoreFocusOut: true,
      prompt: `${address}, named "${name}" in winspace.yaml, asks for a user name. Only continue if you know this address. Azure Artifacts accepts any text here.`,
      validateInput: (v) => (v.includes(":") ? "A user name cannot contain a colon." : v.trim() === "" ? "Enter a user name." : undefined),
    }, source.token);
    if (user === undefined) return undefined;
    const token = await vscode.window.showInputBox({
      title, ignoreFocusOut: true, password: true,
      prompt: "Token or password. It is kept in the secret storage of VS Code and sent only to this address.",
      validateInput: (v) => (v === "" ? "Enter a token." : undefined),
    }, source.token);
    return token === undefined ? undefined : { user: user.trim(), token: token.trim() };
  } finally {
    signal?.removeEventListener("abort", stop);
    source.dispose();
  }
}
