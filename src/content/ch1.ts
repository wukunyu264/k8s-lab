import { actedOn, findPod, observed } from '../sim/cluster'
import type { Chapter } from './types'

export const chapterPod: Chapter = {
  slug: 'pod',
  index: 1,
  minutes: 14,
  title: { zh: 'Pod：最小的调度单位', en: 'Pods: the smallest scheduling unit' },
  subtitle: {
    zh: '一个容器跑起来之前，K8s 到底做了什么',
    en: 'What Kubernetes actually does before your container runs',
  },
  sections: [
    {
      id: 'web-intro',
      heading: { zh: '用普通 Web 应用入门', en: 'Start with a simple web app' },
      body: {
        zh: ['先用 Nginx 运行一个纯 CPU 的 Pod，观察它怎么从 Pending 变成 Running。接下来两章会用同一个镜像练习副本和访问。'],
        en: ['Start a CPU-only Nginx Pod and watch it go from Pending to Running. The next two chapters use the same image to practice replicas and networking.'],
      },
    },
    {
      id: 'scene',
      heading: { zh: '先把场景摆出来', en: 'Set the scene' },
      body: {
        zh: [
          '你在做 GPU 算力租赁。一个客户发消息：「今晚要跑一晚训练，给我一张 A100。」',
          '你不能真的把一整台服务器交给他——太浪费，也太危险，而且他真正想要的只是「一张卡 + 一块能跑代码的地方」。',
          'Kubernetes 给你的答案是一个小隔间：一个 Pod。',
        ],
        en: [
          'You rent out GPU capacity. A customer messages you: "I need one A100 for a training run tonight."',
          'You are not going to hand over an entire server — too wasteful, too risky, and all they really want is one card plus a place to run their code.',
          'Kubernetes answers with a small private room: a Pod.',
        ],
      },
    },
    {
      id: 'what',
      heading: { zh: 'Pod 是什么', en: 'What a Pod is' },
      body: {
        zh: [
          'Pod 是 Kubernetes 里最小的调度单位。你不是在「运行容器」，你创建 Pod，Pod 里装着容器。',
          '为什么多一层？因为真实应用常常需要几个必须待在一起的进程，例如一个训练进程 + 一个日志收集侧车。它们要共享网络和存储，必须像邻居一样住在同一个隔间。',
          '对绝大多数场景，一个 Pod = 一个容器。记住这句就够用了。',
        ],
        en: [
          'A Pod is the smallest unit Kubernetes schedules. You do not "run a container" — you create a Pod, and the Pod holds the container.',
          'Why the extra layer? Real applications often need processes that must stay together, like a training job plus a log-shipping sidecar. They share the network and volumes, so they have to live in the same room.',
          'For the vast majority of workloads, one Pod = one container. That sentence is enough to start with.',
        ],
      },
      analogy: {
        title: { zh: '集装箱的比喻', en: 'Think in containers' },
        text: {
          zh: '货物是容器，集装箱是 Pod。码头（K8s）只搬集装箱，不会一件件搬货物；同一个箱子里的货物共享位置、电源和网络。你也不需要关心集装箱被放到哪个泊位——那是调度器的工作。',
          en: 'Your cargo are the containers; the shipping container is the Pod. The port (Kubernetes) moves containers, not individual boxes; everything inside one container shares a location, power and network. You also do not decide which berth it lands on — that is the scheduler.',
        },
      },
      tip: {
        zh: 'Pod 是最小单位，但「谁来保证它一直活着」不是 Pod 自己的事 —— 那是下一章 Deployment 的职责。',
        en: 'The Pod is the smallest unit, but keeping it alive is not the Pod\'s job — that belongs to Deployments, in the next chapter.',
      },
    },
    {
      id: 'lifecycle',
      heading: { zh: '一个 Pod 的一生', en: 'The life of a Pod' },
      body: {
        zh: [
          '创建之后，Pod 会依次经过几个状态。以后你排错时，90% 的时间都花在看它卡在哪个状态、以及为什么。',
          'Pending：调度器还没给它找到合适的机器，可能 CPU 不够，也可能 GPU 不够。',
          'ContainerCreating：它已经有家了，正在拉镜像、挂载卷、启动容器。',
          'Running：容器跑起来了，开始干活。',
          'ImagePullBackOff：镜像拉不下来。私有仓库没配 imagePullSecrets 是最常见的原因。',
        ],
        en: [
          'Once created, a Pod walks through a few states. Later, you will spend 90% of debugging time asking which state it is stuck in, and why.',
          'Pending: the scheduler has not found a machine for it yet — maybe not enough CPU, maybe not enough GPU.',
          'ContainerCreating: it has a home and is pulling the image, mounting volumes and starting the container.',
          'Running: the container is up and working.',
          'ImagePullBackOff: the image cannot be pulled. A private registry without imagePullSecrets is the usual suspect.',
        ],
      },
      anim: 'lifecycle',
      tip: {
        zh: '状态是事实，事件（Events）是原因。卡住的时候，去 kubectl describe 看 Events 那一段。',
        en: 'The status tells you what; Events tell you why. When something is stuck, read the Events block from kubectl describe.',
      },
    },
    {
      id: 'gpu',
      heading: { zh: 'GPU 是一张卡，不是一撮算力', en: 'A GPU is a card, not a sprinkle of compute' },
      body: {
        zh: [
          '在 Pod 里申请 GPU 的写法很朴素，写在容器的 resources 里：',
          '注意它只能写在 limits 下。GPU 属于「扩展资源」，扩展资源不能单独写 requests，K8s 会把 limits 同时当作 requests。',
          '只能写整数。你想要「半张卡」，默认的 Kubernetes 给不了 —— 整张卡独占，这既是限制，也是隔离最干净的方式。',
          '卡从哪来？每台机器上的 NVIDIA device plugin 把「我这有几张卡、型号是什么」报告给 K8s。于是整个集群变成一个卡池，你只需要说要几张。',
        ],
        en: [
          'Asking for a GPU inside a Pod is disarmingly plain — it lives in the container resources:',
          'Note that it only goes under limits. GPUs are "extended resources", which cannot carry a requests value of their own; Kubernetes treats limits as requests for them.',
          'It must be an integer. Half a card is not something vanilla Kubernetes can give you — one whole card per container, which is both a constraint and the cleanest form of isolation.',
          'Where do cards come from? The NVIDIA device plugin on each machine reports "I have this many cards, of this model" to Kubernetes. The cluster becomes one pool of cards and you just state how many you need.',
        ],
      },
      code: {
        title: { zh: '在 Pod 里申请一张 GPU', en: 'Requesting one GPU in a Pod' },
        yaml: `resources:
  limits:
    nvidia.com/gpu: 1`,
        caption: {
          zh: '扩展资源的键名是「厂商/资源名」，nvidia.com/gpu 由 device plugin 注册。',
          en: 'Extended resource keys are "vendor/resource"; nvidia.com/gpu is registered by the device plugin.',
        },
      },
      anim: 'scheduler',
      tip: {
        zh: '真实的租户场景里，卡不够的时候 Pod 会一直 Pending。Pending 不是报错，是排队 —— 这个区别很重要。',
        en: 'In a real rental cluster, a Pod with no free card simply stays Pending forever. Pending is a queue, not an error — an important distinction.',
      },
    },
    {
      id: 'fragile',
      heading: { zh: '裸 Pod 不结实', en: 'A bare Pod is fragile' },
      body: {
        zh: [
          '刚才你亲手删掉了一个 Pod，它就这么消失了，没有任何东西把它拉回来。',
          '生产环境里这不可接受：机器重启、进程崩溃、节点被摘除，服务就没了。',
          '所以真实项目几乎不直接创建 Pod，而是让 Deployment 帮我们管理「应该有几个、长什么样」。这就是下一章。',
        ],
        en: [
          'You just deleted a Pod by hand and it vanished — nothing brought it back.',
          'That is unacceptable in production: a reboot, a crash or a drained node would take the service with it.',
          'Which is why real projects almost never create Pods directly. They let a Deployment own "how many, and what they look like". That is the next chapter.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'web-pod',
      title: { zh: '入门 · 运行一个 Web Pod', en: 'Start here · Run a web Pod' },
      goal: { zh: '让 default 命名空间中的 web-demo Pod 进入 Running 状态。', en: 'Get the web-demo Pod in the default namespace to Running.' },
      commands: ['kubectl apply -f web-demo-pod.yaml', 'kubectl get pods'],
      hint: { zh: '刚提交时可能看到 Pending，等调度和镜像准备完成后再查一次。', en: 'The Pod may start in Pending. Check again once scheduling and image preparation finish.' },
      check: () => actedOn('pod', 'apply', 'Pod', 'web-demo') && findPod('web-demo', 'default')?.phase === 'Running',
    },
    {
      id: 'pool',
      title: { zh: '看看卡池有多大', en: 'Size up the GPU pool' },
      goal: {
        zh: '用一条命令看清三台机器、16 张卡的家底。',
        en: 'Use one command to see the three machines and their 16 cards.',
      },
      commands: ['kubectl get nodes -o wide'],
      hint: {
        zh: '-o wide 会多显示 GPU / CPU / 内存的占用情况。',
        en: '-o wide adds GPU / CPU / memory usage columns.',
      },
      check: () => observed('pod', (entry) => entry.kind === 'node-list'),
    },
    {
      id: 'first-pod',
      title: { zh: '创建第一个租户 Pod', en: 'Create the first tenant Pod' },
      goal: {
        zh: '让 tenant-a 的 1 张 GPU 训练任务跑起来。',
        en: 'Get tenant A\'s single-GPU training job running.',
      },
      commands: ['kubectl apply -f tenant-a-pod.yaml'],
      hint: {
        zh: 'apply 之后留意两件事：Pod 落在哪台机器上，占的是 0 号还是 1 号卡。',
        en: 'After apply, watch two things: which machine it lands on, and whether it takes card 0 or card 1.',
      },
      check: () => {
        const pod = findPod('tenant-a-job')
        return actedOn('pod', 'apply', 'Pod', 'tenant-a-job', 'tenant-a') && !!pod && pod.phase === 'Running' && pod.gpuIndices.length === 1
      },
    },
    {
      id: 'inspect-card',
      title: { zh: '确认这张卡被谁占了', en: 'Confirm who holds the card' },
      goal: {
        zh: '从节点视角看到「8 张卡，1 张被 tenant-a 占用」。',
        en: 'From the node\'s point of view, see "8 cards, 1 taken by tenant-a".',
      },
      commands: ['kubectl describe node gpu-node-01'],
      hint: {
        zh: 'describe node 会逐个列出卡号，以及每张卡归哪个 Pod。',
        en: 'describe node lists every card index and which Pod owns it.',
      },
      check: () => {
        const pod = findPod('tenant-a-job', 'tenant-a')
        return !!pod && observed('pod', (entry) => entry.kind === 'node-description' && entry.gpuPodUids.includes(pod.uid))
      },
    },
    {
      id: 'delete-bare',
      title: { zh: '删掉它，看会发生什么', en: 'Delete it and watch what happens' },
      goal: {
        zh: '亲手证明：裸 Pod 死了就是死了，没有人来救。',
        en: 'Prove to yourself that a bare Pod stays dead — nobody comes to rescue it.',
      },
      commands: ['kubectl delete pod tenant-a-job -n tenant-a'],
      hint: {
        zh: '删完等两秒，再 kubectl get pods -A 看一眼。它不会自己回来。',
        en: 'Wait two seconds, then run kubectl get pods -A. It will not come back.',
      },
      check: () => observed('pod', (entry) => entry.kind === 'pod-deletion' &&
        entry.name === 'tenant-a-job' && entry.namespace === 'tenant-a' && entry.owner === null && entry.phase === 'Running'),
    },
    {
      id: 'too-many',
      title: { zh: '要 9 张卡会怎样', en: 'Ask for 9 cards' },
      goal: {
        zh: '创建一个要 9 张卡的 Pod，观察它永远停在 Pending。',
        en: 'Create a Pod that wants 9 cards and watch it sit in Pending forever.',
      },
      commands: ['kubectl apply -f oversized-pod.yaml'],
      hint: {
        zh: '单机最多 8 张卡，所以没有任何一台机器能满足它。用 kubectl describe pod greedy-job -n tenant-a 看原因。',
        en: 'No single machine has 8+ cards, so nothing fits. Read the reason with kubectl describe pod greedy-job -n tenant-a.',
      },
      check: () => {
        const pod = findPod('greedy-job', 'tenant-a')
        return actedOn('pod', 'apply', 'Pod', 'greedy-job', 'tenant-a') && !!pod && pod.phase === 'Pending' && /nvidia\.com\/gpu/.test(pod.message)
      },
    },
    {
      id: 'broken-image',
      title: { zh: '镜像拉不下来怎么办', en: 'When the image will not pull' },
      goal: {
        zh: '制造一次 ImagePullBackOff，然后用 describe 找到真正的原因。',
        en: 'Trigger an ImagePullBackOff, then use describe to find the real cause.',
      },
      commands: ['kubectl apply -f broken-image-pod.yaml'],
      hint: {
        zh: '先 apply，再 kubectl describe pod broken-job -n tenant-b，看最后那段 Events。',
        en: 'Apply first, then kubectl describe pod broken-job -n tenant-b and read the Events block.',
      },
      check: () => observed('pod', (entry) =>
        entry.kind === 'pod-description' && entry.name === 'broken-job' &&
        entry.namespace === 'tenant-b' && entry.phase === 'ImagePullBackOff'),
    },
  ],
  quiz: [
    {
      id: 'gpu-fit',
      experimentId: 'too-many',
      type: 'choice',
      q: {
        zh: '一个 Pod 写了 nvidia.com/gpu: 2，但某台机器上只剩 1 张空闲卡。K8s 会怎么做？',
        en: 'A Pod requests nvidia.com/gpu: 2 but a machine only has 1 free card. What does Kubernetes do?',
      },
      options: [
        {
          zh: '把 2 拆成「1 张 + 1 张共享」硬塞进去',
          en: 'Split 2 into "one card plus a shared card" and squeeze it in',
        },
        {
          zh: '换一台够的机器；如果全都不够，就让它一直 Pending',
          en: 'Pick a machine that fits; if none fit, leave it Pending',
        },
        {
          zh: '只给 1 张，然后报错退出',
          en: 'Give it 1 card and exit with an error',
        },
      ],
      answer: 1,
      explain: {
        zh: 'GPU 是整数型扩展资源，不能拆。调度器只做「找一台装得下的机器」，找不到就 Pending，等你加机器或者改需求。',
        en: 'GPUs are integer extended resources and cannot be split. The scheduler only looks for a machine that fits; if none does, the Pod stays Pending until you add capacity or change the request.',
      },
    },
    {
      id: 'bare-pod-deletion',
      experimentId: 'delete-bare',
      type: 'choice',
      q: {
        zh: '你手动删掉一个裸 Pod 之后，谁负责把它重建起来？',
        en: 'After you delete a bare Pod by hand, who recreates it?',
      },
      options: [
        { zh: 'kubelet 会重启它', en: 'kubelet restarts it' },
        { zh: '调度器会自动补一个', en: 'The scheduler adds one back' },
        {
          zh: '没有人。裸 Pod 没有控制器管它，所以它就真的没了',
          en: 'Nobody. A bare Pod has no controller, so it is gone',
        },
      ],
      answer: 2,
      explain: {
        zh: 'kubelet 只保证「被分配到这个节点的容器在跑」，Pod 对象本身被删除时它也无能为力。重建是控制器（ReplicaSet / Deployment）的工作。',
        en: 'kubelet only keeps the containers assigned to its node running; it cannot resurrect a deleted Pod object. Recreation is the controller\'s (ReplicaSet / Deployment) job.',
      },
    },
  ],
}
