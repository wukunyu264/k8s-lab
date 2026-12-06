# 真实集群沙箱

前六章的模拟器教的是**为什么**：调度器怎么想、控制器怎么数数、配额怎么拦人。这一层沙箱解决另一个问题：**让手真的碰到一台集群**。

沙箱的做法是：在你自己的电脑上跑一个一次性的 `kind` 集群，再起一个只监听 `127.0.0.1` 的小代理，浏览器通过它执行真正的 `kubectl`。没有云端凭据、没有账单，删掉集群就什么都没了。

> 为什么不做成「网站上的在线沙箱」：在线沙箱等于让别人在服务器上跑任意负载，需要真正的多租户隔离、资源上限和计费，成本和风险都不是一个教学站点该背的。本地一次性集群是这个问题最诚实的解法。

---

## 前提

| 需要 | 说明 | 检查命令 |
| --- | --- | --- |
| 容器运行时 | Docker Desktop 或 colima | `docker info` |
| kind | 用容器起 K8s 集群 | `kind --version` |
| kubectl | 代理执行的就是它 | `kubectl version --client` |

macOS 上最省事的组合（全程命令行，不需要 Docker Desktop 的图形界面）：

```bash
brew install kind kubectl
brew install colima docker            # colima 负责起一台 Linux 虚拟机跑 docker daemon
colima start --cpu 4 --memory 6       # 首次会下载约 320 MB 的 Ubuntu 镜像

docker info                           # 能看到 Server Version 才算通了
```

`kind` 只是 `docker` 的一层壳：没有 docker daemon 时它会直接报
`exec: "docker": executable file not found in $PATH`。重启电脑后需要再 `colima start`
（或者 `brew services start colima` 让它开机自启）。

---

## 四步跑起来

```bash
# 1. 建一个一次性集群（3 个节点，纯 CPU，无 GPU 节点）
kind create cluster --name k8slab --config sandbox/kind-cluster.yaml

# 2. 检查连接，并创建 k8slab 命名空间
node sandbox/check.mjs --context kind-k8slab

# 3. 启动本地代理（默认 127.0.0.1:8787）
node sandbox/server.mjs --context kind-k8slab

# 4. 打开 http://127.0.0.1:5173/#/sandbox ，点「重新检测」
```

清理：

```bash
kind delete cluster --name k8slab
```

可选参数：

```bash
node sandbox/server.mjs --namespace k8slab --port 8787 --context kind-k8slab
node sandbox/check.mjs --context kind-k8slab
```

---

## 代理执行什么、不执行什么

规则写在 [`sandbox/server.mjs`](sandbox/server.mjs) 的 `validateCommand` / `validateManifest` 里，测试在 [`test/sandbox.test.mjs`](test/sandbox.test.mjs)。

**能执行**

- `kubectl get|describe|logs|events|top`（Pod / Deployment / Service / ConfigMap / Job…）
- `kubectl apply`：YAML 由代理校验后通过 stdin 传入
- `kubectl scale` / `rollout` / `set image` / `delete`
- 以上全部被强制限定在 `k8slab` 命名空间内

**会拒绝**

- 任何非 `kubectl` 开头的命令（代理**从不经过 shell**，参数是数组直接传给 `kubectl`）
- 指定其它命名空间、`-A`、以及 `kube-system` 之类的系统命名空间
- 集群级资源和危险动词：`Node` / `Namespace` / `ClusterRole` / `PersistentVolume`、`exec` / `port-forward` / `create` / `patch` / `drain` / `taint` / `label`
- `apply -f <任意路径>`（避免读本机文件；YAML 走编辑器面板）
- 超过 60 KB 的 YAML、超过 10 个文档、带 tab 缩进的 YAML
- 单条命令超过 20 秒（超时后 `SIGKILL`）

代理还会把输出截断在 200 KB，并且只接受来自本地开发端口（5173 / 4173）的浏览器请求。

---

## 拿它教什么

### 用真实集群排查 Service

