# `@futuretea/tea-rancher`

English | [简体中文](./README.zh-CN.md)

Strictly read-only Rancher multi-cluster **Pixel Ranch** extension for [`@futuretea/tea`](https://github.com/futuretea/tea) and Pi.

Turns your Rancher clusters into a live UTF-8 half-block (`▀▄█`) 24-bit TrueColor pixel farm right inside the terminal—zero browser dependencies, direct Norman (`/v3`) + Kubernetes proxy (`/k8s/clusters/<id>`) REST client, built-in 3-cluster Demo Ranch, pod logs/events inspector, below-editor mini-ranch dock bar, and 1-key AI diagnosis handoff.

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
- **Zero prompt footprint until active**: The 3 read-only tools (`rancher_overview`, `rancher_inspect`, `rancher_logs`) stay inactive until Rancher is configured, Demo mode is enabled, or `/rancher` is opened.
- **Per-request TLS control**: `--insecure` / `tlsInsecure` applies strictly via `node:https` `rejectUnauthorized` on Rancher requests—never mutating process-wide `NODE_TLS_REJECT_UNAUTHORIZED`.
- **No redirect credential leakage & full redaction**: HTTP redirects are refused; Bearer/Basic headers, Rancher tokens, URL userinfo, PEM blocks, and Kubernetes `Secret` payloads are automatically redacted before truncation.
- **Atomic 0600 persistence**: Stored credentials live in `<agentDir>/tea-rancher.json` written atomically with `0600` permissions, directory locking, and symlink refusal.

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
2. Navigate paddocks with `←/→`, select animals with `↑/↓` (or click directly with your mouse), jump straight to the next alert with `!`, press `Enter` for container status/events (`g` jumps straight to logs, `p` for `--previous`), press `v` to cycle **☀ Day / 🌇 Sunset / 🌙 Firefly Night** lighting, `1`–`4` to switch tabs (`w` toggles Pods/Workloads in Herd), `?` for the ranch legend, and `a` to hand off any alert to Tea Agent for root-cause diagnosis.
3. Connect to your real Rancher server anytime:

```bash
# Interactive inside Tea (prompts for token securely without saving it in command history)
/rancher connect https://rancher.example.com [--insecure]

# Or via environment variables (prefer TEA_RANCHER_TOKEN_FILE for file-backed secrets)
export TEA_RANCHER_URL="https://rancher.example.com"
export TEA_RANCHER_TOKEN_FILE="/path/to/rancher-token"
# Or: export TEA_RANCHER_TOKEN="token-xxxxx:yyyyy"
# Optional: TEA_RANCHER_TLS_INSECURE=true
```

## Commands

| Command | Purpose |
| --- | --- |
| `/rancher` | Open inline Pixel Ranch TUI panel |
| `/rancher herd` / `events` | Open directly on Pods or Events tab |
| `/rancher demo [on\|off]` | Toggle built-in 3-cluster Demo Ranch |
| `/rancher connect <url> [token] [--insecure]` | Save credentials (`0600`) and probe `/v3/clusters` |
| `/rancher disconnect` | Clear stored Rancher credentials |
| `/rancher clusters` / `use <cluster>` | List clusters or switch default cluster |
| `/rancher dock [on\|off]` | Toggle below-editor live mini-ranch strip |
| `/rancher status` | Show current mode, server, masked credentials & dock status |

## Development

```bash
pnpm install
pnpm run verify
```

## License

[Apache-2.0](./LICENSE)
