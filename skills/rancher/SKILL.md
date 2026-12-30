---
name: rancher
description: Strictly read-only Rancher multi-cluster observation, pixel ranch TUI patrol (/rancher), node capacity, workload health, pod events, and container log diagnosis via the @futuretea/tea-rancher extension.
---

# Rancher Pixel Ranch (`@futuretea/tea-rancher`)

This extension provides **strictly read-only** Rancher multi-cluster monitoring (`GET` only, zero cluster mutations, automatic secret redaction) plus an interactive terminal pixel ranch workbench (`/rancher`).

If the user wants to visually browse clusters, paddocks (nodes), and pixel herd sprites (pods), remind them they can run `/rancher` anytime—even without configuring a live Rancher server, the built-in 3-cluster Demo Ranch works out of the box.

If `rancher_*` tools are not active yet, ask the user to run `/rancher connect <url>` (and enter the token interactively, or press `t` in the `/rancher` Connect tab, or set `TEA_RANCHER_URL` + `TEA_RANCHER_TOKEN_FILE` / `TEA_RANCHER_TOKEN`), or run `/rancher demo on` to inspect the built-in Demo Ranch.

## Read-Only Diagnosis Workflow

1. **Orient at pasture level**:
   - Call `rancher_overview` with `action: "clusters"` when the target cluster is unknown, or `action: "pasture"` to get cluster weather, ready/total nodes, pod health counts, attention pods, and top warning events in one call.
   - Use `action: "capacity"` for node CPU/memory bottlenecks and `action: "workloads"` for Deployment/StatefulSet/DaemonSet readiness.
2. **Drill into specific issues**:
   - Call `rancher_inspect` with `kind: "pods", alerts_only: true` or `kind: "pod", namespace, name` to inspect container statuses, exit/waiting reasons, restarts, and related events.
   - Call `rancher_inspect` with `kind: "node", name` when checking `NotReady`, `DiskPressure`, `MemoryPressure`, or node taints.
   - Call `rancher_inspect` with `kind: "events", warnings_only: true` to spot cluster-wide scheduling or probe patterns.
3. **Read container logs safely**:
   - Call `rancher_logs` with `namespace`, `pod`, and `tail_lines`.
   - For `CrashLoopBackOff` / `OOMKilled`, check both current logs and `previous: true` to capture the crash stack or OOM trace.
   - Use `grep` to focus large log streams without overflowing context.
4. **Stay strictly read-only**:
   - Never claim to mutate, restart, delete, or scale cluster objects via this extension. Provide clear root-cause findings and concrete `kubectl` / Rancher UI remediation steps for the operator to review and execute.
