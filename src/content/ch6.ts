import { actedOn, endpointsOf, findDeployment, findService, observed, podsOfDeployment, runningOfDeployment } from '../sim/cluster'
import type { Chapter } from './types'

function observedTenantRequest(outcome: 'open' | 'denied' | 'allowed') {
  return observed('tenancy', (entry) => entry.kind === 'service-policy' &&
    entry.from === 'tenant-b' && entry.namespace === 'tenant-a' &&
    entry.name === 'tenant-a-web' && entry.outcome === outcome)
}

export const chapterTenancy: Chapter = {
  slug: 'tenancy',
  index: 6,
  minutes: 16,
  title: { zh: '多租户隔离：把两个客户关进各自的房间', en: 'Multi-tenancy: giving each customer their own room' },
  subtitle: {
    zh: 'Namespace、ResourceQuota、NetworkPolicy 各自能做什么、不能做什么',
    en: 'What Namespaces, ResourceQuotas and NetworkPolicies can and cannot do',
  },
  sections: [
    {
      id: 'why',
      heading: { zh: '为什么隔离是产品问题，不只是技术问题', en: 'Isolation is a product question, not just a technical one' },
      body: {
        zh: [
          '算力租赁的客户之间互不信任：他们不知道隔壁是谁，也不想让隔壁知道自己在跑什么。',
          '隔离有四个层次：资源（别把我卡用光）、网络（别访问我的服务）、数据（别碰我的文件）、内核（别利用漏洞逃逸）。',
          'Kubernetes 的默认工具能覆盖前两个：Namespace + ResourceQuota + NetworkPolicy。后两个要靠安全容器或专用机器。先把能做的做满，比什么都重要。',
        ],
        en: [
          'Rental customers do not trust each other: they do not know who is next door and do not want the neighbour to know what they run.',
          'Isolation has four layers: resources (do not eat my quota), network (do not reach my services), data (do not touch my files), kernel (do not escape via a bug).',
          'Kubernetes\' built-in tools cover the first two: Namespace + ResourceQuota + NetworkPolicy. The last two need secure containers or dedicated machines. Doing the achievable part properly matters most.',
        ],
      },
      tip: {
        zh: '一个重要的心理预期：容器共享宿主机内核，所以 Namespace 不是安全边界。客户之间高度互不信任时，专用节点才是答案。',
        en: 'Set expectations: containers share the host kernel, so a Namespace is not a security boundary. When customers truly distrust each other, dedicated nodes are the answer.',
      },
    },
    {
      id: 'namespace',
      heading: { zh: 'Namespace：逻辑分区，不是保险箱', en: 'Namespace: a logical partition, not a safe' },
      body: {
        zh: [
          'Namespace 给资源加了一层命名空间：tenant-a 的 Pod 和 tenant-b 的 Pod 可以同名，Service 只会找同 namespace 的 Pod。',
          '它也是配额和网络策略的作用范围 —— 这两个才是真正「管住」别人的东西。',
          '但 Namespace 本身不阻止任何事：没有配额，租户 A 可以吃掉整个卡池；没有网络策略，租户 B 可以直接访问租户 A 的服务。',
        ],
        en: [
          'A Namespace adds a naming layer: tenant-a and tenant-b Pods may share a name, and a Service only ever selects Pods in its own namespace.',
          'It is also the scope for quotas and network policies — those are what actually hold tenants back.',
          'On its own a Namespace prevents nothing: without a quota, tenant A can swallow the whole card pool; without a policy, tenant B can simply call tenant A\'s services.',
        ],
      },
    },
    {
      id: 'quota',
      heading: { zh: 'ResourceQuota：硬上限，控制器也绕不过', en: 'ResourceQuota: a ceiling even controllers obey' },
      body: {
        zh: [
          '配额写在 namespace 上：最多几个 Pod、总共几核 CPU、几 GB 内存、几张卡。',
          '它最容易被低估的地方是：它管的不只是人，还有控制器。你把副本数设成 8，但配额只允许 6 张卡，那第 7、8 个 Pod 就永远建不出来，Deployment 的 READY 会一直是 6/8。',
          '这时系统不会报错给你看，只会每几秒重试一次，然后在事件里留下 FailedCreate。所以「副本数对不上」的时候，先看配额。',
        ],
        en: [
          'A quota lives on the namespace: at most N Pods, X cores of CPU, Y GiB of memory, Z cards.',
          'What is easy to underestimate: it constrains controllers too. Set replicas to 8 while the quota allows 6 cards, and Pods 7 and 8 are never created — the Deployment just sits at READY 6/8.',
          'Nothing crashes. The controller retries every few seconds and leaves a FailedCreate event. So when replica counts do not add up, check the quota first.',
        ],
      },
      code: {
        title: { zh: '给 tenant-a 设一个上限', en: 'A ceiling for tenant-a' },
        yaml: `apiVersion: v1
kind: ResourceQuota
metadata:
  name: tenant-a-quota
  namespace: tenant-a
spec:
  hard:
    pods: "8"
    cpu: "24"
    memory: 96Gi
    nvidia.com/gpu: "6"`,
        caption: {
          zh: '配额一旦存在，所有创建 Pod 的请求（包括控制器发起的）都要先过它这一关。',
          en: 'Once a quota exists, every Pod creation — including the controller\'s — has to pass it.',
        },
      },
    },
    {
      id: 'network',
      heading: { zh: 'NetworkPolicy：默认全通，一旦选中就白名单', en: 'NetworkPolicy: open by default, allow-list once selected' },
      body: {
        zh: [
          '默认情况下集群内网络是通的：任何 Pod 都能访问任何 Service。这对租户显然不行。',
          'NetworkPolicy 的规则很特别：只有当某个策略「选中」了目标 Pod，这个 Pod 才开始受限。此前它是全开的；此后只放行白名单。',
          '注意它是叠加放行的：多条策略同时选中一个 Pod 时，只要有一条允许，就连得通。所以「再加一条允许 tenant-b」是天然可行的升级路径。',
        ],
        en: [
          'By default the cluster network is open: any Pod can reach any Service. That is obviously wrong for tenants.',
          'NetworkPolicy works unusually: a Pod only becomes restricted once some policy selects it. Before that it is wide open; after that only the allow list gets through.',
          'Policies are additive: with several selecting the same Pod, one matching allow rule is enough. So "add another policy allowing tenant-b" is a natural upgrade path.',
        ],
      },
      tip: {
        zh: '最常见的坑：策略一旦选中某个 Pod，连它自己 namespace 的流量也要显式写进白名单，否则同租户内部的调用也会被挡住。',
        en: 'The classic trap: once a policy selects a Pod, even traffic from its own namespace must be listed explicitly — otherwise same-tenant calls get blocked too.',
      },
    },
    {
      id: 'hardening',
      heading: { zh: '加固清单：从「能跑」到「敢卖」', en: 'The hardening list: from "it runs" to "I can sell it"' },
      body: {
        zh: [
          '第一步（必做）：一个租户一个 Namespace，配 ResourceQuota 和 NetworkPolicy。这三样做了，跨租户抢资源和互相访问就基本挡住了。',
          '第二步（看信任程度）：关键租户用专用节点（taint + toleration），把最敏感的数据面隔离开。',
          '第三步（高信任门槛）：用 Kata Containers 这类安全容器，或直接给整机。隔离接近虚拟机，代价是启动慢、运维复杂。',
          '最后记住一句话：先把隔离做稳，再把利用率做高。一次客户之间的串数据事故，对口碑的伤害远大于多花几张卡的成本。',
        ],
        en: [
          'Step one (mandatory): one Namespace per tenant, with a ResourceQuota and a NetworkPolicy. Those three stop resource grabbing and cross-tenant access.',
          'Step two (depends on trust): dedicated nodes for key tenants (taint + toleration) to isolate the most sensitive data planes.',
          'Step three (high bar): secure containers such as Kata Containers, or a whole machine. Near-VM isolation, paid for with slow starts and operational complexity.',
          'Last rule of thumb: make isolation solid before making utilisation high. One cross-customer data leak hurts reputation far more than a few extra cards cost.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'baseline',
      title: { zh: '先搭两个租户', en: 'Stand up two tenants' },
      goal: {
        zh: '让 tenant-a-web 有 3 个副本 + Service，另外让 tenant-b-worker 跑起来。',
        en: 'Get 3 replicas plus a Service in tenant-a, and tenant-b-worker running in tenant-b.',
      },
      commands: ['kubectl apply -f tenant-a-app.yaml', 'kubectl apply -f tenant-b-app.yaml'],
      hint: {
        zh: '用 kubectl get pods -A 确认两个 namespace 里都有活着的 Pod。',
        en: 'Use kubectl get pods -A to confirm there are running Pods in both namespaces.',
      },
      check: () => {
        const svc = findService('tenant-a-web', 'tenant-a')
        const a = findDeployment('tenant-a-web', 'tenant-a')
        const b = findDeployment('tenant-b-worker', 'tenant-b')
        return actedOn('tenancy', 'apply', 'Service', 'tenant-a-web', 'tenant-a') &&
          actedOn('tenancy', 'apply', 'Deployment', 'tenant-b-worker', 'tenant-b') &&
          !!svc && !!a && !!b && runningOfDeployment(a).length === 3 && runningOfDeployment(b).length === 1 && endpointsOf(svc).length === 3
      },
    },
    {
      id: 'default-open',
      title: { zh: '默认情况下谁都能访问谁', en: 'By default anyone can reach anyone' },
      goal: {
        zh: '从 tenant-b 的 Pod 访问 tenant-a 的服务，确认现在是通的。',
        en: 'Reach tenant-a\'s service from a tenant-b Pod and confirm it currently works.',
      },
      commands: ['kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a'],
      hint: {
        zh: '注意目标写法：service.namespace。默认集群内网络全通，所以会返回 200。',
        en: 'Note the target form: service.namespace. The cluster network is open by default, so you get a 200.',
      },
      check: () => observedTenantRequest('open'),
    },
    {
      id: 'quota',
      title: { zh: '设配额，然后故意超卖', en: 'Set a quota, then oversell' },
      goal: {
        zh: '设一个只允许 6 张卡的配额，再把副本数提到 8，观察只有 6 个能起来。',
        en: 'Set a quota allowing 6 cards, then raise replicas to 8 and watch only 6 appear.',
      },
      commands: ['kubectl apply -f tenant-a-quota.yaml', 'kubectl scale deploy tenant-a-web --replicas=8 -n tenant-a'],
      hint: {
        zh: '然后 kubectl describe quota -n tenant-a 看 Used/Hard，再 kubectl get deploy -n tenant-a 看 READY 停在 6/8。',
        en: 'Then kubectl describe quota -n tenant-a for Used/Hard, and kubectl get deploy -n tenant-a where READY sticks at 6/8.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        if (!d || !actedOn('tenancy', 'apply', 'ResourceQuota', 'tenant-a-quota', 'tenant-a') ||
            !actedOn('tenancy', 'scale', 'Deployment', d.name, d.namespace, d.replicas)) return false
        return d.replicas >= 8 && podsOfDeployment(d).length === 6 && d.lastError.includes('exceeded quota')
      },
    },
    {
      id: 'deny',
      title: { zh: '关上网络，再试一次', en: 'Close the network and retry' },
      goal: {
        zh: '给 tenant-a 加一条拒绝所有入站的策略，确认 tenant-b 访问不上。',
        en: 'Add a deny-all-ingress policy to tenant-a and confirm tenant-b is blocked.',
      },
      commands: [
        'kubectl apply -f tenant-a-netpol-deny.yaml',
        'kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a',
      ],
      hint: {
        zh: 'curl 会一直超时到最后失败。用 kubectl get netpol -n tenant-a 看策略的 ALLOW-FROM 是空。',
        en: 'curl eventually fails after a timeout. kubectl get netpol -n tenant-a shows an empty ALLOW-FROM.',
      },
      check: () => observedTenantRequest('denied'),
    },
    {
      id: 'allow',
      title: { zh: '把 tenant-b 加进白名单', en: 'Put tenant-b on the allow list' },
      goal: {
        zh: '更新同名策略，允许来自 tenant-b 的入站，再访问一次。',
        en: 'Update the same policy to allow ingress from tenant-b, then retry the call.',
      },
      commands: [
        'kubectl apply -f tenant-a-netpol-allow-tb.yaml',
        'kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a',
      ],
      hint: {
        zh: '策略是「叠加放行」：同名覆盖后，ALLOW-FROM 里出现 tenant-b，请求又通了。',
        en: 'Policies are additive: after the overwrite, ALLOW-FROM lists tenant-b and requests flow again.',
      },
      check: () => observedTenantRequest('allowed'),
    },
    {
      id: 'inspect',
      title: { zh: '把三家的情况看明白', en: 'Read the whole picture' },
      goal: {
        zh: '分别查看所有租户的配额和网络策略。',
        en: 'Inspect the quota list and the network policy list across all namespaces.',
      },
      commands: ['kubectl get quota -A', 'kubectl get netpol -A'],
      hint: {
        zh: '配额和策略都是 namespace 级的；平台方的日常工作就是盯着这两张表。',
        en: 'Quotas and policies are namespace-scoped; watching these two lists is the platform team\'s daily job.',
      },
      check: () => observed('tenancy', (entry) => entry.kind === 'policy-list' && entry.resource === 'quota') &&
        observed('tenancy', (entry) => entry.kind === 'policy-list' && entry.resource === 'netpol'),
    },
  ],
  quiz: [
    {
      id: 'namespace-boundary',
      experimentId: 'default-open',
      type: 'choice',
      q: {
        zh: '只创建 Namespace、不配配额和网络策略，能做到什么？',
        en: 'With only a Namespace and no quota or policy, what do you get?',
      },
      options: [
        { zh: '资源隔离和网络隔离都有了', en: 'Both resource and network isolation' },
        { zh: '只是名字上的分区，资源仍可能被抢、网络仍然互通', en: 'A naming partition only: resources can still be grabbed and the network is still open' },
        { zh: '连名字都不能重复', en: 'Not even names can repeat' },
      ],
      answer: 1,
      explain: {
        zh: 'Namespace 是逻辑分区：它给资源命名、给配额和策略提供作用域。真正的限制来自 ResourceQuota（资源）和 NetworkPolicy（网络）。',
        en: 'A Namespace is a logical partition: it scopes names, quotas and policies. The actual limits come from ResourceQuota (resources) and NetworkPolicy (network).',
      },
    },
    {
      id: 'tenant-isolation',
      experimentId: 'inspect',
      type: 'multi',
      q: {
        zh: '下面哪些是「租户隔离」真正需要的东西？',
        en: 'Which of these actually matter for tenant isolation?',
      },
      options: [
        { zh: 'ResourceQuota 限制每个租户的上限', en: 'ResourceQuota capping each tenant' },
        { zh: 'NetworkPolicy 限制跨租户访问', en: 'NetworkPolicy restricting cross-tenant access' },
        { zh: '给大客户用专用节点（taint + toleration）', en: 'Dedicated nodes for big customers (taint + toleration)' },
        { zh: '只把 Pod 名字改成不一样', en: 'Simply giving the Pods different names' },
      ],
      answers: [0, 1, 2],
      explain: {
        zh: '名字不一样不隔离任何东西。配额管资源、策略管网络、专用节点管数据和内核层面的隔离。',
        en: 'Different names isolate nothing. Quotas govern resources, policies govern the network, and dedicated nodes isolate data and kernel layers.',
      },
    },
    {
      id: 'tenant-onboarding',
      experimentId: 'baseline',
      type: 'order',
      q: {
        zh: '把一个新客户从下单排到跑起来，正确的顺序是什么？',
        en: 'Order the steps from a new customer signing up to their workload running.',
      },
      items: [
        { zh: '创建 Namespace（或带标签的命名空间）', en: 'Create the Namespace (or a labelled one)' },
        { zh: '配 ResourceQuota 和 NetworkPolicy', en: 'Apply the ResourceQuota and NetworkPolicy' },
        { zh: '创建 Deployment / Service', en: 'Create the Deployment / Service' },
        { zh: '控制器创建 Pod，调度器把它放到有空卡的节点', en: 'The controller creates Pods; the scheduler places them on a node with free cards' },
      ],
      explain: {
        zh: '顺序很重要：先立规矩再放人进来。反过来做的话，客户的工作负载会先跑起来，配额和策略成了事后补丁。',
        en: 'Order matters: set the rules before letting people in. Reverse it and the workload is already running, with quotas and policies bolted on afterwards.',
      },
    },
  ],
}
