import type { Field, FormChange, FormPath, FormState, Origin, ToExtension, ToForm } from "../core/formTypes.ts";

/** The form for winspace.yaml and profiles. It keeps nothing: every change goes to the text, whose new state comes back. */

declare function acquireVsCodeApi(): { postMessage: (message: ToExtension) => void };

const vscode = acquireVsCodeApi();
const send = (message: ToExtension) => vscode.postMessage(message);
const root = document.getElementById("form") as HTMLElement;
const live = document.getElementById("live") as HTMLElement;

let state: FormState | undefined;
/** Refused input stays visible together with its message. */
const refused = new Map<string, { message: string; value: string | undefined }>();
const drafts = new Map<string, string>();
const keyOf = (path: FormPath) => path.join("/");

type Child = Node | string | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { attrs?: Record<string, string> } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  const { attrs = {}, ...rest } = props;
  Object.assign(element, rest);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.append(...children.filter((c): c is Node | string => c !== undefined && c !== false));
  return element;
}

function change(message: FormChange, draft?: string): void {
  const key = keyOf(message.path);
  refused.delete(key);
  if (draft === undefined) drafts.delete(key);
  else drafts.set(key, draft);
  send(message);
}

const button = (text: string, label: string, onclick: () => void, id: string) => h("button", { type: "button", id, onclick, attrs: { "aria-label": label } }, text);

/** An empty field of winspace.yaml needs no explanation. */
const shown = ({ value, origin }: Field<string>) => (origin === "base" && value === "" ? undefined : origin);

/** Message below a field and, in a profile, where its value comes from. */
function notes(path: FormPath, origin: Origin | undefined): HTMLElement[] {
  const key = keyOf(path);
  const error = refused.get(key);
  const result: HTMLElement[] = [];
  if (error) result.push(h("p", { className: "error", id: `${key}-error` }, error.message));
  if (state?.isProfile && origin === "base") result.push(h("p", { className: "hint" }, "From winspace.yaml"));
  if (state?.isProfile && (origin === "own" || origin === "removed")) {
    result.push(h("p", { className: "hint" }, origin === "own" ? "Different from winspace.yaml " : "Removed in this profile ", button("Reset", `Use ${path.at(-1) ?? ""} of winspace.yaml`, () => change({ op: "reset", path }), `${key}-reset`)));
  }
  return result;
}

function textInput(path: FormPath, value: string, extra: Partial<HTMLInputElement> & { attrs?: Record<string, string> } = {}): HTMLInputElement {
  const key = keyOf(path);
  const error = refused.get(key);
  const { attrs = {}, ...rest } = extra;
  const input = h("input", {
    type: "text", id: key, value: error?.value ?? value, spellcheck: false, ...rest,
    attrs: { ...attrs, ...(error && { "aria-invalid": "true", "aria-describedby": `${key}-error` }) },
  });
  input.addEventListener("change", () => {
    if (input.value !== value || error) change({ op: "set", path, value: input.value }, input.value);
  });
  return input;
}

const row = (label: string, control: HTMLElement, path: FormPath, help: string, origin?: Origin) =>
  h("div", { className: "row" }, h("label", { htmlFor: control.id }, label), h("p", { className: "help" }, help), control, ...notes(path, origin));

const section = (title: string, ...children: Child[]) => h("section", {}, h("h2", {}, title), ...children);

function shells({ value, origin }: Field<string[]>, sevens: string[]): HTMLElement {
  const path: FormPath = ["tools", "powershell"];
  const seven = value.find((v) => v !== "5.1") ?? "";
  const set = (five: boolean, version: string) => change({ op: "set", path, value: [...(five ? ["5.1"] : []), ...(version ? [version] : [])] });
  const five = h("input", { type: "checkbox", id: "five", checked: value.includes("5.1") });
  five.addEventListener("change", () => set(five.checked, seven));
  const select = h("select", { id: "seven" }, h("option", { value: "" }, "Not used"), ...sevens.map((v) => h("option", { value: v }, v)));
  select.value = seven;
  select.addEventListener("change", () => set(five.checked, select.value));
  return section("PowerShell versions",
    h("div", { className: "row" }, h("div", { className: "check" }, five, h("label", { htmlFor: "five" }, "Windows PowerShell 5.1"))),
    h("div", { className: "row" }, h("label", { htmlFor: "seven" }, "PowerShell 7"), select, ...notes(path, origin)));
}

