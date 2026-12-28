import * as path from "node:path";
import * as vscode from "vscode";
import { explain, suggest, type AssistInput, type Sources, type Suggestion } from "../core/assist.ts";
import { moduleVersions, searchModules } from "../core/gallery.ts";
import { findModules, newestVersions } from "../core/generator.ts";
import type { HttpClient } from "../core/http.ts";
import { newestGit } from "../core/minGit.ts";
import { supportedNodes } from "../core/node.ts";
import { supportedPythons } from "../core/python.ts";
import { isModuleAllowed, isPowerShellAllowed, type CompanyRules } from "../core/rules.ts";
import { BASE } from "../core/profiles.ts";
import { systemModuleNames } from "../core/systemModules.ts";
import { baseText, profileOfFile } from "./diagnostics.ts";

const FILES: vscode.DocumentSelector = { scheme: "file", pattern: "**/winspace*.yaml" };
/** Long enough for a while of typing. This has nothing to do with spaces, they never use it. */
const REMEMBER_MS = 10 * 60 * 1000;

/** With this extension, entries of the schema would appear twice. */
const othersHelp = () => vscode.extensions.getExtension("redhat.vscode-yaml") !== undefined;

/** Answers of the network, each asked for only once in a while. Without an answer there are no suggestions. */
function createSources(http: HttpClient, rules: CompanyRules, log: (text: string) => void, project: string, answers: Map<string, { at: number; value: Promise<unknown> }>): Sources {
  const ask = async <T>(key: string, fallback: T, question: () => Promise<T>): Promise<T> => {
    let answer = answers.get(key) as { at: number; value: Promise<T> } | undefined;
    if (!answer || Date.now() - answer.at > REMEMBER_MS) {
      answer = { at: Date.now(), value: question() };
      answers.set(key, answer);
    }
    try {
      return await answer.value;
    } catch (e) {
      answers.delete(key);
      log(`No suggestions for ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return fallback;
    }
  };
  return {
    powershellVersions: () => ask("PowerShell", [], async () => [(await newestVersions(http, log)).powershell]).then((all) => all.filter((v) => isPowerShellAllowed(v, rules.current))),
    nodeVersions: () => ask("Node", [], () => supportedNodes(http)),
    pythonVersions: () => ask("Python", [], () => supportedPythons(http)),
    gitVersions: () => ask("Git", [], () => newestGit(http)),
    moduleVersions: (name) => ask(`versions of ${name.toLowerCase()}`, [], () => moduleVersions(http, name)),
    searchModules: (text) => ask(`modules like ${text.toLowerCase()}`, [], () => searchModules(http, text)).then((all) => all.filter((m) => isModuleAllowed(m.name, rules.current))),
    systemModules: systemModuleNames,
    manifests: async () => (await findModules(project)).map((m) => m.manifest),
  };
}

function toItem(s: Suggestion, index: number, range: vscode.Range, document: vscode.TextDocument): vscode.CompletionItem {
  const item = new vscode.CompletionItem({ label: s.label, ...(s.detail && { description: s.detail }) }, s.insert.includes("$0") ? vscode.CompletionItemKind.Property : vscode.CompletionItemKind.Value);
  // "a:" needs a space before its value
  const glued = range.start.character > 0 && document.getText(new vscode.Range(range.start.translate(0, -1), range.start)) === ":";
  const escaped = s.insert.replace(/[\\}]/g, "\\$&").replace(/\$(?!0)/g, "\\$");
  item.insertText = new vscode.SnippetString((glued ? " " : "") + escaped);
  item.range = range;
  item.sortText = String(index).padStart(4, "0");
  // VS Code compares with the text in the range, which can begin with a quotation mark
  const first = document.getText(range).charAt(0);
  item.filterText = (first === "\"" || first === "'" ? first : "") + s.label;
  if (s.documentation) item.documentation = new vscode.MarkdownString(s.documentation);
  // The next value can be chosen at once
  if (s.insert.includes("$0")) item.command = { command: "editor.action.triggerSuggest", title: "Suggest" };
  return item;
}

/** Suggestions and explanations in winspace.yaml and profiles, also without other extensions. */
export function registerAssist(http: HttpClient, rules: CompanyRules, log: (text: string) => void): vscode.Disposable {
  const answers = new Map<string, { at: number; value: Promise<unknown> }>();
  const inputOf = async (document: vscode.TextDocument, position: vscode.Position): Promise<{ input: AssistInput; sources: Sources } | undefined> => {
    const profile = profileOfFile(document.uri);
    if (profile === undefined) return undefined;
    const input = { text: document.getText(), line: position.line, column: position.character, ...(profile !== BASE && { base: await baseText(document.uri) }) };
    return { input, sources: createSources(http, rules, log, path.dirname(document.uri.fsPath), answers) };
  };
  return vscode.Disposable.from(
    vscode.languages.registerCompletionItemProvider(FILES, {
      provideCompletionItems: async (document, position, token) => {
        const at = await inputOf(document, position);
        const result = at && (await suggest(at.input, at.sources));
        if (!result || token.isCancellationRequested) return undefined;
        const { place, incomplete } = result;
        const range = new vscode.Range(position.line, place.start, position.line, place.end);
        const wanted = result.suggestions.filter((s) => !s.basic || !othersHelp());
        return new vscode.CompletionList(wanted.map((s, i) => toItem(s, i, range, document)), incomplete);
      },
    }, "\"", "'", "[", " ", ":"),
    vscode.languages.registerHoverProvider(FILES, {
      provideHover: async (document, position) => {
        const at = await inputOf(document, position);
        const result = at && (await explain(at.input, at.sources));
        if (!result || (result.basic && othersHelp())) return undefined;
        return new vscode.Hover(new vscode.MarkdownString(result.text), new vscode.Range(position.line, result.place.start, position.line, result.place.end));
      },
    }),
  );
}
