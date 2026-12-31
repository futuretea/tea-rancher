import { controllerChain, eventEvidence, summarize, type Chain, type Events } from "../scope-evidence.js";
import { denied, IdentityError, scopeFailure, ScopeReader, type ScopePod, type ScopeRow } from "../scope-reader.js";
import type { HttpGetImpl } from "../rancher-http.js";
import type { OpenRanchPanelParams } from "./panel-host.js";
import type { PodInspectorState } from "./panel-state.js";
import { renderScope } from "./scope-render.js";
import { normalizeTheme, parseTerminalKey, type ParsedKey, type TuiThemeLike } from "./ui-kit.js";

type Anchor = Pick<ScopeRow, "uid" | "name">;
interface Filter {
  query: string;
  anchor?: Anchor;
}
const priorities = ["error", "warning", "pending", "terminating", "healthy", "succeeded"];

export class Directory implements Filter {
  rows: ScopeRow[] = [];
  query = "";
  editing?: Filter;
  alerts = false;
  anchor?: Anchor;
  loading = true;
  error?: string;
  readAt?: number;
  pageSize = 1;

  constructor(readonly ns?: string) {}

  selection() {
    const needle = this.query.toLowerCase();
    const rows = this.rows.filter((r) => (!this.alerts || ["error", "warning", "pending"].includes(r.health ?? "")) &&
      (!needle || `${r.name} ${r.nodeName} ${r.statusReason}`.toLowerCase().includes(needle)));
    const anchor = this.anchor;
    const index = anchor ? rows.findIndex((r) => r.uid === anchor.uid && r.name === anchor.name) : 0;
    return { rows, index, selected: rows[index] };
  }

  finish() {
    this.rows.sort((a, b) => priorities.indexOf(a.health ?? "") - priorities.indexOf(b.health ?? "") ||
      b.restarts - a.restarts || a.name.localeCompare(b.name));
    this.loading = false;
  }

  edit(key: ParsedKey) {
    if (key.kind === "esc" || key.kind === "enter") {
      if (key.kind === "esc") Object.assign(this, this.editing);
      this.editing = undefined;
      return;
    }
    if (key.kind === "ctrlU") this.query = "";
    else if (key.kind === "backspace") this.query = Array.from(this.query).slice(0, -1).join("");
    else if (key.kind === "paste" || key.kind === "char") this.query += key.value;
    else return;
    this.anchor = undefined;
  }
}

export interface Detail {
  ns: string;
  name: string;
  uid?: string;
  data?: ScopePod;
  inspector?: PodInspectorState;
  chain?: Chain;
  events?: Events;
  error?: string;
  logsShortError?: string;
  logAt?: number;
  scroll: number;
  maxScroll: number;
  pageSize: number;
}

function movement(key: ParsedKey, step: number): number {
  switch (key.kind) {
    case "up": return -1;
    case "down": return 1;
    case "pageUp": return -step;
    case "pageDown": return step;
    default: return 0;
  }
}

interface Terminal { requestRender(): void; terminal?: { rows?: number } }

class ScopePanel {
  readonly capturesViewportInput = true;
  private closed = false;
  private path: Directory[] = [];
  private detail?: Detail;
  private failure?: string;
  private round = new AbortController();
  private logRound?: AbortController;

  constructor(private reader: ScopeReader, private args: string[], private params: OpenRanchPanelParams,
              private tui: Terminal, private theme: TuiThemeLike, private done: (prompt: string | null) => void) {
    void this.connect();
  }

  private start(): AbortSignal {
    this.round.abort();
    this.round = new AbortController();
    return this.round.signal;
  }

  // A fresh signal identifies a single page instance and read, including A → B → A.
  private active(signal?: AbortSignal): boolean {
    if (this.closed || signal?.aborted) return false;
    if (this.params.isSessionValid?.() === false) {
      this.close();
      return false;
    }
    try {
      this.reader.check();
      return true;
    } catch (err) {
      this.close();
      this.params.ctx.ui.notify(scopeFailure(err), "warning");
      return false;
    }
  }

  private async connect() {
    const signal = this.start();
    this.failure = undefined;
    try {
      await this.reader.connect(signal);
    } catch (err) {
      if (!this.active(signal)) return;
      this.failure = scopeFailure(err);
      this.tui.requestRender();
      return;
    }
    if (!this.active(signal)) return;
    const [ns, pod] = this.args;
    if (ns && pod) void this.inspect(ns, pod);
    else void this.list(new Directory(ns));
    this.tui.requestRender();
  }

