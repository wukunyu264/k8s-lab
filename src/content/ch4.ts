import { actedOn, cluster, findDeployment, findPod, observed, podsOfDeployment, runningOfDeployment } from '../sim/cluster'
import type { Chapter } from './types'

export const chapterScheduler: Chapter = {
  slug: 'scheduler',
  index: 4,
  minutes: 16,
  title: { zh: '调度器：为什么这个 Pod 落在那台机器上', en: 'The scheduler: why a Pod lands where it does' },
  subtitle: {
    zh: '标签、requests、taint 与 toleration',
    en: 'Labels, requests, taints and tolerations',
  },
  sections: [
    {
      id: 'how',
      heading: { zh: '调度器只做两件事：过滤、打分', en: 'The scheduler does two things: filter, then score' },
      body: {
        zh: [
          '每次有 Pod 处于 Pending，调度器就会为它跑一遍：先过滤掉「绝对不能用的机器」，再给剩下的机器打分，选最高分的那个，然后把 Pod 绑上去。',
          '过滤用硬条件：CPU / 内存 / GPU 够不够、标签匹配不匹配、taint 容不容忍。任何一条不满足，这台机器就出局。',
          '打分用软偏好：谁已经用得少就优先给谁。所以你会发现同样 8 张卡的两台机器，Pod 会均匀铺开，而不是把第一台塞满。',
        ],
        en: [
          'Whenever a Pod sits in Pending, the scheduler runs one pass: filter out machines that definitely cannot take it, score the rest, pick the best, and bind the Pod there.',
          'Filtering uses hard rules: enough CPU / memory / GPU, do the labels match, is the taint tolerated. Fail any one and the node is out.',
          'Scoring is a soft preference: whoever is less loaded wins. That is why two identical 8-card machines end up evenly used instead of one being packed first.',
        ],
      },
      tip: {
        zh: '调度只看 resources.requests，不看 limits。limits 是运行时的上限，requests 才是你「预定」的资源。',
        en: 'Scheduling looks at resources.requests, never limits. Limits cap runtime usage; requests are what you actually reserve.',
      },
    },
    {
      id: 'labels',
      heading: { zh: '标签是调度和运维的公共语言', en: 'Labels are the shared language' },
      body: {
        zh: [
          '每台机器都带着一堆标签：hostname、可用区、实例型号、GPU 型号。这些标签既是给调度器看的，也是给你自己看的。',
          'nodeSelector 是最简单的用法：列出几个键值，调度器只会考虑全部匹配的机器。写错一个键，Pod 就永远调度不出去 —— 而且不会自动纠正。',
          '排错时别只看 Pod：kubectl get nodes --show-labels 才是真相。真实的机器上，标签往往是运维流程打上去的，可能和你以为的不一样。',
        ],
        en: [
          'Every machine carries labels: hostname, zone, instance type, GPU model. They are read by the scheduler and by you.',
          'nodeSelector is the simplest use: list a few key/values and the scheduler only considers nodes where all of them match. One wrong key and the Pod never schedules — and never corrects itself.',
          'When debugging, do not stare at the Pod: kubectl get nodes --show-labels is the source of truth. In real clusters, labels are applied by automation and may not be what you assumed.',
        ],
      },
      code: {
        title: { zh: '用 nodeSelector 把 Pod 钉在某类机器上', en: 'Pinning a Pod to a class of machine' },
        yaml: `spec:
  nodeSelector:
    kubernetes.io/hostname: gpu-node-02
  containers:
    - name: trainer
      image: registry.local/pytorch:2.4-cuda12`,
      },
    },
    {
      id: 'requests',
      heading: { zh: 'requests 决定放哪台，limits 决定能跑多疯', en: 'Requests place it, limits cap it' },
      body: {
        zh: [
          '一个副本 requests.cpu = 24，意味着调度器认为它要占 24 核。32 核的机器放了一个之后，第二个就得去别处。',
          '这就是为什么「我机器明明还有空」的争辩经常无效：你的 Pod 是被 requests 挡住的。把 requests 调小，Pod 能塞进去，但运行时可能被 CPU 节流。',
          '一个常见错误是 requests 写 100m、limits 写 8 核 —— 看起来能塞很多，实际所有 Pod 都挤在同一台机器上抢 CPU。',
        ],
        en: [
          'A replica with requests.cpu = 24 tells the scheduler it needs 24 cores. Once a 32-core machine takes one, the second replica has to go elsewhere.',
          'That is why "but the machine clearly has room" is usually wrong: your Pod is blocked by requests. Lower requests and it fits, at the cost of being throttled at runtime.',
          'A classic mistake is requests 100m with limits of 8 cores — everything seems to fit, then every Pod piles onto the same machine fighting for CPU.',
        ],
      },
      tip: {
        zh: '只写 limits 不写 requests 时，Kubernetes 会把 limits 复制成 requests。所以我们的示例里两种写法效果一样。',
        en: 'If you set limits but no requests, Kubernetes copies limits into requests. That is why both styles behave the same in our examples.',
      },
    },
    {
      id: 'taints',
      heading: { zh: 'taint：机器的反面视角', en: 'Taints: the machine says no' },
      body: {
        zh: [
          '标签是「Pod 想挑机器」，taint 是「机器拒绝 Pod」。给节点打上 dedicated=tenant-b:NoSchedule，就意味着：除非你的 Pod 明确容忍这个标记，否则别上来。',
          'Pod 那边对应的东西叫 toleration。注意它叫「容忍」而不是「选择」：有 toleration 只代表你不被赶走，不代表你一定被安排上去。',
          '这两个机制配合起来，就是给大客户做专属节点的手法：把节点打上 taint，只让那个租户的 Pod 带 toleration。',
        ],
        en: [
          'Labels are "the Pod picks the machine"; taints are "the machine refuses Pods". Marking a node dedicated=tenant-b:NoSchedule means: unless your Pod explicitly tolerates this, stay away.',
          'The Pod-side counterpart is a toleration. Note the word: it tolerates, it does not select. Having a toleration only means you are not repelled, not that you are placed there.',
          'Together they are how you give a big customer a dedicated node: taint the machine, and only that tenant\'s Pods carry the toleration.',
        ],
      },
      code: {
        title: { zh: 'taint 与 toleration 两侧的写法', en: 'Both sides of the taint' },
        yaml: `# 节点侧
kubectl taint node gpu-node-02 dedicated=tenant-b:NoSchedule

# Pod 侧
spec:
  tolerations:
    - key: dedicated
      operator: Equal
      value: tenant-b
      effect: NoSchedule`,
      },
    },
    {
      id: 'debug',
      heading: { zh: 'Pending 的三种典型原因', en: 'Three classic reasons for Pending' },
      body: {
        zh: [
          '一、资源不够：0/3 nodes are available: 3 Insufficient nvidia.com/gpu。加机器或者减需求，没有别的解法。',
          '二、标签/选择器不匹配：didn\'t match Pod\'s node affinity/selector。这是配置错，不是容量问题，改 YAML 才能解决。',
          '三、taint 不 toleration：had untolerated taint。要么改节点，要么给 Pod 加 toleration。',
          '调度失败的全部原因都写在 FailedScheduling 事件里，用 kubectl describe pod 就能看到。看懂这条信息，比记住十个参数更有用。',
        ],
        en: [
          'One, not enough capacity: 0/3 nodes are available: 3 Insufficient nvidia.com/gpu. Add machines or lower demand; there is no third option.',
          'Two, labels/selectors do not match: didn\'t match Pod\'s node affinity/selector. That is a config bug, not a capacity problem; only a YAML change fixes it.',
          'Three, an untolerated taint: had untolerated taint. Change the node or give the Pod a toleration.',
          'Every scheduling failure explains itself in the FailedScheduling event, visible with kubectl describe pod. Reading that one message is worth more than memorising ten flags.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'labels',
      title: { zh: '先看清机器的标签', en: 'See what the machines actually carry' },
      goal: {
        zh: '列出所有节点和它们的标签，找到可用区和 GPU 型号。',
        en: 'List the nodes and their labels, and find the zone and GPU model.',
      },
      commands: ['kubectl get nodes --show-labels'],
      hint: {
        zh: '注意 topology.kubernetes.io/zone 和 nvidia.com/gpu.product 这两个标签，下一题要用。',
        en: 'Pay attention to topology.kubernetes.io/zone and nvidia.com/gpu.product; the next exercises use them.',
      },
      check: () => observed('scheduler', (entry) => entry.kind === 'node-list' && entry.labels),
    },
    {
      id: 'pin',
      title: { zh: '把 Pod 钉在指定机器上', en: 'Pin a Pod to a specific machine' },
      goal: {
        zh: '用 nodeSelector 让 pinned-job 落在 gpu-node-02，而不是被随便安排。',
        en: 'Use nodeSelector so pinned-job lands on gpu-node-02 instead of wherever.',
      },
      commands: ['kubectl apply -f tenant-a-pin-node02.yaml'],
      hint: {
        zh: 'apply 后用 kubectl get pods -n tenant-a -o wide 看 NODE 列。',
        en: 'After applying, check the NODE column with kubectl get pods -n tenant-a -o wide.',
      },
      check: () => {
        const pod = findPod('pinned-job', 'tenant-a')
        return actedOn('scheduler', 'apply', 'Pod', 'pinned-job', 'tenant-a') && !!pod && pod.node === 'gpu-node-02' && pod.phase === 'Running'
      },
    },
    {
      id: 'unsatisfiable',
      title: { zh: '写一个永远调度不出去的 selector', en: 'Write a selector that can never match' },
      goal: {
        zh: '申请 H100 型号的机器 —— 集群里没有，观察它是怎么卡住的。',
        en: 'Ask for an H100 — the cluster has none. Watch how it gets stuck.',
      },
      commands: ['kubectl apply -f tenant-a-pin-h100.yaml', 'kubectl describe pod h100-only -n tenant-a'],
      hint: {
        zh: 'describe 的最后一段 Events 里会写 didn\'t match Pod\'s node affinity/selector。',
        en: 'The Events block at the end of describe says didn\'t match Pod\'s node affinity/selector.',
      },
      check: () => {
        const pod = findPod('h100-only', 'tenant-a')
        return actedOn('scheduler', 'apply', 'Pod', 'h100-only', 'tenant-a') && !!pod && pod.phase === 'Pending' && /didn't match/.test(pod.message)
      },
    },
    {
      id: 'requests',
      title: { zh: 'requests 怎么决定落点', en: 'Let requests decide placement' },
      goal: {
        zh: '两个 24 核的副本跑起来，而且落在两台不同的机器上。',
        en: 'Get two 24-core replicas running on two different machines.',
      },
      commands: ['kubectl apply -f tenant-a-heavy-deploy.yaml'],
      hint: {
        zh: '32 核的机器放了一个 24 核的 Pod 之后只剩 8 核，第二个只能去别处。用 kubectl get pods -n tenant-a -o wide 验证。',
        en: 'After one 24-core Pod, a 32-core machine has 8 cores left, so the second must go elsewhere. Verify with kubectl get pods -n tenant-a -o wide.',
      },
      check: () => {
        const d = findDeployment('tenant-a-heavy', 'tenant-a')
        if (!d || !actedOn('scheduler', 'apply', 'Deployment', d.name, d.namespace)) return false
        const pods = runningOfDeployment(d)
        return pods.length === 2 && new Set(pods.map((p) => p.node)).size === 2
      },
    },
    {
      id: 'taint',
      title: { zh: '给节点打 taint，再让 Pod 撞一次', en: 'Taint a node, then hit it' },
      goal: {
        zh: '给 gpu-node-02 打上 taint，然后看没有 toleration 的 Pod 卡在 Pending。',
        en: 'Taint gpu-node-02, then watch a Pod without the toleration get stuck in Pending.',
      },
      commands: [
        'kubectl taint node gpu-node-02 dedicated=tenant-b:NoSchedule',
        'kubectl apply -f tenant-a-taint-test.yaml',
      ],
      hint: {
        zh: 'taint 之后 describe pod，Events 里会写 had untolerated taint {dedicated: tenant-b}。',
        en: 'After tainting, describe the pod — Events says had untolerated taint {dedicated: tenant-b}.',
      },
      check: () => {
        const node = cluster.nodes.find((n) => n.name === 'gpu-node-02')
        const d = findDeployment('tenant-a-taint-test', 'tenant-a')
        if (!node || !node.taints.length || !d || !actedOn('scheduler', 'taint', 'Node', node.name, 'default', 'dedicated=tenant-b:NoSchedule')) return false
        return podsOfDeployment(d).some((p) => p.phase === 'Pending' && /untolerated taint/.test(p.message))
      },
    },
    {
      id: 'toleration',
      title: { zh: '带上 toleration 就能上', en: 'With a toleration it fits' },
      goal: {
        zh: '让 dedicated-job 跑到被 taint 的 gpu-node-02 上。',
        en: 'Get dedicated-job onto the tainted gpu-node-02.',
      },
      commands: ['kubectl apply -f tenant-b-tolerated-pod.yaml'],
      hint: {
        zh: '它有对应的 toleration，同时用 nodeSelector 指名道姓要 node-02。',
        en: 'It carries the matching toleration, plus a nodeSelector that names node-02.',
      },
      check: () => {
        const pod = findPod('dedicated-job', 'tenant-b')
        return actedOn('scheduler', 'apply', 'Pod', 'dedicated-job', 'tenant-b') && !!pod && pod.node === 'gpu-node-02' && pod.phase === 'Running'
      },
    },
  ],
  quiz: [
    {
      id: 'cpu-requests',
      experimentId: 'requests',
      type: 'choice',
      q: {
        zh: '一个 Pod 的 requests.cpu 是 24，而某台 32 核机器已经用掉 12 核。调度器会怎么判断？',
        en: 'A Pod requests 24 CPUs while a 32-core machine already has 12 in use. What does the scheduler decide?',
      },
      options: [
        { zh: '放上去，运行时再限制它', en: 'Place it and throttle it at runtime' },
        { zh: '放不上去：只剩 20 核，不够 24', en: 'It does not fit: only 20 cores remain, less than 24' },
        { zh: '先放上去，不行再迁走', en: 'Place it first and migrate later if needed' },
      ],
      answer: 1,
      explain: {
        zh: '调度器按 requests 做加法规避超卖：剩余 20 < 请求 24，直接过滤掉这台机器。它不会「先放着试试」，Pod 会去别的机器或保持 Pending。',
        en: 'The scheduler sums requests to avoid oversubscription: 20 remaining is less than the 24 requested, so the node is filtered out. It never "tries and sees"; the Pod goes elsewhere or stays Pending.',
      },
    },
    {
      id: 'pending-reasons',
      experimentId: 'unsatisfiable',
      type: 'multi',
      q: {
        zh: '下面哪些情况会让 Pod 停留在 Pending？',
        en: 'Which of these keep a Pod in Pending?',
      },
      options: [
        { zh: 'nodeSelector 要求一个没有任何节点拥有的标签', en: 'nodeSelector asks for a label no node has' },
        { zh: '所有节点都带有这个 Pod 不容忍的 taint', en: 'Every node carries a taint the Pod does not tolerate' },
        { zh: 'requests 超过每台机器的剩余资源', en: 'Requests exceed the remaining resources on every node' },
        { zh: '镜像拉取失败', en: 'The image fails to pull' },
      ],
      answers: [0, 1, 2],
      explain: {
        zh: '镜像拉不下来时 Pod 已经绑定到节点了，状态是 ImagePullBackOff，不是 Pending。Pending 专指「还没找到机器」。',
        en: 'A failed image pull means the Pod is already bound to a node — that is ImagePullBackOff, not Pending. Pending specifically means "no node yet".',
      },
    },
    {
      id: 'scheduling-order',
      experimentId: 'pin',
      type: 'order',
      q: {
        zh: '把调度器处理一个新 Pod 的过程排序。',
        en: 'Order what the scheduler does with a new Pod.',
      },
      items: [
        { zh: '过滤掉资源不足、标签不匹配、taint 不容忍的节点', en: 'Filter out nodes with insufficient resources, mismatched labels or untolerated taints' },
        { zh: '给剩下的候选节点打分', en: 'Score the remaining candidate nodes' },
        { zh: '选出得分最高的一台', en: 'Pick the highest scoring one' },
        { zh: '把 Pod 绑定到该节点，分配具体的卡', en: 'Bind the Pod there and allocate the specific cards' },
      ],
      explain: {
        zh: '过滤是硬条件，打分是软偏好。所有候选都被过滤掉时，Pod 就 Pending，并把原因写进 FailedScheduling 事件。',
        en: 'Filtering is hard, scoring is soft. If filtering removes every candidate the Pod stays Pending and the reason lands in a FailedScheduling event.',
      },
    },
  ],
}