从第 3 章的“恢复 Web 服务”跳到沙箱，点“部署故障场景”。实验会在代理配置的命名空间内启动两个 Nginx 副本和一个 selector 拼写有误的 ClusterIP Service。Pod 就绪后，EndpointSlice 中仍没有可用后端。

1. 点“发起 HTTP 探测”，查看 Job 日志中的连接错误和 `HTTP 000`。
2. 对照页面里的 Pod 标签和 Service selector，修改 `spec.selector.app`。等待页面显示两个可用后端。
3. 再发一次 HTTP 探测，查看 Job 日志中的 `HTTP 200`。

Web 副本和探测 Job 共用官方 `nginx:stable` 镜像。Job 使用镜像自带的 curl 访问本练习的 Service，运行完 10 分钟后由集群自动清理。要在已有的本地 kind 沙箱里运行同一套验收流程，可执行 `pnpm test:kind-service`。

1. **真实滚动更新**：在 `/chapter/deployment` 读到的概念，到沙箱里 `kubectl set image` 一次，看着 `kubectl get pods -w` 里旧 Pod 一个个退场。
2. **真实的 Pending**：把编辑器里带 `nvidia.com/gpu: 1` 的 Pod apply 上去，你会拿到真实的 `0/3 nodes are available: 3 Insufficient nvidia.com/gpu` —— 没有 GPU 的笔记本集群给出的答案，和真实机房拒绝你的理由一模一样。
3. **真实的报错文本**：模拟器尽量逼近，但只有真集群会给你它自己的版本（API 校验、字段拼写、RBAC 拒绝）。
4. **真实的回滚**：`kubectl rollout undo` 在真集群上会真的把旧 ReplicaSet 激活，和模拟器里的模型对照着看，理解更深。

---

## 排障

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 页面一直「未连接」 | 代理没起 | `node sandbox/server.mjs` |
| `exec: "docker": executable file not found` | 装了 kind/kubectl，但没有容器运行时 | `brew install colima docker && colima start` |
| `Cannot connect to the Docker daemon` | colima 虚机没起（重启后常见） | `colima start`，再 `docker info` 确认 |
| `kubectl is not installed` | PATH 里没有 kubectl | 装 kubectl，或设 `K8SLAB_KUBECTL=/path/to/kubectl` |
| `no cluster reachable` | 集群没起 / context 不对 | `kind create cluster …`，或 `--context kind-k8slab` |
| 端口被占 | 8787 有别的程序 | `--port 8788`，然后在页面上改「代理地址」 |
| 浏览器报 CORS | 前端不在 5173/4173 | 用 `pnpm dev`（默认端口），或改 `ALLOWED_ORIGINS` |
| apply 被拒 | 文档里写了别的 namespace 或集群级 kind | 看页面上的红色原因，改成 `k8slab` + 允许的 kind |

---

## 这一层验证到哪一步了

- `pnpm test:sandbox` ✅ 18 项断言：命令白名单、命名空间钉死、危险动词、YAML 校验、HTTP 状态码、reset 范围、错误透传。这些用一个**桩 kubectl** 跑，不需要 Docker 和真集群。
- 端到端：`test/ui.mjs` 会启动一个桩代理，在浏览器里真的输入命令、真的点「应用编辑器 YAML」，验证从页面到代理到 kubectl 的整条链路。
- **已在真机上跑通**（colima 0.10 + docker 29.5 + kind 0.33 + k8s v1.37.0，3 节点）：`kind create cluster` → `node sandbox/check.mjs` 五项全绿 → 代理 `/api/health` 返回 `v1.37.0` → 浏览器里 `kubectl version` 拿到真实的 client/server 版本。
- 真集群给出的「教科书答案」也核对过：apply 一个 `nvidia.com/gpu: 1` 的 Pod，`Events` 里是 `0/3 nodes are available: 1 node(s) had untolerated taint(s), 2 Insufficient nvidia.com/gpu. preemption: …`，和模拟器的文案对得上。
