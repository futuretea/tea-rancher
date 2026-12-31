# `@futuretea/tea-rancher`

[English](./README.md) | 简体中文

面向 [`@futuretea/tea`](https://github.com/futuretea/tea) 与 Pi 的 **严格只读** Rancher 多集群「终端像素牧场」扩展。

在终端里用 UTF-8 半块像素（`▀▄█`）+ 24-bit TrueColor 直接渲染实时 Rancher 牧场：零浏览器依赖，直连 Rancher Norman (`/v3`) 与 Kubernetes Proxy (`/k8s/clusters/<id>`) REST API，内置 3 集群 Demo 模拟牧场、Pod 日志/事件下钻检视、输入框下方迷你牧场状态条，以及一键交给 Tea Agent 进行只读 AI 诊断。

## 前置环境

- **Node.js `>= 22.19.0`**
- 已安装 **`@futuretea/tea`** 或独立版 **Pi**
- 支持 **24-bit TrueColor** 的终端（推荐宽度 `>= 80` 列；布局自动适配至 40 列窄窗格与 `tmux` 分屏）

## 像素牧场映射

- **集群 (Cluster)** → 一座牧场：随健康度自动切换天气（☀ 晴朗健康 / ⛅ 偏忙提醒 / ⛈ 雷雨闪电告警），右侧带红谷仓与转动风车。
- **节点 (Node)** → 木栅栏围出的牧区：草地颜色随 CPU/MEM 水位变化（翠绿=轻松、浅黄=偏忙、焦黄=高压、灰石=NotReady/隔离）；未调度 Pending Pod 自动出现在蓝色**孵化栏**中。
- **工作负载 / Pod** → 牧场里的像素动物：
  - 🐄 **奶牛** — Deployment / ReplicaSet
  - 🐃 **大公牛** — StatefulSet
  - 🐕 **牧羊犬** — DaemonSet
  - 🐑 **小绵羊** — Job / CronJob / 独立 Pod
  - 🌾 **金色草垛** — Completed / Succeeded
  - 🥚 **发光孵化蛋** — Pending / ContainerCreating
  - 🚨 **冒烟红晕动物** — CrashLoopBackOff / OOMKilled / Error

## 严格只读与安全边界

- **传输层仅允许 GET**：HTTP 客户端与工具层不包含任何 `POST/PUT/PATCH/DELETE` 与写集群操作。
- **绝不触碰本地 `kubeconfig`**：本扩展不读取、不依赖也不修改 `~/.kube/config`，所有查询均通过 Rancher Norman (`/v3`) 与 Rancher K8s Proxy (`/k8s/clusters/<id>/...`) 发起。
- **未启用零上下文开销**：3 个只读工具（`rancher_overview`、`rancher_inspect`、`rancher_logs`）默认静默，仅在配置了 Rancher、开启 Demo 模式或打开 `/rancher` 后激活；可通过 `/rancher status` 随时查看当前工具是「已激活」还是「静默」。
- **TLS 隔离与二次确认**：`--insecure` / `tlsInsecure` 仅作用于单次 `node:https` 请求，绝不污染进程级 `NODE_TLS_REJECT_UNAUTHORIZED`。在连接页（Tab `4`）按 `k` 启用跳过 TLS 校验或按 `x` 清除本地凭证均需两步确认（`y`/`Enter` 确认，`Esc` 或其他键取消）；恢复严格校验一步直达（若受环境变量锁定则拒绝修改本地文件）。
- **防泄漏与脱敏**：拒绝 HTTP 重定向转发凭证；所有错误与日志先做 Token/Header/PEM 脱敏再截断；`Secret` 字段强制掩码。
- **`0600` 明文 JSON 原子持久化**：本地配置以 `0600` 权限明文 JSON 写入 `<agentDir>/tea-rancher.json`（不依赖系统钥匙串加密），使用目录锁原子替换并拒绝符号链接。生产或共享主机推荐优先使用 `TEA_RANCHER_TOKEN_FILE` 或环境变量，随时可用 `/rancher disconnect` 或连接页 `x` 清除本地凭证。

## 安装与快速上手

```bash
# 从 npm 安装到 Tea（写入 ~/.tea，不改动 ~/.pi/agent）
tea install npm:@futuretea/tea-rancher

# 或安装到独立版 Pi
pi install npm:@futuretea/tea-rancher
```

如需从本地源码目录安装：

```bash
pnpm install && pnpm build
tea install .
```

进入 `tea` 后输入 `/rancher` 即可直接巡游内置的 3 集群 Demo 牧场（`prod-meadow`、`sunny-pasture`、`edge-outpost`）：

- `← / →` 切换牧区（多页自动翻页），`↑ / ↓` 或鼠标左键点选具体牛羊，`!` 一键瞬移定位下一处待处理 Pod（含异常与 Pending）
- `Enter` 下钻查看 Pod 详情（requests/limits、容器状态、自动换行的带时间戳事件），`i` 查看节点详情，`g` 或 `l` 进入容器日志（`p` 查看崩溃前 `--previous` 日志），多容器时按 `c` 切换容器
- `1`–`4` 随时快速切换标签（包括在 Pod/节点详情内），`w` 在「牧群」页切换 Pods / Workloads，`[ / ]` 全页切换集群（牧场页亦可用 `c` 切集群）
- `v` 切换 **☀ 昼间 / 🌇 晚霞 / 🌙 星夜** 光影微特效（晴天蝴蝶、夜间萤火虫、雷雨斜雨与闪电），`Space` 暂停/续动像素动画，`?` 展开完整牧场图鉴，`Esc` 分层返回（日志 → 详情 → 标签页 → 关闭）
- `a` 一键将当前选中的异常对象交给 Tea Agent 进行只读根因诊断

接入真实 Rancher：

```bash
# 推荐：交互式输入 Token（不会把 Token 留在命令历史中）
/rancher connect https://rancher.example.com [--insecure]

# 或通过环境变量配置（生产环境推荐 TEA_RANCHER_TOKEN_FILE）
export TEA_RANCHER_URL="https://rancher.example.com"
export TEA_RANCHER_TOKEN_FILE="/path/to/rancher-token"
# 或: export TEA_RANCHER_TOKEN="token-xxxxx:yyyyy"
# 可选（仅限内网自签名证书）: export TEA_RANCHER_TLS_INSECURE=true
```

## 认证、配置路径与环境变量优先级

- **获取 Rancher Token**：在 Rancher Web 控制台点击右上角头像 → **Account & API Keys** → **Create API Key**（可选 **No Scope** 浏览全部有权限集群，或限定到单个集群）。Bearer Token 格式示例为 `token-xxxxx:yyyyy`；同时兼容 `*_ACCESS_KEY` + `*_SECRET_KEY` Basic 认证。
- **默认配置路径**：`<agentDir>/tea-rancher.json`（Tea 默认 `~/.tea/tea-rancher.json`，Pi 默认 `~/.pi/agent/tea-rancher.json`），可通过 `TEA_RANCHER_CONFIG` 覆盖。

| 配置项 | 生效优先级（高 → 低） |
| --- | --- |
| 配置文件路径 | `TEA_RANCHER_CONFIG` → `<agentDir>/tea-rancher.json` |
| Server URL | `TEA_RANCHER_URL` → `RANCHER_SERVER_URL` → `RANCHER_MCP_RANCHER_SERVER_URL` → 本地配置 |
| 认证凭证 | `TEA_RANCHER_TOKEN` → `RANCHER_TOKEN` → `RANCHER_MCP_RANCHER_TOKEN` → `TEA_RANCHER_TOKEN_FILE` → `TEA_RANCHER_ACCESS_KEY`+`TEA_RANCHER_SECRET_KEY`（或 `RANCHER_*` / `RANCHER_MCP_RANCHER_*`）→ 本地配置 |
| 跳过 TLS 校验 | `TEA_RANCHER_TLS_INSECURE` → `RANCHER_TLS_INSECURE` → `RANCHER_MCP_RANCHER_TLS_INSECURE` → 本地配置（默认 `false`） |
| 模拟牧场模式 | `TEA_RANCHER_DEMO` → 本地配置（默认 `false`；未配置真实集群时自动回退到内置 Demo） |

## 最小只读 RBAC 权限矩阵

全部 Live 请求均严格为 `GET`。可按使用方式授予对应的只读 Rancher/Kubernetes 角色：

| 使用模式 | Rancher Norman (`/v3`) | Kubernetes Proxy (`/k8s/clusters/<id>`) |
| --- | --- | --- |
| **集群发现**（全部模式必需） | `GET /v3/clusters` | — |
| **主面板 `/rancher` 与 3 个 AI 工具** | `GET /v3/clusters`（仅 `rancher_overview action="projects"` 需 `GET /v3/projects?clusterId=<id>`） | **必需**：`nodes` (`list`)、`pods` (`list`)<br>**可选**（403/404 自动降级为空）：`apps` 的 `deployments`/`statefulsets`/`daemonsets` (`list`)、`events` (`list`)、`metrics.k8s.io` 的 `nodes`/`pods` (`list`)<br>**按需**：`pods/log` (`get`)、`services` (`list`，仅 `rancher_inspect kind="services"`) |
| **`/rancher scope`（最小权限定向排障）** | `GET /v3/clusters` | 按路径按需授权：`/rancher scope` → `namespaces` (`list`)；`/rancher scope <ns>` → 命名空间级 `pods` (`list`)；`/rancher scope <ns> <pod>` → 命名空间级 `pods` (`get`)，可选 `events` (`list`)、`pods/log` (`get`) 与控制器 `get`（`apps`: `replicasets`/`deployments`/`statefulsets`/`daemonsets`；`batch`: `jobs`/`cronjobs`）。传入已知名称可直接绕过无权限的上级列表。 |

## 命令一览

| 命令 | 说明 |
| --- | --- |
| `/rancher` | 打开像素牧场 TUI 面板（未配置真实集群时自动回退内置 Demo） |
| `/rancher scope [namespace [pod]]` | 按命名空间或单 Pod 定向排障，不拉全集群快照（仅交互式 TUI） |
| `/rancher herd` / `events` | 直接进入「牧群（Pods/Workloads）」或「告警事件」标签页 |
| `/rancher demo [on\|off]` | 开启或关闭强制内置 3 集群 Demo 模拟牧场 |
| `/rancher connect <url> [--insecure]` | 交互式输入 Bearer Token、以 `0600` 保存并探测 `/v3/clusters` |
| `/rancher disconnect` | 清除本地保存的 Rancher URL 与凭证 |
| `/rancher clusters` | 列出当前可用集群并标出默认集群 |
| `/rancher use <cluster>` | 按集群 ID 或名称设置默认巡检集群 |
| `/rancher dock [on\|off]` | 开关输入框下方单行迷你牧场实时状态条 |
| `/rancher status` | 查看当前模式、认证来源、脱敏凭证、AI 工具激活态、TLS 校验与配置文件路径 |
| `/rancher help` | 显示 `/rancher` 完整命令帮助 |

## 大集群：按范围排障（仅交互式 TUI）

`/rancher scope` 列出命名空间（含空命名空间），`/rancher scope shop` 只列该命名空间的 Pod，`/rancher scope shop payment-worker-7c9d8f-x4k2p` 直接查看单 Pod（示例中的 `shop` 与 `payment-worker-7c9d8f-x4k2p` 为内置 **Demo 模拟牧场**数据）。Demo 目录来自样本，归属引用与事件为模拟数据。用 `/rancher use <cluster>` 切换默认集群后重开；Live 默认目标不可用时不会静默换到别的集群。

- `/` 搜索已读行，`Enter` 确认、`Esc` 撤销；`↑↓` 或翻页键选中，`Enter` 下钻，`f` 只看异常 Pod。`Esc` 逐层返回（直达顶层时标为 `Esc 关闭`），`Ctrl+C` 直接关闭。进入子页会暂停父列表，返回仍看原快照；`r` 从头刷新或重试。未完成不是空列表或健康结论。
- 详情用 `↑↓` 滚动（时间均为 UTC `Z`），多容器时按 `c` 切容器，按 `g` 或 `l` 看日志（列表也可按 `g`），详情与日志均可按 `p` 直达 `--previous` 前次日志。Live 按 UID 核对控制器和事件，日志前后各核对一次 Pod，不保证同一次容器重启。`req`/`lim` 为配置声明量，不是实测用量。
- 列表串行分页每页 200 条，单次请求限 15 秒、16 MiB（日志限 120 行、256 KiB）。遇 `403` 时仅展示客户端已知动作与命名空间/Pod（绝不泄漏上游响应体），并给出预填当前命名空间的直达命令提示。没有全局快照回退；已启用的 Dock 仍独立轮询。

### AI 诊断交接（`a`）：主面板 vs `/rancher scope`

| 入口 | 按 `a` 发给 Tea 对话的内容 | 日志正文与事件详情文本 | 后续 AI 工具行为 |
| --- | --- | --- | --- |
| **主面板 `/rancher`** | 自然语言诊断指令，附带选中集群与 Pod/节点/负载/事件摘要 | 不直接内嵌正文，引导 AI 调用 3 个只读工具查事件和日志 | AI 可按需调用 `rancher_overview`、`rancher_inspect`、`rancher_logs` |
| **`/rancher scope` 详情/日志** | 脱敏白名单 JSON（`<= 2048` 字符）：身份、状态、已核实 `owners`（及白名单校验后的未核实引用）、最多 3 条事件 Reason 摘要与证据缺口 | **绝不包含**（严格白名单，按 `a` 不发额外网络请求） | 提示 AI 先基于给定证据分析并说明缺口、**不主动扩大查询**（面板本身不改工具权限，用户后续要求时才扩大） |

## 常见 K8s 运维术语白话对照

| 术语 | 含义 |
| --- | --- |
| **Node（节点 / 牧区）** | 运行容器的物理机或虚拟机，在牧场中对应一块木栅栏围出的牧区。 |
| **Namespace（命名空间）** | 集群内的业务分组边界（如 `shop`、`data`），用于隔离服务与权限。 |
| **Pod（容器组 / 牛羊）** | Kubernetes 最小调度单元，包含一个或多个共享网络的容器。 |
| **CrashLoopBackOff** | 容器反复启动后异常退出，系统正在拉长重试间隔等待再次拉起。 |
| **OOMKilled** | 容器内存使用超过 `limits` 上限（退出码 137），被 Linux 内核强制终止。 |
| **Pending** | Pod 尚未被调度到节点上（常见原因：节点内存/CPU 不足或污点不匹配）。 |
| **`requests` vs `limits`** | `req` 是调度预留的最低资源保障，`lim` 是允许使用的硬上限（超内存上限会触发 OOMKilled）。 |

## 开发与验证

```bash
pnpm install
pnpm run verify
```

## License

[Apache-2.0](./LICENSE)
