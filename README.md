# `@futuretea/tea-rancher`

English | [简体中文](./README.zh-CN.md)

> **Language Scope**: CLI command notifications, interactive TUI panel labels/shortcuts, and `a` AI handoff prompts are currently **Simplified Chinese**. Rancher/Kubernetes identifiers, resource statuses/reasons, and container log lines appear verbatim.

Strictly read-only Rancher multi-cluster **Pixel Ranch** extension for [`@futuretea/tea`](https://github.com/futuretea/tea) and Pi.

Turns your Rancher clusters into a live UTF-8 half-block (`▀▄█`) 24-bit TrueColor pixel farm right inside the terminal—zero browser dependencies, direct Norman (`/v3`) + Kubernetes proxy (`/k8s/clusters/<id>`) REST client, built-in 3-cluster Demo Ranch, pod logs/events inspector, below-editor mini-ranch dock bar, and 1-key AI diagnosis handoff.

## Prerequisites

- **Node.js `>= 22.19.0`**
- **`@futuretea/tea`** or standalone **Pi** CLI
- A **24-bit TrueColor** terminal (`>= 80` columns recommended; layout adapts down to 40 columns and narrow `tmux` panes)

## Pixel Ranch Metaphor

- **Cluster** → A pasture with live **weather** (☀ Sunny when healthy, ⛅ Cloudy when elevated, ⛈ Stormy with lightning when nodes are `NotReady` or pods error) + red barn & spinning windmill.
- **Node** → Wooden-fenced **paddock** whose grass color shifts from emerald (`calm`) to chartreuse (`busy`), amber (`hot`), or stone gray (`offline` / `NotReady`). Unscheduled `Pending` pods appear in a dedicated blue **Incubator** paddock.
- **Pod / Workload** → Animated pixel sprites:
  - 🐄 **Cow** — Deployment / ReplicaSet
  - 🐃 **Bull** — StatefulSet
  - 🐕 **Sheepdog** — DaemonSet
  - 🐑 **Sheep** — Job / CronJob / Standalone
  - 🌾 **Hay bale** — Completed / Succeeded
  - 🥚 **Glowing egg** — Pending / ContainerCreating
  - 🚨 **Smoking/flushed animal** — CrashLoopBackOff / OOMKilled / Error

## Strict Read-Only & Security Boundaries

- **GET-only transport**: No `POST`, `PUT`, `PATCH`, or `DELETE` exists anywhere in the HTTP layer or tools; no cluster write/exec tools are registered.
- **Never touches local `kubeconfig`**: This extension never reads, depends on, or modifies `~/.kube/config`. All queries go through Rancher Norman (`/v3`) and Rancher Kubernetes Proxy (`/k8s/clusters/<id>/...`).
- **Zero prompt footprint until active**: The 3 read-only tools (`rancher_overview`, `rancher_inspect`, `rancher_logs`) stay inactive until Rancher is configured, Demo mode is enabled, or `/rancher` is opened. Run `/rancher status` to see whether the tools are currently active or silent.
- **Per-request TLS control & 2-step confirmation**: `--insecure` / `tlsInsecure` applies strictly via `node:https` `rejectUnauthorized` on Rancher requests—never mutating process-wide `NODE_TLS_REJECT_UNAUTHORIZED`. Enabling `tlsInsecure` (`k`) or clearing local credentials (`x`) in the Connect tab requires 2-step confirmation (`y`/`Enter`); restoring strict TLS takes 1 key unless locked by an environment variable.
- **No redirect credential leakage & full redaction**: HTTP redirects are refused; Bearer/Basic headers, Rancher tokens, URL userinfo, PEM blocks, and Kubernetes `Secret` payloads are automatically redacted before truncation.
- **Atomic `0600` plaintext JSON persistence**: Stored credentials live in `<agentDir>/tea-rancher.json` as `0600` plaintext JSON (no OS keychain encryption), written atomically with directory locking and symlink refusal. On shared or production hosts, prefer `TEA_RANCHER_TOKEN_FILE` or environment variables; clear stored credentials anytime with `/rancher disconnect` or Connect tab `x`.

## Install in Tea / Pi

```bash
# Install from npm into Tea (~/.tea, never touches ~/.pi/agent)
tea install npm:@futuretea/tea-rancher

# Or into standalone Pi
pi install npm:@futuretea/tea-rancher
```

To install from a local checkout instead:

```bash
pnpm install && pnpm build
tea install .
```

## Quick Start

1. Launch `tea` and run `/rancher` — immediately explore the built-in **3-cluster Demo Ranch** (`prod-meadow`, `sunny-pasture`, `edge-outpost`).
2. Key controls:
   - `←/→` switch paddocks (and paginate when more paddocks exist), `↑/↓` or left-click select animals, `!` jump to the next attention Pod (`error`/`warning`/`pending`)
   - `Enter` open Pod details (requests/limits, containers, wrapped events with UTC timestamps), `i` open Node details, `g` or `l` open container logs (`p` for `--previous` logs), `c` switch container when multiple exist
   - `1`–`4` switch tabs anytime (including inside Pod/Node inspectors), `w` toggles Pods/Workloads in Herd, `[` / `]` switch clusters across tabs (`c` also cycles clusters on Ranch), `v` cycles **☀ Day / 🌇 Sunset / 🌙 Night** (`昼间 / 晚霞 / 星夜`), `Space` pauses/resumes pixel animation, `?` opens the ranch legend, `Esc` steps back hierarchically (`Logs → Details → Tab → Close`), `a` hands off diagnosis to Tea Agent
3. Connect to your real Rancher server anytime:

```bash
# Interactive inside Tea (prompts for token securely without saving it in command history)
/rancher connect https://rancher.example.com [--insecure]

# Or via environment variables (prefer TEA_RANCHER_TOKEN_FILE for file-backed secrets)
export TEA_RANCHER_URL="https://rancher.example.com"
export TEA_RANCHER_TOKEN_FILE="/path/to/rancher-token"
# Or: export TEA_RANCHER_TOKEN="token-xxxxx:yyyyy"
# Optional: export TEA_RANCHER_TLS_INSECURE=true
```

## Authentication, Configuration & Precedence

- **Creating a Rancher Token**: In Rancher UI, click your user avatar → **Account & API Keys** → **Create API Key** (choose **No Scope** for multi-cluster discovery or scope to a specific cluster). The Bearer token format is `token-xxxxx:yyyyy`. Access/Secret key Basic auth is also supported.
- **Default config file path**: `<agentDir>/tea-rancher.json` (`~/.tea/tea-rancher.json` in Tea, `~/.pi/agent/tea-rancher.json` in Pi), overridable via `TEA_RANCHER_CONFIG`.

| Setting | Resolution Precedence (highest → lowest) |
| --- | --- |
| Config file path | `TEA_RANCHER_CONFIG` → `<agentDir>/tea-rancher.json` |
| Server URL | `TEA_RANCHER_URL` → `RANCHER_SERVER_URL` → `RANCHER_MCP_RANCHER_SERVER_URL` → stored config |
| Credentials | `TEA_RANCHER_TOKEN` → `RANCHER_TOKEN` → `RANCHER_MCP_RANCHER_TOKEN` → `TEA_RANCHER_TOKEN_FILE` → `TEA_RANCHER_ACCESS_KEY`+`TEA_RANCHER_SECRET_KEY` (or `RANCHER_*` / `RANCHER_MCP_RANCHER_*`) → stored config |
| TLS insecure | `TEA_RANCHER_TLS_INSECURE` → `RANCHER_TLS_INSECURE` → `RANCHER_MCP_RANCHER_TLS_INSECURE` → stored config (`false`) |
| Demo mode | `TEA_RANCHER_DEMO` → stored config (`false`; auto-falls back to Demo when unconfigured) |

## Minimum Read-Only RBAC Permissions

All live requests use `GET` only. Grant read-only Rancher/Kubernetes roles matching the modes you use:

| Mode / Feature | Rancher Norman (`/v3`) | Kubernetes Proxy (`/k8s/clusters/<id>`) |
| --- | --- | --- |
| **Cluster discovery** (required by all modes) | `GET /v3/clusters` | — |
| **Main `/rancher` panel & AI tools** | `GET /v3/clusters` (`GET /v3/projects?clusterId=<id>` only for `rancher_overview action="projects"`) | **Required**: `nodes` (`list`), `pods` (`list`)<br>**Optional** (403/404 degrades gracefully): `apps` `deployments`/`statefulsets`/`daemonsets` (`list`), `events` (`list`), `metrics.k8s.io` `nodes`/`pods` (`list`)<br>**On-demand**: `pods/log` (`get`), `services` (`list` for `rancher_inspect kind="services"`) |
| **`/rancher scope` (least-privilege)** | `GET /v3/clusters` | Path-scoped only: `/rancher scope` → `namespaces` (`list`); `/rancher scope <ns>` → namespaced `pods` (`list`); `/rancher scope <ns> <pod>` → namespaced `pods` (`get`), optional `events` (`list`), `pods/log` (`get`), controller `get` (`apps`: `replicasets`/`deployments`/`statefulsets`/`daemonsets`; `batch`: `jobs`/`cronjobs`). Passing known names bypasses parent lists. |

## Commands

| Command | Purpose |
| --- | --- |
| `/rancher` | Open inline Pixel Ranch TUI panel (auto-falls back to Demo when unconfigured) |
| `/rancher scope [namespace [pod]]` | Scoped troubleshooting without loading a full-cluster snapshot (interactive TUI only) |
| `/rancher herd` / `events` | Open directly on Pods/Workloads or Events tab |
| `/rancher demo [on\|off]` | Enable or disable forced built-in 3-cluster Demo Ranch |
| `/rancher connect <url> [--insecure]` | Prompt securely for Bearer token, save config (`0600`), and probe `/v3/clusters` |
| `/rancher disconnect` | Clear stored local Rancher URL/credentials |
| `/rancher clusters` | List available clusters and highlight the default cluster |
| `/rancher use <cluster>` | Set default cluster by ID or name |
| `/rancher dock [on\|off]` | Toggle below-editor live mini-ranch strip |
| `/rancher status` | Show effective mode, auth source, masked credentials, AI tool status, TLS & config path |
| `/rancher help` | Print `/rancher` command reference |

## Scoped Troubleshooting (Interactive TUI Only)

Use `/rancher scope` to list namespaces (including empty ones), `/rancher scope shop` to list just that namespace's Pods, or `/rancher scope shop payment-worker-7c9d8f-x4k2p` to open one Pod directly. (`shop` and `payment-worker-7c9d8f-x4k2p` are built-in **Demo Ranch** fixtures.) Demo uses sample namespaces, unverified references, and simulated events. To change clusters, run `/rancher use <cluster>` and reopen. Live does not switch clusters if the configured target is missing.

- Search loaded rows with `/` (`Enter` applies, `Esc` cancels), move with arrows or page keys, `Enter` to drill down, `f` for unhealthy Pods only. `Esc` steps back one level (or closes when on a top-level direct view), `Ctrl+C` closes immediately. Opening a child stops parent pagination; returning reuses that snapshot; `r` restarts/retries the current level. Partial results do not establish absence or health.
- Scroll details with arrows (timestamps are UTC `Z`). Use `c` to cycle containers (shown only when `> 1` container), `g` or `l` for logs (`g` also works from a Pod list), and `p` for `--previous` logs (from both details and logs). Live checks controllers and events by UID and verifies the Pod before and after reading logs (not the container restart instance). Requests/limits are spec values, not measured usage.
- Lists request 200 rows per page sequentially; each request enforces a 15 s / 16 MiB cap (logs: 120 lines / 256 KiB). On `403`, error lines show only the client-known verb and namespace/pod (never upstream response bodies) with a pre-filled direct-Pod bypass hint. No global snapshot fallback; an enabled Dock polls independently.

### AI Diagnosis Handoff (`a`): Main Panel vs `/rancher scope`

| Surface | What `a` sends to Tea conversation | Log text / event message bodies | AI tool behavior |
| --- | --- | --- | --- |
| **Main `/rancher` panel** | Natural-language diagnosis prompt naming the selected cluster and Pod/Node/Workload/Event | Not embedded directly; instructs AI to inspect via the 3 read-only tools | AI may call `rancher_overview`, `rancher_inspect`, `rancher_logs` |
| **`/rancher scope` details/logs** | Redacted allowlisted JSON (`<= 2048` chars): identity, status, verified `owners` (+ allowlisted `unverifiedOwnerRef` if any), up to 3 event reason summaries, and evidence gaps | **Never included** (strict allowlist; zero extra network lookups on `a`) | Instructs AI to analyze from the provided JSON first, state gaps, and **not** broaden queries unless the user asks (tool permissions themselves remain unchanged) |

## Development

```bash
pnpm install
pnpm run verify
```

## License

[Apache-2.0](./LICENSE)
