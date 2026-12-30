# `@futuretea/tea-rancher`

[English](./README.md) | 简体中文

面向 [`@futuretea/tea`](https://github.com/futuretea/tea) 与 Pi 的 **严格只读** Rancher 多集群「终端像素牧场」扩展。

在终端里用 UTF-8 半块像素（`▀▄█`）+ 24-bit TrueColor 直接渲染实时 Rancher 牧场：零浏览器依赖，直连 Rancher Norman (`/v3`) 与 Kubernetes Proxy (`/k8s/clusters/<id>`) REST API，内置 3 集群 Demo 模拟牧场、Pod 日志/事件下钻检视、输入框下方迷你牧场状态条，以及一键交给 Tea Agent 进行只读 AI 诊断。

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
- **未启用零上下文开销**：3 个只读工具（`rancher_overview`、`rancher_inspect`、`rancher_logs`）默认静默，仅在配置了 Rancher、开启 Demo 模式或打开 `/rancher` 后激活。
- **TLS 隔离**：`--insecure` 仅作用于单次 `node:https` 请求，绝不污染进程级 `NODE_TLS_REJECT_UNAUTHORIZED`。
- **防泄漏与脱敏**：拒绝 HTTP 重定向转发凭证；所有错误与日志先做 Token/Header/PEM 脱敏再截断；`Secret` 字段强制掩码。
- **0600 原子持久化**：配置写入 `<agentDir>/tea-rancher.json`，拒绝符号链接并使用目录锁原子替换。

## 安装与体验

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

- `← / →` 切换牧区，`↑ / ↓` 或鼠标左键点选具体牛羊，`!` 一键瞬移定位下一处告警
- `Enter` 下钻查看容器状态与事件，`g` 直达容器日志（`p` 看崩溃前 `--previous` 日志）
- `v` 切换 **☀ 晴昼 / 🌇 晚霞 / 🌙 萤火夜空** 光影微特效（晴天蝴蝶、夜间萤火虫、雷雨斜雨与闪电），`?` 展开完整牧场图鉴
- `1`–`4` 快速切标签，`w` 在「牧群」页切换 Pods / Workloads，`[ / ]` 或点击顶栏切换集群
- `a` 一键把当前选中的异常 Pod/节点/工作负载/事件交给 Tea Agent 自动做只读根因诊断
- `/rancher connect https://rancher.example.com [--insecure]` 交互式输入 Token 接入真实 Rancher（避免 Token 留在命令历史中；也支持通过 `TEA_RANCHER_URL` + `TEA_RANCHER_TOKEN_FILE` / `TEA_RANCHER_TOKEN` 环境变量配置）
- `/rancher dock on` 在输入框下方挂载单行迷你牧场实时状态条（左键点击随时巡场）

## 大集群：按范围排障（仅交互式 TUI）

`/rancher scope` 列出命名空间（含空命名空间），`/rancher scope shop` 只列该范围的 Pod，`/rancher scope shop payment-worker-7c9d8f-x4k2p` 直接查看实例。Demo 目录来自样本，归属和事件为模拟数据。用 `/rancher use <cluster>` 切换默认集群后重开；Live 默认目标不可用时不会换到别的集群。

- `/` 搜索已读行，Enter 确认、Esc 撤销；↑↓ 或翻页键选中，Enter 下钻，`f` 只看异常 Pod。Esc 逐层返回，Ctrl+C 关闭。进入子页会暂停父列表，返回仍看原数据；`r` 从头刷新当前层。未完成不是空列表或健康结论。
- 详情用 ↑↓ 浏览，`c` 切容器，`g` 读日志（列表也可），`l` 在详情与日志间切换，`p` 切前次日志。Live 按 UID 核对控制器和事件，日志前后各核对一次 Pod，不保证同一次容器重启。申请量不是实测用量。
- Live 需要 Rancher 集群发现权限；按路径分别需要 list namespaces、list pods、get pods、get 对应控制器、list events、get pods/log。已知名称时可跳过上级列表。列表串行请求每页 200 条，单次仍限 15 秒、16 MiB，日志限 120 行、256 KiB。超限可直达已知 Pod。没有全局快照回退；已启用的 Dock 仍独立轮询。
- 在详情或日志按 `a` 关闭面板，将当时的脱敏摘要交给 Tea，进入对话历史（忙时排队）。包含身份、状态、核实的归属、最多三条事件摘要与证据缺口；不附日志正文或事件消息，不补查。范围只约束本次面板，不改变工具权限，后续 AI 工具仍可能读取全局。

## 开发与验证

```bash
pnpm install
pnpm run verify
```

## License

[Apache-2.0](./LICENSE)
