# K8s Lab · 用动手实验学会 Kubernetes

一个**中英双语**、**完全跑在浏览器里**的 Kubernetes 互动教学站点。

每个概念都配三段东西：**一个类比 → 一段动画 → 一个能亲手做的实验**。实验里你会敲真实的 `kubectl` 命令，但背后是一个跑在前端的迷你集群模拟器：没有 Docker、没有真实集群、没有账单，也不会把任何东西弄坏。

> A bilingual, browser-only Kubernetes course. Every concept ships with an analogy, an animation, and a hands-on experiment against a simulated cluster — real `kubectl` syntax, nothing to install.

[在线体验 · Live demo](https://wukunyu264.github.io/k8s-lab/) · [Service 排障 · Service challenge](https://wukunyu264.github.io/k8s-lab/#/challenge/service-selector) · [GPU 排障 · GPU challenge](https://wukunyu264.github.io/k8s-lab/#/challenge/gpu-mig)

![首页](docs/screenshots/home.png)

---

## 快速开始

```bash
pnpm install
pnpm dev          # http://127.0.0.1:5173
```

首页的「动手排障」可以直接打开已经布置好的 [Service selector 故障](http://127.0.0.1:5173/#/challenge/service-selector)和 [GPU/MIG 调度故障](http://127.0.0.1:5173/#/challenge/gpu-mig)。修好后会显示复盘。每个挑战在当前标签页保存集群、终端和 YAML 草稿，可以刷新后续做。部署静态站点后，可复制线上挑战链接给其他人独立练习。

其他命令：

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 本地开发服务器（HMR） |
| `pnpm build` | 生产构建到 `dist/`（纯静态，丢到任何静态托管都能跑） |
| `pnpm preview` | 预览构建产物 |
| `pnpm typecheck` | `tsc --noEmit` 类型检查 |
| `pnpm test` | 模拟器、YAML 解析器、课程与进度测试 |
| `pnpm test:sandbox` | 使用模拟 kubectl 测试本地沙箱代理 |
| `pnpm test:ui` | 启动浏览器验证学习流程，需先运行 `pnpm dev` |
| `pnpm sandbox` | 启动真实集群代理（见 [SANDBOX.md](SANDBOX.md)） |
| `pnpm verify` | typecheck + build + test + test:sandbox |

浏览器测试会查找 Chrome、Chromium 或 Edge。可以用环境变量 `CHROME_PATH` 指定浏览器路径。截图保存在系统临时目录。

---

## 现在包含什么

**八章，55 个实验，22 道测验。**

| 章 | 主题 | 关键实验 |
| --- | --- | --- |
| 1 | Pod：最小的调度单位 | 运行 Nginx Pod → 建 GPU 租户任务 → 查卡归属 → 观察裸 Pod 删除、调度失败和镜像故障 |
| 2 | Deployment：让服务自己站起来 | 维持两个 Nginx 副本 → 练习自愈、扩容、滚动更新和回滚 |
| 3 | Service：给一群 Pod 一个固定地址 | 访问 Nginx Service → 观察后端轮询与扩容 → 复现 selector 故障 → 独立修复并验证 HTTP 200 → 创建 LoadBalancer |
| 4 | 调度器：为什么落在那台机器 | 看节点标签 → nodeSelector 钉住 → 不可满足的 selector → requests 决定落点 → taint 拦人 → toleration 放行 |
| 5 | GPU 与卡池 | 塞满 8 张整卡 → 扩容排队 → 切成 MIG 56 份 → 切片跑小任务 → 整卡 Pod 上不去 MIG → 时间切片清空队列 |
| 6 | 多租户隔离 | 搭两个租户 → 默认网络全通 → 配额拦住控制器 → 策略断网 → 加白名单恢复 → 一张表看清配额与策略 |
| 7 | Ingress 与 Gateway API | 用 Ingress 练习 404/503 排障 → 对比 SLB → 两个租户共享入口 → 用 Gateway 和 HTTPRoute 定位错误后端并恢复 HTTP 200 |
| 8 | HTTPS 与 cert-manager | 建 ClusterIssuer → 申请证书 → 挂 TLS 走 https → 域名不匹配的报错 → 模拟过期看自动续期 → issuer 写错会怎样 |

前三章的首个实验组成一条纯 CPU 入门路线。课程还包含 GPU 调度和多租户场景。实验完成后自动打勾，进度保存在当前浏览器。

**五个动画**（可暂停、可单步、可点进度点跳转）

- `LifecycleAnim`：Pod 从 Pending → ContainerCreating → Running → Terminated
- `SchedulerAnim`：调度器为什么选中某台机器、并把哪张卡分给它
- `ControlLoopAnim`：Deployment 控制器「数数」的过程（期望 3、实际 2 → 补 1）
- `IngressPathAnim`：DNS → SLB → controller → Service → Pod 的四跳
- `TlsRenewalAnim`：cert-manager 从 Certificate 到 Secret，再到 90/30 天续期

**YAML 编辑器**（第三列标签页）

带语法高亮、行号、`⌘/Ctrl + Enter` 应用、错误带行号。可以「从示例文件载入」或「载入当前选中的对象」，改完直接 apply。`kubectl apply -f editor.yaml` 和 `cat editor.yaml` 读的也是同一个缓冲区。

**课程安排页**：`/curriculum` 把八章按三个阶段铺开——每章列出「你会学到」的小节和「你会动手做」的实验，带进度与直达链接。

**首页**：一张动态的「请求 → Service → Pod」演示带（纯 CSS 关键帧，无定时器）、漂移的光晕与网格、GPU 卡池的填充循环；`prefers-reduced-motion` 下全部静态。

**三种测验题型**：单选、多选、排序（点按排序，不用拖拽）。成绩记录在进度页。

**错题本**保留每道题最近一次答题结果。进度页可以单题重练、重练某章错题或打开对应实验。答对后题目移出错题本。

**进度系统**显示实验完成率、每章实验数、测验最好成绩和最后访问时间。首页可回到最近学过的未完成章节及实验。

同一浏览器的标签页共享学习进度。每个标签页独立保存模拟集群、终端、YAML 草稿和本次实验的判题记录，刷新当前页后可以继续操作。课程大纲支持实验直达，未完成的章节测验也可以从上次作答处继续。清空学习进度会作废之前的判题记录。Service 排障挑战提供分步反馈和“重做本题”。

**模拟集群现在支持**

- 3 台机器（2 台各 8 张 A100 + 1 台纯 CPU）、16 张卡，可切换为 **MIG 切片**（每卡 7 份）或**时间切片**（每卡 4 份）
- Deployment 的副本对账、自愈、配额约束下的失败重试
- Service：selector → endpoints 实时计算、ClusterIP / NodePort / LoadBalancer
- 调度：标签、nodeSelector、taint / toleration、requests vs limits、扩展资源名匹配
- 多租户：Namespace、ResourceQuota、NetworkPolicy（叠加放行语义）
- 容器内 `curl` 模拟：真实走过 Service → endpoint → namespace 策略

![第 3 章：Service 与 endpoints](docs/screenshots/chapter-3-service.png)

| 第 5 章：MIG 切片 | 第 6 章：YAML 编辑器 |
| --- | --- |
| ![MIG](docs/screenshots/chapter-5-mig.png) | ![编辑器](docs/screenshots/editor.png) |

![进度页](docs/screenshots/progress.png)

![课程安排](docs/screenshots/curriculum.png)

![第 2 章：滚动更新进行中](docs/screenshots/chapter-2-rollout.png)

| 第 7 章：Ingress 与 SLB | 第 8 章：HTTPS 与 cert-manager |
| --- | --- |
| ![Ingress](docs/screenshots/chapter-7-ingress.png) | ![TLS](docs/screenshots/chapter-8-tls.png) |

---

## 真实集群沙箱

模拟器教「为什么」，沙箱让你真的上手。做法是：你本机跑一个一次性的 kind 集群，再起一个只监听 `127.0.0.1` 的小代理，浏览器通过它执行真正的 `kubectl`。

```bash
kind create cluster --name k8slab --config sandbox/kind-cluster.yaml
node sandbox/check.mjs      # 只读检查 + 建 k8slab 命名空间
node sandbox/server.mjs     # 127.0.0.1:8787
```

打开 `#/sandbox` 点「重新检测」即可。代理的规则（写在 `sandbox/server.mjs` 里）：

- **从不经过 shell**：`kubectl` 用 argv 数组直接执行
- 只允许 `get/describe/logs/events/top`、`apply`（YAML 走校验）、`scale/rollout/set image/delete`
- 强制限定在 `k8slab` 命名空间；拒绝对其它命名空间、`-A`、以及 Node / Namespace / ClusterRole 这类集群级资源的操作
- 拒绝 `exec`、`port-forward`、`create`、`patch`、`drain`、`apply -f <任意路径>`
- 单条命令 20 秒超时，输出截断，请求体上限 60 KB
- 不碰任何云端凭据：风险面就是你自己的那个一次性集群

细节和排障见 [SANDBOX.md](SANDBOX.md)。

![沙箱页面](docs/screenshots/sandbox.png)

---

## 项目结构

```
src/
├── main.ts                  # 挂载 + 启动模拟器时钟
├── router.ts                # hash 路由：/ 、/chapter/:slug 、/progress
├── styles/main.css          # 设计令牌 + 全部样式（无 CSS 框架）
├── i18n/index.ts            # 中英双语：locale 状态 + 文案字典 + l()/ll() 辅助
├── content/                 # 内容即数据：改文字不用碰组件
│   ├── ch1..ch8.ts          # 章节：小节、表格、实验（含 check 断言）、测验
│   ├── index.ts             # 章节列表 + 8 章学习地图
│   └── types.ts
├── sim/                     # 迷你 K8s
│   ├── types.ts             # KNode / KPod / KDeployment / KService / KQuota / KNetworkPolicy
│   ├── cluster.ts           # 状态、调度器、控制器、配额、网络策略、相位机、事件
│   ├── kubectl.ts           # 命令解释器
│   ├── yamlParse.ts         # 自写 YAML 子集解析器（带行号报错）
│   ├── yaml.ts              # 极简 YAML 序列化 + 语法高亮
│   ├── editorStore.ts       # 编辑器缓冲区 + apply
│   ├── manifests.ts         # 实验用的示例 YAML（支持多文档）
│   ├── inspect.ts           # 把选中的对象渲染成 YAML
│   ├── format.ts            # age/cpu/mem/百分比/租户配色
│   └── bus.ts               # 实验列表 → 终端的桥
├── composables/
│   ├── useProgress.ts       # 跨标签页共享实验进度、测验草稿和成绩（localStorage）
│   └── useStepper.ts        # 动画步进器
├── components/
│   ├── TopBar.vue / LabPanel.vue / ClusterCanvas.vue / NodeCard.vue / PodChip.vue
│   ├── TerminalPane.vue     # 自建终端（历史、Tab 补全、常用命令）
│   ├── YamlPane.vue         # 选中对象 / 示例文件的只读 YAML
│   ├── EditorPane.vue       # 可编辑 YAML（高亮 + 行号 + apply）
│   ├── ExperimentList.vue / QuizCard.vue / QuizRunner.vue
│   └── LifecycleAnim.vue / SchedulerAnim.vue / ControlLoopAnim.vue / AnimFrame.vue
├── views/HomeView.vue / ChapterView.vue / CurriculumView.vue
│         ProgressView.vue / SandboxView.vue
├── components/TrafficFlow.vue   # 首页的「请求 → Service → Pod」动态演示带
├── sandbox/client.ts        # 浏览器 ↔ 本地代理（只连 127.0.0.1）
sandbox/
├── server.mjs               # 零依赖代理：白名单、命名空间钉死、YAML 校验、超时
├── check.mjs                # 检查 kubectl / 集群 / 命名空间
├── kind-cluster.yaml        # 一次性 kind 集群（3 节点，纯 CPU）
└── manifests/demo-app.yaml  # 沙箱用的 CPU 工作负载
test/
├── sim.test.ts              # 模拟器、YAML 解析器、内容的断言测试（52 项）
├── sandbox.test.mjs         # 沙箱代理的断言测试（18 项，桩 kubectl）
├── ui.mjs                   # CDP 驱动的端到端测试（60+ 项断言）
└── shot.mjs                 # 截图小工具（调试用）
```

---

## 模拟器是怎么工作的

状态是一个 `reactive()` 对象，一个 500ms 的时钟在推进它：

```
每 500ms
 ├─ reconcileDeployments()   # 实际副本数 ≠ 期望 → 创建 / 删除（会撞配额）
 ├─ schedulePods()           # Pending 的 Pod：过滤节点（资源/标签/taint/资源名）→ 打分 → 绑定
 └─ advancePods()            # ContainerCreating → Running（或 ImagePullBackOff）
```

- **调度**：过滤（CPU / 内存 / 扩展资源够不够、nodeSelector 匹配、taint 是否容忍、**资源名是否一致**）→ 打分（已用卡少的优先，形成跨机铺开）。失败时事件里写真实风格的 `0/3 nodes are available: 3 Insufficient nvidia.com/gpu.`
- **GPU 模型**：每台节点有 `gpuMode`（whole / mig / shared）和 `slicesPerCard`（1 / 7 / 4）。容量 = 卡数 × 每卡份数，资源名随模式变化（`nvidia.com/gpu` 或 `nvidia.com/mig-1g.5gb`）。切模式会驱逐该节点上的 Pod —— 和真实世界一样，是破坏性操作。
- **Service**：endpoints = 「同 namespace + Running + 标签匹配」，每次渲染实时计算，所以扩缩容、改 selector、Pod 重建都会立刻反映。
- **NetworkPolicy**：默认全通；一旦有策略选中目标 Pod，就只放行 `allowFrom` 里的 namespace（叠加放行语义，和真实 k8s 一致）。
- **ResourceQuota**：在 Pod 创建入口拦截，连控制器发起的创建也会失败，只在事件里留 `FailedCreate` —— 这正是「副本数对不上」的常见原因。
- **镜像失败**：示例 YAML 里的注解 `sim.k8slab.io/fail-image-pull: "true"` 让模拟器把镜像拉取判为失败。

### 终端支持的命令

```
kubectl get nodes [-o wide] [--show-labels]
kubectl get pods [-A] [-n ns] [-o wide]
kubectl get deploy|svc|endpoints|quota|netpol|events|ns [(-A|-n)]
kubectl describe pod|node|deploy|svc|quota <name>
kubectl apply -f <file>            # 支持多文档、editor.yaml
kubectl delete pod|deploy|svc|quota|netpol <name>
kubectl scale deploy <name> --replicas=N
kubectl exec <pod|deploy/x> -n <ns> -- curl <service>[.<ns>]
kubectl taint node <name> <key>=<value>:NoSchedule
kubectl label node <name> <key>=<value>      # 含 mig.config / time-slicing.replicas
kubectl rollout status|history|undo deploy/<name>
kubectl set image deploy/<name> app=<image>
kubectl get ingress|certificate|issuer|secret [-A] [-n ns]
kubectl describe ingress|certificate <name>
kubectl get gatewayclass|gateway|httproute
kubectl describe gateway|httproute <name>
kubectl exec <pod> -- curl https://<host><path>   # 走 Ingress / TLS
kubectl simulate certificate-expiry <cert>        # 模拟器专用
kubectl logs <pod> | version | help
help  clear  ls  cat <file>
```

故意保留了几处「教学陷阱」：不带 `-n` 时只查 `default`（并给出提示）、`kubectl create` 会被引导到声明式 `apply`、少写 `kubectl` 前缀会提示但不报错。

### 示例 YAML 文件

| 文件 | 内容 |
| --- | --- |
| `tenant-a-pod.yaml` / `tenant-b-pod.yaml` | 裸 Pod，1 张 / 2 张卡 |
| `oversized-pod.yaml` | 要 9 张卡（永远 Pending） |
| `broken-image-pod.yaml` | 私有仓库镜像拉取失败 |
| `tenant-a-deployment.yaml` / `tenant-b-deployment.yaml` | 副本与卡池竞争 |
| `tenant-a-web-v2.yaml` / `tenant-a-web-broken.yaml` | 滚动更新到 2.0 / 新镜像拉不下来的失败发布 |
| `tenant-a-app.yaml` | 一个文件里 Deployment + Service（多文档） |
| `tenant-a-service-typo.yaml` | selector 写错的 Service |
| `tenant-a-service-lb.yaml` | type: LoadBalancer |
| `tenant-a-pin-node02.yaml` / `tenant-a-pin-h100.yaml` | nodeSelector 正确 / 永不可满足 |
| `tenant-a-heavy-deploy.yaml` | requests 24 核 → 一台机器只放得下一个 |
| `tenant-a-taint-test.yaml` / `tenant-b-tolerated-pod.yaml` | taint 与 toleration 两侧 |
| `gpu-fill-node01.yaml` / `mig-tenant-pod.yaml` / `whole-card-pod.yaml` | 整卡打满 / MIG 切片 / 资源名不匹配 |
| `tenant-b-app.yaml` | 另一个租户的工作负载 |
| `tenant-a-quota.yaml` | ResourceQuota |
| `tenant-a-netpol-deny.yaml` / `tenant-a-netpol-allow-tb.yaml` | 拒绝所有入站 / 放行 tenant-b |
| `tenant-a-ingress.yaml` / `tenant-a-ingress-wrong-path.yaml` / `tenant-a-ingress-ghost.yaml` | 正常路由 / 路径 404 / 后端 503 |
| `web-gateway.yaml` / `web-httproute-broken.yaml` | HTTP 监听器 / 后端引用错误，修复后在模拟器中验证 HTTP 200 |
| `tenant-b-ingress.yaml` | 第二个租户，同一个 SLB 地址 |
| `letsencrypt-issuer.yaml` / `shop-cert.yaml` | ClusterIssuer 与证书申请 |
| `shop-cert-wrong-host.yaml` / `shop-cert-bad-issuer.yaml` | 域名不匹配 / issuer 不存在 |
| `tenant-a-ingress-tls.yaml` | 给 Ingress 挂上 tls 段 |

这些文件是「唯一数据源」：YAML 视图、`cat`、`kubectl apply`、编辑器载入都从同一份 `docs` 生成，`pnpm test` 里还有一条「每个示例文件都能被解析器原样读回」的断言。

---

## 加一章要改什么

1. `src/content/chN.ts`：写 `sections`（含 `anim?`、`code?`、`table?`）、`experiments`（`commands: string[]` + `check: () => boolean`）、`quiz`（choice / multi / order）
2. `src/content/index.ts`：加进 `chapters`，并把 `roadmap` 里那一项的 `slug` 填上
3. 需要新的实验对象就在 `src/sim/manifests.ts` 加一个 manifest；需要新命令就在 `src/sim/kubectl.ts` 加分支
4. 需要新动画就写个组件，接到 `ChapterView` 里的 `v-if` 分支

`check()` 直接读模拟器状态，所以新实验条件不需要额外脚手架：

```ts
check: () => {
  const svc = findService('tenant-a-web', 'tenant-a')
  return !!svc && endpointsOf(svc).length === 3
}
```

---

## 哪些是真的，哪些是假的

**真的**：命令语法、YAML 结构与字段语义、Pod 是最小单位、Deployment 的自愈与排队、requests 决定调度、taint/toleration 与 nodeSelector 的作用、扩展资源名匹配、MIG 与时间切片的容量差异、配额拦截控制器、NetworkPolicy 的白名单语义、`describe` 输出的结构。

**模拟的**：`IP`（Service 的 ClusterIP 是模拟的，Pod IP 由 uid 推导）、日志内容、`AGE` 基准、显存数值、`restarts` 计数、镜像拉取耗时、MIG 的真实算力比例（只按份数算）。

这个取舍是刻意的：教学要的是**因果链清晰**，不是完整的仿真。真实集群留到后续「连一个真集群」的进阶阶段。

---

## 设计取舍

- **不连真实集群**：学员零安装、零成本、不会把环境玩坏；错误是安全的，而错误恰恰是最好的老师。
- **不用 xterm.js**：自建终端只有百余行，但能做教学上的事——点按钮执行命令、历史、Tab 补全、把结果和画布动画联动。
- **自写 YAML 解析器**：约 250 行，换来「错误带行号」「没有额外依赖」「解析规则和教学内容完全一致」。
- **不用 CSS 框架**：一个 `main.css` 管全部，设计令牌统一，深色主题 + 租户配色由 `nsColor()` 驱动。
- **不用 `vue-i18n`**：`{ zh, en }` 字面量 + `l()` 足够，且类型安全、零运行时开销。终端输出保持英文（真实 `kubectl` 就是英文的）。
- **内容与组件分离**：章节文案、实验、测验都是数据，改文案不用碰组件。

---

## 路线图

课程包含 **第 1–8 章（55 个实验）** 和 **真实集群沙箱**（kind + 本地代理）。

下一步：沙箱与章节打通（每个实验都能「在真集群上再跑一次」）、多用户托管沙箱（需要真正的隔离与计费）、以及 GPU 相关的进阶专题（多卡训练、拓扑感知调度）。