function systemModules({ value, origin }: Field<"all" | string[]>, names: string[]): HTMLElement {
  const path: FormPath = ["powershell", "systemModules"];
  const list = value === "all" ? [] : value;
  const set = (wanted: "all" | string[]) => change({ op: "set", path, value: wanted });
  const select = h("select", { id: "system" }, h("option", { value: "all" }, "All"), h("option", { value: "list" }, "Only these"));
  select.value = value === "all" ? "all" : "list";
  select.addEventListener("change", () => set(select.value === "all" ? "all" : []));
  const name = h("input", { type: "text", id: "new-system", placeholder: "Name, for example Dism", spellcheck: false, attrs: { list: "system-names", "aria-label": "Name of the system module" } });
  const add = () => {
    const wanted = name.value.trim();
    if (wanted === "" || list.some((n) => n.toLowerCase() === wanted.toLowerCase())) return;
    name.value = "";
    set([...list, wanted]);
  };
  name.addEventListener("keydown", (e) => {
    if (e.key === "Enter") add();
  });
  return section("Modules of Windows and PowerShell",
    h("div", { className: "row" }, h("label", { htmlFor: "system" }, "Available"), h("p", { className: "help" }, "With \"Only these\", every other module is missing in the space, except three that PowerShell needs. Modules that others need must be named too."), select, ...notes(path, origin === "base" && value === "all" ? undefined : origin)),
    ...(value === "all" ? [] : [
      ...list.map((n) => h("div", { className: "pair" }, h("span", { className: "name" }, n), button("Remove", `Remove ${n}`, () => set(list.filter((x) => x !== n)), `system-${n}-remove`))),
      h("div", { className: "pair" }, name, button("Add", "Add system module", add, "add-system")),
      h("datalist", { id: "system-names" }, ...names.filter((n) => !list.includes(n)).map((n) => h("option", { value: n }))),
    ]));
}

function modules(list: FormState["modules"]): HTMLElement {
  return section("Modules",
    h("p", { className: "help" }, "Modules that every new space gets, in exactly these versions."),
    list.length > 0 && h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Module"), h("th", {}, "Version"), h("th", {}, h("span", { className: "sr" }, "Actions")))),
      h("tbody", {}, ...list.map((m) => {
        const path: FormPath = ["powershell", "dependencies", m.name];
        const key = keyOf(path);
        const error = refused.get(key);
        const where = [m.source && `from ${m.source}`, state?.isProfile && m.origin === "base" && "from winspace.yaml", m.origin === "removed" && "removed in this profile", m.before && `instead of ${m.before}`].filter(Boolean).join(", ");
        return h("tr", { className: m.origin === "removed" ? "removed" : "" },
          h("td", {}, h("span", { className: "name" }, m.name), where !== "" && h("p", { className: "hint" }, where), error && h("p", { className: "error" }, error.message)),
          h("td", {}, m.version),
          h("td", { className: "actions" },
            m.origin !== "removed" && button(m.folder ? "Update" : "Change", m.folder ? `Take the version of ${m.name} from its folder` : `Change the version of ${m.name}`, () => send({ op: "changeModule", name: m.name }), `${key}-change`),
            state?.isProfile && (m.origin === "removed" || m.before !== undefined) ? button("Reset", `Use ${m.name} as in winspace.yaml`, () => change({ op: "reset", path }), `${key}-reset`)
              : button("Remove", `Remove ${m.name}`, () => change({ op: "remove", path }), `${key}-remove`)));
      }))),
    button("Add module", "Add module", () => send({ op: "addModule" }), "add-module"), " ",
    button("Add from folder", "Add module from a folder", () => send({ op: "addFolder" }), "add-folder"));
}