  private async list(page: Directory) {
    const signal = this.start();
    if (this.path.at(-1) !== page) this.path.push(page);
    page.anchor ??= page.selection().selected;
    page.rows = [];
    page.loading = true;
    page.error = undefined;
    page.readAt = undefined;
    try {
      await this.reader.list(page.ns, signal, (batch) => {
        if (!this.active(signal)) return;
        if (page.rows.length) page.anchor ??= page.selection().selected;
        for (const row of batch) page.rows.push(row);
        page.readAt = this.reader.now();
        this.tui.requestRender();
      });
      if (!this.active(signal)) return;
      page.finish();
    } catch (err) {
      if (!this.active(signal)) return;
      page.loading = false;
      page.error = scopeFailure(err, page.ns ? `list pods · ${page.ns}` : "list namespaces");
      if (denied(err)) {
        page.rows = [];
        page.anchor = undefined;
        page.readAt = undefined;
        if (page.editing) page.editing.anchor = undefined;
      }
    }
    this.tui.requestRender();
  }

  private async inspect(ns: string, name: string, uid?: string, logs = false, container?: string) {
    const signal = this.start();
    const page: Detail = { ns, name, uid, scroll: 0, maxScroll: 0, pageSize: 1 };
    this.detail = page;
    try {
      const data = await this.reader.pod(ns, name, signal, uid);
      if (!this.active(signal)) return;
      const { pod } = data;
      page.data = data;
      page.uid = data.uid;
      const saved = pod.containers.findIndex((c) => c.name === container);
      page.inspector = {
        kind: "pod", pod, view: "overview", previousLogs: false, logsLoading: false, logs: null,
        containerIndex: saved >= 0 ? saved : Math.max(0, pod.containers.findIndex((c) => !c.isInit)),
        logScroll: 0, logMaxScroll: 0, logPageSize: 1,
      };
      void controllerChain(this.reader, data, signal).then((chain) => {
        if (!this.active(signal)) return;
        page.chain = chain;
        this.tui.requestRender();
      });
      void eventEvidence(this.reader, data, signal).then((events) => {
        if (!this.active(signal)) return;
        page.events = events;
        this.tui.requestRender();
      });
      if (logs) void this.logs(page);
    } catch (err) {
      if (!this.active(signal)) return;
      page.error = scopeFailure(err, `get pod · ${ns}/${name}`);
      if (page.error.startsWith("404") || err instanceof IdentityError) {
        page.error += this.path.length ? " · 返回重选" : " · 请重新打开";
      }
    }
    this.tui.requestRender();
  }

  private async logs(page: Detail) {
    const inspector = page.inspector!;
    const container = inspector.pod.containers[inspector.containerIndex];
    if (!container) return;
    this.logRound?.abort();
    this.logRound = new AbortController();
    const { signal } = this.logRound;
    page.logAt = undefined;
    page.logsShortError = undefined;
    inspector.view = "logs";
    inspector.logs = null;
    inspector.logsError = undefined;
    inspector.logsLoading = true;
    inspector.logScroll = inspector.logMaxScroll = 0;
    try {
      const result = await this.reader.logs(page.data!, container.name, inspector.previousLogs, signal);
      if (!this.active(signal)) return;
      inspector.logs = result;
      page.logAt = this.reader.now();
    } catch (err) {
      if (!this.active(signal)) return;
      if (err instanceof IdentityError) {
        this.round.abort();
        this.detail = { ns: page.ns, name: page.name, uid: page.uid, error: scopeFailure(err), scroll: 0, maxScroll: 0, pageSize: 1 };
      } else {
        inspector.logsError = scopeFailure(err, `get pods/log · ${page.ns}/${page.name}`);
        page.logsShortError = scopeFailure(err);
      }
    }
    inspector.logsLoading = false;
    this.tui.requestRender();
  }

  private browse(page: Directory, key: ParsedKey, char: string) {
    if (page.editing) return page.edit(key);
    if (key.kind === "esc") {
      this.round.abort();
      this.path.pop();
      if (!this.path.length) this.close();
      return;
    }
    const { rows, selected, index } = page.selection();
    const delta = movement(key, page.pageSize);
    if (delta && rows.length) page.anchor = rows[Math.max(0, Math.min(rows.length - 1, index + delta))];
    else if (char === "/") {
      page.editing = { query: page.query, anchor: page.anchor ?? selected };
      page.query = "";
      page.anchor = undefined;
    } else if (char === "f" && page.ns) {
      page.alerts = !page.alerts;
      page.anchor = undefined;
    } else if (char === "r" && !page.loading) void this.list(page);
    else if (selected && (key.kind === "enter" || (page.ns && char === "g"))) {
      page.anchor = selected;
      if (page.loading) {
        page.loading = false;
        page.error = "已暂停";
      }
      if (page.ns) void this.inspect(page.ns, selected.name, selected.uid, char === "g");
      else void this.list(new Directory(selected.name));
    }
  }

