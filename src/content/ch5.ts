import { actedOn, cluster, findDeployment, findPod, gpuCapacity, nodeUsage, observed, pendingPods, podsOfDeployment, runningOfDeployment } from '../sim/cluster'
import type { Chapter } from './types'

export const chapterGpu: Chapter = {
  slug: 'gpu',
  index: 5,
  minutes: 18,
  title: { zh: 'GPU 与卡池：一张卡怎么卖给多个人', en: 'GPUs and the card pool: selling one card to many' },
  subtitle: {
    zh: '整卡、MIG 切片、时间切片，以及它们的代价',
    en: 'Whole cards, MIG slices, time slicing — and what each one costs',
  },
  sections: [
    {
      id: 'unit',
      heading: { zh: '卡就是单位，整数才能调度', en: 'A card is the unit, and it must be an integer' },
      body: {
        zh: [
          '每台机器上的 NVIDIA device plugin 会把「我有 8 张 A100」这件事报告给 K8s，于是整个集群变成一个卡池：16 张卡，用了 3 张，剩 13 张。',
          'Pod 里写 nvidia.com/gpu: 1 就是「给我一张整卡」。不能写 0.5 —— 调度器只认整数，因为它做的是加减法，不是除法。',
          '整卡独占的好处是隔离干净：别人不可能碰到你的显存。代价是贵：一个只用了 20% 显存的推理服务，也占着整整 80GB。',
        ],
        en: [
          'The NVIDIA device plugin on each machine reports "I have 8 A100s" to Kubernetes, so the cluster becomes one pool: 16 cards, 3 in use, 13 free.',
          'Asking for nvidia.com/gpu: 1 in a Pod means "one whole card". You cannot ask for 0.5 — the scheduler only does integers, because it adds and subtracts rather than divides.',
          'Whole-card isolation is clean: nobody can touch your VRAM. The price is waste — an inference service using 20% of memory still holds all 80GB.',
        ],
      },
      tip: {
        zh: '卡池是有限的，而租户是无限的。这一章要解决的正是这个矛盾 —— 有三条路可走，各有各的代价。',
        en: 'Cards are finite, tenants are not. This chapter is about that tension, and the three ways out of it — each with a cost.',
      },
    },
    {
      id: 'pool',
      heading: { zh: '先把池子填满再说', en: 'Fill the pool first' },
      body: {
        zh: [
          '8 张卡的机器，装 8 个各要 1 张卡的 Pod，就满了。第 9 个 Pod 会 Pending —— 哪怕集群里另一台机器还空着 8 张。',
          '为什么？因为示例里用 nodeSelector 把它钉在了第一台机器上。这是租户场景里很常见的写法：为了性能，客户要求「我的副本都在同一台机器上」。',
          '这也是你作为平台方要提前算清楚的账：一台机器能装几个副本，决定了你能卖几个、卖多贵。',
        ],
        en: [
          'An 8-card machine filled by 8 Pods of one card each. The 9th Pod stays Pending — even though another machine still has 8 free.',
          'Why? Because the example pins it to the first machine with nodeSelector. That is a common request in rental setups: "keep all my replicas on the same machine" for performance.',
          'This is the arithmetic you owe your customers: how many replicas fit per machine decides how many you can sell and at what price.',
        ],
      },
    },
    {
      id: 'mig',
      heading: { zh: 'MIG：把一张卡切成 7 份', en: 'MIG: slice one card into seven' },
      body: {
        zh: [
          'A100 / H100 支持 MIG（Multi-Instance GPU）：在硬件层面把一张卡切成若干个独立实例，各自有独立的显存和计算单元。1g.5gb 就是「1/7 的算力 + 5GB 显存」。',
          '关键点是资源名变了：节点不再宣称自己有 nvidia.com/gpu，而是宣称有 56 个 nvidia.com/mig-1g.5gb。',
          '所以一个申请整卡的 Pod 去不了 MIG 节点 —— 不是容量不够，而是资源名对不上。这一点很多人第一次会踩。',
        ],
        en: [
          'A100 / H100 support MIG (Multi-Instance GPU): the card is divided in hardware into independent instances, each with its own memory and compute slices. 1g.5gb means "1/7 of the compute and 5GB of memory".',
          'The crucial detail is that the resource name changes: the node no longer advertises nvidia.com/gpu but 56 units of nvidia.com/mig-1g.5gb.',
          'So a whole-card Pod cannot go to a MIG node — not for lack of capacity, but because the resource names do not match. This trips up almost everyone the first time.',
        ],
      },
      table: {
        headers: {
          zh: ['模式', '资源名', '隔离', '适合'],
          en: ['Mode', 'Resource name', 'Isolation', 'Good for'],
        },
        rows: [
          {
            zh: ['整卡', 'nvidia.com/gpu', '强（独占显存）', '训练、显存吃满的任务'],
            en: ['Whole card', 'nvidia.com/gpu', 'strong (exclusive VRAM)', 'training, memory-hungry jobs'],
          },
          {
            zh: ['MIG 切片', 'nvidia.com/mig-1g.5gb', '较好（硬件分区）', '小模型推理、开发环境'],
            en: ['MIG slice', 'nvidia.com/mig-1g.5gb', 'good (hardware partition)', 'small inference, dev environments'],
          },
          {
            zh: ['时间切片', 'nvidia.com/gpu（容量翻倍）', '弱（共享显存）', '低负载的演示、测试'],
            en: ['Time slicing', 'nvidia.com/gpu (larger capacity)', 'weak (shared VRAM)', 'low-load demos and tests'],
          },
        ],
      },
    },
    {
      id: 'shared',
      heading: { zh: '时间切片：便宜，但是共享', en: 'Time slicing: cheap but shared' },
      body: {
        zh: [
          '时间切片（time slicing）是软件方案：一张卡由多个 Pod 轮流使用，K8s 看到的是「这张卡可以放 4 个 Pod」。',
          '显存没有隔离 —— 一个租户的进程吃满显存，别人的进程就直接 OOM。计算也是抢的：邻居在跑大 batch，你的延迟就上去了。',
          '这就是「noisy neighbor」问题。它适合演示、测试、低负载场景；不适合把两个互不信任的付费客户放在同一张卡上。',
        ],
        en: [
          'Time slicing is a software trick: several Pods take turns on one card, and Kubernetes sees "this card can host 4 Pods".',
          'VRAM is not isolated — one tenant filling memory OOMs the others. Compute is contended too: a neighbour running big batches pushes your latency up.',
          'That is the noisy-neighbour problem. Fine for demos, tests and low load; not fine for two paying customers who do not trust each other.',
        ],
      },
      tip: {
        zh: '合规定价的做法：整卡卖训练客户，MIG 切片卖中小推理客户，时间切片只留给内部和测试。',
        en: 'A sane product split: whole cards for training customers, MIG slices for small and mid-size inference, time slicing reserved for internal and test use.',
      },
    },
    {
      id: 'ops',
      heading: { zh: '改配置会让上面的 Pod 重来', en: 'Reconfiguring a node restarts what is on it' },
      body: {
        zh: [
          '把一台机器的 GPU 模式从整卡改成 MIG，不是热切换：上面的 Pod 会被删除、重新调度。真实集群里你要先 cordon + drain。',
          '所以这件事要么在机器上线前定好，要么挑维护窗口做。客户跑到一半的训练任务，会从头再来一遍。',
          '记住这条：GPU 的「形态」是节点级配置，不是 Pod 级参数。',
        ],
        en: [
          'Switching a machine from whole cards to MIG is not a hot swap: the Pods on it get deleted and rescheduled. In a real cluster you would cordon and drain first.',
          'So decide before the machine goes into service, or do it in a maintenance window. A training job halfway through starts over.',
          'Remember: the "shape" of a GPU is node-level configuration, not a per-Pod parameter.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'fill',
      title: { zh: '把一台机器塞满', en: 'Fill one machine' },
      goal: {
        zh: '让 gpu-fill 的 8 个副本全部跑在 gpu-node-01 上，占满它的 8 张卡。',
        en: 'Get all 8 gpu-fill replicas running on gpu-node-01, using all 8 cards.',
      },
      commands: ['kubectl apply -f gpu-fill-node01.yaml'],
      hint: {
        zh: '用 kubectl get nodes -o wide 看 GPU (units) 列，应该是 8/8。',
        en: 'Check the GPU (units) column from kubectl get nodes -o wide — it should read 8/8.',
      },
      check: () => {
        const d = findDeployment('gpu-fill', 'tenant-a')
        if (!d || !actedOn('gpu', 'apply', 'Deployment', d.name, d.namespace)) return false
        const pods = runningOfDeployment(d)
        return pods.length === 8 && pods.every((p) => p.node === 'gpu-node-01')
      },
    },
    {
      id: 'overflow',
      title: { zh: '再要 4 个，就排队了', en: 'Ask for 4 more and queue' },
      goal: {
        zh: '把副本扩到 12，观察 8 个 Running、4 个 Pending。',
        en: 'Scale to 12 and watch 8 run while 4 wait in Pending.',
      },
      commands: ['kubectl scale deploy gpu-fill --replicas=12 -n tenant-a'],
      hint: {
        zh: '机器被 nodeSelector 钉死了，所以第二台机器的 8 张卡帮不上忙。这正是「卖超了」的样子。',
        en: 'nodeSelector pins the deployment to one machine, so the other 8 cards cannot help. This is what overselling looks like.',
      },
      check: () => {
        const d = findDeployment('gpu-fill', 'tenant-a')
        if (!d || !actedOn('gpu', 'scale', 'Deployment', d.name, d.namespace, d.replicas)) return false
        return d.replicas >= 12 && runningOfDeployment(d).length === 8 && podsOfDeployment(d).filter((p) => p.phase === 'Pending').length === 4
      },
    },
    {
      id: 'mig',
      title: { zh: '把另一台改成 MIG', en: 'Turn the other machine into MIG' },
      goal: {
        zh: '给 gpu-node-02 打上 MIG 配置标签，让它变成 56 份 1g.5gb 切片。',
        en: 'Label gpu-node-02 into MIG mode so it advertises 56 slices of 1g.5gb.',
      },
      commands: ['kubectl label node gpu-node-02 nvidia.com/mig.config=all-1g.5gb'],
      hint: {
        zh: '然后 kubectl describe node gpu-node-02，看 Allocatable 里的资源名变成了 nvidia.com/mig-1g.5gb。',
        en: 'Then kubectl describe node gpu-node-02 and watch the allocatable resource name become nvidia.com/mig-1g.5gb.',
      },
      check: () => {
        const node = cluster.nodes.find((n) => n.name === 'gpu-node-02')
        return actedOn('gpu', 'label', 'Node', 'gpu-node-02', 'default', 'nvidia.com/mig.config=all-1g.5gb') && !!node && node.gpuMode === 'mig' && gpuCapacity(node) === 56
      },
    },
    {
      id: 'mig-pod',
      title: { zh: '用一份切片跑个小任务', en: 'Run a small job on one slice' },
      goal: {
        zh: '让 mig-job 调度到 gpu-node-02，只占 1 份切片。',
        en: 'Schedule mig-job onto gpu-node-02 holding a single slice.',
      },
      commands: ['kubectl apply -f mig-tenant-pod.yaml'],
      hint: {
        zh: '它申请的是 nvidia.com/mig-1g.5gb: 1，所以只能去 MIG 节点。',
        en: 'It asks for nvidia.com/mig-1g.5gb: 1, so only a MIG node can take it.',
      },
      check: () => {
        const pod = findPod('mig-job', 'tenant-a')
        return actedOn('gpu', 'apply', 'Pod', 'mig-job', 'tenant-a') && !!pod && pod.phase === 'Running' && pod.node === 'gpu-node-02' && pod.gpuIndices.length === 1
      },
    },
    {
      id: 'mismatch',
      title: { zh: '整卡 Pod 上不去 MIG 机器', en: 'A whole-card Pod cannot use a MIG node' },
      goal: {
        zh: '创建一个要整卡的 Pod，观察它 Pending —— 哪怕 MIG 机器上有 55 份空闲切片。',
        en: 'Create a whole-card Pod and watch it stay Pending even with 55 free slices on the MIG node.',
      },
      commands: ['kubectl apply -f whole-card-pod.yaml', 'kubectl describe pod whole-card-job -n tenant-b'],
      hint: {
        zh: 'describe 里的 FailedScheduling 会写 Insufficient nvidia.com/gpu —— 注意它说的资源名和 MIG 的资源名不是一个东西。',
        en: 'FailedScheduling says Insufficient nvidia.com/gpu — note that this resource name is not the MIG one.',
      },
      check: () => {
        const pod = findPod('whole-card-job', 'tenant-b')
        return !!pod && pod.phase === 'Pending' && /nvidia\.com\/gpu/.test(pod.message) &&
          observed('gpu', (entry) => entry.kind === 'pod-description' && entry.name === pod.name &&
            entry.namespace === pod.namespace && entry.phase === 'Pending' && !!entry.message?.includes('nvidia.com/gpu'))
      },
    },
    {
      id: 'timeslice',
      title: { zh: '打开时间切片，排队一次清空', en: 'Enable time slicing and clear the queue' },
      goal: {
        zh: '给 gpu-node-01 打开 4 路时间切片，让所有 Pending 都跑起来。',
        en: 'Enable 4-way time slicing on gpu-node-01 so every Pending Pod starts.',
      },
      commands: ['kubectl label node gpu-node-01 nvidia.com/time-slicing.replicas=4'],
      hint: {
        zh: '容量从 8 变成 32：8 个副本 + 4 个排队 + 1 个整卡 Pod 全部装得下。代价是 4 个 Pod 共享一张卡。',
        en: 'Capacity jumps from 8 to 32, so 8 running + 4 queued + the whole-card Pod all fit. The cost: four Pods share each card.',
      },
      check: () => {
        const node = cluster.nodes.find((n) => n.name === 'gpu-node-01')
        if (!node || node.gpuMode !== 'shared' || !actedOn('gpu', 'label', 'Node', node.name, 'default', 'nvidia.com/time-slicing.replicas=4')) return false
        const onNode = nodeUsage(node).pods.filter((p) => p.phase === 'Running').length
        return pendingPods().length === 0 && onNode >= 12
      },
    },
  ],
  quiz: [
    {
      id: 'mig-compatibility',
      experimentId: 'mismatch',
      type: 'choice',
      q: {
        zh: '一台机器被切成 MIG 切片后，一个申请 nvidia.com/gpu: 1 的 Pod 会怎样？',
        en: 'After a machine is switched to MIG, what happens to a Pod requesting nvidia.com/gpu: 1?',
      },
      options: [
        { zh: '自动改成用一份切片', en: 'It silently gets one slice' },
        { zh: '调度不到这台机器，因为资源名不同', en: 'It cannot schedule there, because the resource name differs' },
        { zh: '报错退出', en: 'It fails with an error' },
      ],
      answer: 1,
      explain: {
        zh: '调度器只匹配资源名相同的节点。MIG 节点宣称的是 nvidia.com/mig-1g.5gb，所以整卡 Pod 会被过滤掉，最终 Pending —— 除非还有别的整卡机器有空。',
        en: 'The scheduler only matches nodes advertising the same resource. A MIG node advertises nvidia.com/mig-1g.5gb, so whole-card Pods are filtered out and end up Pending unless another whole-card machine has room.',
      },
    },
    {
      id: 'time-slicing-costs',
      experimentId: 'timeslice',
      type: 'multi',
      q: {
        zh: '时间切片有哪些代价？',
        en: 'What are the costs of time slicing?',
      },
      options: [
        { zh: '显存不隔离，别人的进程可能把你挤到 OOM', en: 'VRAM is not isolated; a neighbour can OOM you' },
        { zh: '计算资源互相抢，延迟不稳定', en: 'Compute is contended, so latency is unstable' },
        { zh: '不适合把互不信任的付费客户放在一张卡上', en: 'Unsuitable for paying customers who do not trust each other' },
        { zh: '会让物理卡的数量变多', en: 'It increases the number of physical cards' },
      ],
      answers: [0, 1, 2],
      explain: {
        zh: '时间切片只是让多个 Pod 轮流用同一张卡，物理卡一张也不会多。它卖的是「看起来更多的容量」，代价是隔离和稳定性。',
        en: 'Time slicing only lets several Pods take turns on the same card; it adds no hardware. You are selling "apparent capacity" and paying with isolation and stability.',
      },
    },
    {
      id: 'mig-setup-order',
      experimentId: 'mig-pod',
      type: 'order',
      q: {
        zh: '把「从整卡机器变成 MIG 机器」的正确步骤排序。',
        en: 'Order the steps to turn a whole-card machine into a MIG machine.',
      },
      items: [
        { zh: '把上面的 Pod 迁走（cordon + drain）', en: 'Move the Pods off it (cordon + drain)' },
        { zh: '修改节点的 GPU 配置（打标签 / 改 MIG 配置）', en: 'Change the node GPU configuration (label / MIG profile)' },
        { zh: '确认资源名和容量变化（describe node）', en: 'Confirm the new resource name and capacity (describe node)' },
        { zh: '创建申请 nvidia.com/mig-... 的 Pod', en: 'Create Pods that request nvidia.com/mig-...' },
      ],
      explain: {
        zh: '顺序对了才不会打断客户。真实集群里跳过 drain 直接改配置，等于让上面所有 Pod 被强杀再重建。',
        en: 'This order avoids interrupting customers. In a real cluster, changing the config without draining force-kills every Pod on the node and rebuilds them.',
      },
    },
  ],
}