/** Versions separated by commas. */
function versionList(path: FormPath, { value }: Field<string[]>, placeholder: string): HTMLInputElement {
  const key = keyOf(path);
  const text = value.join(", ");
  const error = refused.get(key);
  const input = h("input", { type: "text", id: key, value: error?.value ?? text, placeholder, spellcheck: false, attrs: error ? { "aria-invalid": "true", "aria-describedby": `${key}-error` } : {} });
  input.addEventListener("change", () => {
    if (input.value !== text || error) change({ op: "set", path, value: input.value.split(",").map((v) => v.trim().replace(/^"|"$/g, "")).filter(Boolean) }, input.value);
  });
  return input;
}

function matrix({ powershell, modules: list }: FormState["matrix"], { value: usual }: Field<string[]>): HTMLElement {
  const base: FormPath = ["powershell", "testMatrix"];
  // Nothing is set here and nothing in winspace.yaml either
  const from = ({ value, origin }: Field<string[]>) => (origin === "base" && value.length === 0 ? undefined : origin);
  const runs = [powershell.value.length > 0 ? powershell.value : usual, ...list.map((m) => m.versions.value).filter((v) => v.length > 0)].reduce((n, v) => n * v.length, 1);
  return section("Test matrix",
    h("p", { className: "help" }, `Tests can run with several versions, each combination in a space of its own. Separate versions with commas, leave fields empty for the usual version. Now: ${runs} test ${runs === 1 ? "run" : "runs"}.`),
    row("PowerShell", versionList([...base, "powershell"], powershell, usual.join(", ")), [...base, "powershell"], "Also several versions of PowerShell 7.", from(powershell)),
    ...list.map((m) => {
      const path: FormPath = [...base, "dependencies", m.name];
      return row(m.name, versionList(path, m.versions, "Usual version"), path, "", from(m.versions));
    }));
}

interface PairOptions {
  title: string;
  help: string;
  /** Group in the file. */
  group: FormPath;
  /** For names and messages, for example "variable". */
  noun: string;
  placeholder: string;
}

const REPOSITORIES: PairOptions = {
  title: "Repositories", group: ["powershell", "repositories"], noun: "repository", placeholder: "Web address, folder or share",
  help: "Other sources of modules beside the PowerShell Gallery. Web addresses of NuGet version 3 end in index.json. No logins here, the file is part of the project.",
};
const VARIABLES: PairOptions = {
  title: "Environment variables", group: ["env"], noun: "variable", placeholder: "Value",
  help: "${project} and ${space} are replaced by the folders. Do not enter passwords, the file is part of the project.",
};

/** A list of names with a value each. */
function pairs({ title, help, group, noun, placeholder }: PairOptions, list: FormState["env"]): HTMLElement {
  const [nameId, valueId, draft] = [`new-${noun}-name`, `new-${noun}-value`, `new ${keyOf(group)}`];
  const name = h("input", { type: "text", id: nameId, placeholder: "Name", spellcheck: false, value: drafts.get(nameId) ?? "", attrs: { "aria-label": `Name of the new ${noun}` } });
  const value = h("input", { type: "text", id: valueId, placeholder, spellcheck: false, value: drafts.get(valueId) ?? "", attrs: { "aria-label": `Value of the new ${noun}` } });
  for (const input of [name, value]) input.addEventListener("input", () => drafts.set(input.id, input.value));
  const message = refused.get(draft);
  const add = () => {
    const wanted = name.value.trim();
    const taken = list.some((v) => v.name.toLowerCase() === wanted.toLowerCase());
    if (wanted === "" || taken) {
      refused.set(draft, { message: taken ? `${wanted} already exists.` : "Enter a name first.", value: undefined });
      return render();
    }
    refused.delete(draft);
    adding = { path: [...group, wanted], draft, ids: [nameId, valueId] };
    send({ op: "set", path: adding.path, value: value.value });
  };
  for (const input of [name, value]) input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") add();
  });
  return section(title,
    h("p", { className: "help" }, help),
    ...list.map((v) => {
      const path: FormPath = [...group, v.name];
      const removed = v.origin === "removed";
      return h("div", { className: `pair${removed ? " removed" : ""}` },
        h("label", { htmlFor: keyOf(path) }, v.name),
        textInput(path, v.value, { disabled: removed }),
        !removed && button("Remove", `Remove ${v.name}`, () => change({ op: "remove", path }), `${keyOf(path)}-remove`),
        ...notes(path, v.origin));
    }),
    h("div", { className: "pair" }, name, value, button("Add", `Add ${noun}`, add, `add-${noun}`)),
    message && h("p", { className: "error" }, message.message));
}
/** Entry of a list that was just sent, to show an answer at the right place. */
let adding: { path: FormPath; draft: string; ids: [string, string] } | undefined;