  private detailKey(page: Detail, key: ParsedKey, char: string) {
    const i = page.inspector;
    if (i?.view === "logs" && (key.kind === "esc" || char === "l")) {
      this.logRound?.abort();
      i.view = "overview";
      i.logs = null;
      i.logsLoading = i.previousLogs = false;
      page.logsShortError = undefined;
    } else if (key.kind === "esc") {
      this.round.abort();
      this.detail = undefined;
      if (!this.path.length) this.close();
    } else if (char === "r" && page.error) void this.inspect(page.ns, page.name, page.uid);
    else if (i && page.data) {
      const containers = i.pod.containers;
      const name = containers[i.containerIndex]?.name;
      if (char === "a") {
        const logs = i.view === "logs" ? (i.logsLoading ? "加载中" : page.logsShortError ?? i.logsError ?? "已读取") : undefined;
        this.close(summarize(this.reader, page.data, name, page.chain, page.events, logs));
      } else if (char === "c" && containers.length > 1) {
        i.containerIndex = (i.containerIndex + 1) % containers.length;
        i.previousLogs = false;
        page.scroll = 0;
        if (i.view === "logs") void this.logs(page);
      } else if (i.view === "logs") {
        if (char === "p") {
          i.previousLogs = !i.previousLogs;
          void this.logs(page);
        } else if (char === "r" && !i.logsLoading) void this.logs(page);
        else i.logScroll = Math.max(0, Math.min(i.logMaxScroll, i.logScroll + movement(key, i.logPageSize)));
      } else if (char === "g" || char === "l") void this.logs(page);
      else if (char === "p" && containers.length > 0) {
        i.previousLogs = true;
        void this.logs(page);
      } else if (char === "r" && page.events && page.chain) void this.inspect(page.ns, page.name, page.uid, false, name);
      else page.scroll = Math.max(0, Math.min(page.maxScroll, page.scroll + movement(key, page.pageSize)));
    }
  }

  handleInput(data: string) {
    const key = parseTerminalKey(data);
    if (!key || !this.active()) return;
    const char = key.kind === "char" ? key.value : "";
    const page = this.path.at(-1);
    if (key.kind === "ctrlC") this.close();
    else if (this.detail) this.detailKey(this.detail, key, char);
    else if (page) this.browse(page, key, char);
    else if (key.kind === "esc") this.close();
    else if (char === "r" && this.failure) void this.connect();
    if (!this.closed) this.tui.requestRender();
  }

  invalidate() {}
  render(width: number): string[] {
    if (this.closed) return [];
    const hasParent = this.detail ? this.path.length > 0 : this.path.length > 1;
    return renderScope(this.reader, this.path.at(-1), this.detail, this.failure, this.args,
      width, this.tui.terminal?.rows ?? process.stdout.rows ?? 24, normalizeTheme(this.theme), hasParent);
  }

  close(prompt: string | null = null) {
    if (this.closed) return;
    this.closed = true;
    this.round.abort();
    this.logRound?.abort();
    this.detail = undefined;
    this.path = [];
    this.params.onRegisterCloser?.(null);
    this.done(prompt);
  }
}

export async function openScopePanel(params: OpenRanchPanelParams, args: string[], httpGet: HttpGetImpl | undefined,
                                     now: () => number): Promise<boolean> {
  const reader = new ScopeReader(params.service, httpGet, now);
  const { ctx, pi } = params;
  const prompt = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
    const panel = new ScopePanel(reader, args, params, tui, theme, done);
    params.onRegisterCloser?.(() => panel.close());
    return panel;
  });
  if (prompt && params.isSessionValid?.() !== false) {
    try {
      reader.check();
    } catch (err) {
      ctx.ui.notify(scopeFailure(err), "warning");
      return true;
    }
    if (ctx.isIdle?.() === false) pi.sendUserMessage(prompt, { deliverAs: "followUp" });
    else pi.sendUserMessage(prompt);
  }
  return true;
}