function render(): void {
  if (!state) return;
  const focused = document.activeElement;
  const id = focused?.id ?? "";
  const typed = focused instanceof HTMLInputElement && focused.type === "text" ? { value: focused.value, start: focused.selectionStart, end: focused.selectionEnd, changed: focused.value !== focused.defaultValue } : undefined;
  const s = state;
  const list = h("datalist", { id: "manifests" }, ...s.manifests.map((m) => h("option", { value: m })));
  root.replaceChildren(
    h("header", {}, h("h1", {}, s.isProfile ? `Profile ${s.file.replace(/^winspace\.|\.yaml$/g, "")}` : s.name || "Project"),
      h("p", { className: "help" }, s.isProfile ? `${s.file} contains only what differs from winspace.yaml.` : `This form changes ${s.file}. Save with Ctrl+S.`),
      button("Open as text", "Open as text", () => send({ op: "openText" }), "open-text")),
    ...(s.broken !== undefined ? [h("div", { className: "box", attrs: { role: "alert" } }, h("strong", {}, "The form cannot be shown until the text is corrected."), h("p", {}, s.broken))] : [
      ...(s.problems.length > 0 ? [h("div", { className: "box" }, h("strong", {}, "The file has mistakes"), h("ul", {}, ...s.problems.map((p) => h("li", {}, `Line ${p.line + 1}: ${p.message}`))))] : []),
      ...(s.isProfile ? [] : [section("Project",
        row("Name", textInput(["name"], s.name), ["name"], "Letters, digits, dot, underscore and hyphen."),
        h("div", { className: "row" }, h("div", { className: "check" }, autostart(s.autostart), h("label", { htmlFor: "autostart" }, "Create the space when the project opens"))))]),
      shells(s.shells, s.sevens),
      section("Module of this project",
        row("Module", textInput(["powershell", "module"], s.module.value, { attrs: { list: "manifests" } }), ["powershell", "module"], "Path of the .psd1 or .psm1 file. Terminals load it. Empty: none.", shown(s.module)),
        row("Tests", textInput(["powershell", "tests"], s.tests.value), ["powershell", "tests"], "Folder with *.Tests.ps1 files. Empty: the whole project.", shown(s.tests)), list),
      systemModules(s.systemModules, s.systemNames),
      modules(s.modules),
      matrix(s.matrix, s.shells),
      pairs(REPOSITORIES, s.repositories),
      pairs(VARIABLES, s.env),
      ...(s.others.length > 0 ? [h("p", { className: "help" }, `Only visible in the text: ${s.others.join(", ")}`)] : []),
    ]));
  const again = id === "" ? null : document.getElementById(id);
  again?.focus();
  // What is being typed must not be lost when the text changes meanwhile
  if (typed?.changed && again instanceof HTMLInputElement) {
    again.value = typed.value;
    again.setSelectionRange(typed.start, typed.end);
  }
}

function autostart(value: boolean): HTMLInputElement {
  const box = h("input", { type: "checkbox", id: "autostart", checked: value });
  box.addEventListener("change", () => change({ op: "set", path: ["space", "autostart"], value: box.checked }));
  return box;
}

window.addEventListener("message", ({ data }: MessageEvent<ToForm>) => {
  if (data.type === "state") {
    state = data.state;
    const sent = adding;
    if (sent && (sent.path[0] === "env" ? state.env : state.repositories).some((v) => v.name === sent.path.at(-1))) {
      for (const id of sent.ids) drafts.delete(id);
      adding = undefined;
      // The fields are empty again for the next one
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      render();
      document.getElementById(sent.ids[0])?.focus();
      return;
    }
  } else {
    const draft = adding && keyOf(adding.path) === keyOf(data.path) ? adding.draft : undefined;
    refused.set(draft ?? keyOf(data.path), { message: data.message, value: drafts.get(keyOf(data.path)) });
    if (draft !== undefined) adding = undefined;
    live.textContent = data.message;
  }
  render();
});
send({ op: "ready" });
