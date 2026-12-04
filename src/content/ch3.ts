import { cluster, endpointsOf, findDeployment, findService, runningOfDeployment } from '../sim/cluster'
import type { Chapter } from './types'

export const chapterService: Chapter = {
  slug: 'service',
  index: 3,
  minutes: 14,
  title: { zh: 'Service：给一群 Pod 一个固定地址', en: 'Services: one stable address for a crowd of Pods' },
  subtitle: {
    zh: '稳定 IP、负载均衡、以及「服务不通」怎么查',
    en: 'Stable IPs, load balancing, and how to debug "the service is down"',
  },
  sections: [
    {
      id: 'problem',
      heading: { zh: '问题是：客户该连哪个 Pod？', en: 'The problem: which Pod does the customer connect to?' },
      body: {
        zh: [
          '上一章你把 tenant-a-web 拉到了 5 个副本。现在集群里躺着 5 个 Pod，每个都有自己的 IP。',
          '客户该连哪一个？答案是都不该：Pod 会被重建、会被调度到别的机器、IP 每次都不一样。把 Pod IP 写进客户文档，等于每删一次 Pod 就让客户炸一次。',
          '你需要一个不随 Pod 变化的东西：一个固定的虚拟 IP 和域名，后面挂着一组会变的 Pod。这就是 Service。',
        ],
        en: [
          'Last chapter you scaled tenant-a-web to 5 replicas. There are now 5 Pods with 5 different IPs.',
          'Which one does the customer connect to? None of them: Pods get recreated, rescheduled, and each has a new IP. Putting a Pod IP in your docs means every Pod deletion breaks a customer.',
          'You need something that does not change when Pods do: one stable virtual IP and name, in front of a changing set of Pods. That is a Service.',
        ],
      },
      analogy: {
        title: { zh: '总机号码', en: 'The switchboard number' },
        text: {
          zh: '公司的总机号码永远不会变，员工换了工位、有人离职、来了新人，客户照样拨那个号码，接线员把电话转到当班的人。Service 就是总机：ClusterIP 是号码，endpoints 是当天上班的名单。',
          en: 'The company switchboard number never changes. People move desks, quit, and get hired, but customers keep dialling the same number and the operator routes the call to whoever is on duty. A Service is that switchboard: the ClusterIP is the number, the endpoints are today\'s rota.',
        },
      },
    },
    {
      id: 'what',
      heading: { zh: 'Service 靠 selector 找后端', en: 'A Service finds backends through its selector' },
      body: {
        zh: [
          '一个 Service 只有三件事：一个 selector（我要哪些 Pod）、一个端口（对外是多少、转发到容器多少）、一个类型（ClusterIP / NodePort / LoadBalancer）。',
          '它不认识 Pod 名字，只认标签。selector 匹配上哪些 Running 的 Pod，哪些就是它的后端。这些后端叫 endpoints。',
          '关键点：Pod 变、endpoints 自动变，Service 的 IP 和名字不变。客户永远只知道 tenant-a-web 这个名字。',
        ],
        en: [
          'A Service is only three things: a selector (which Pods I want), a port (exposed port and container port), and a type (ClusterIP / NodePort / LoadBalancer).',
          'It does not know Pod names — only labels. Whatever running Pods match the selector become its backends, called endpoints.',
          'The key property: Pods change and endpoints change with them, while the Service keeps the same name and IP. Customers only ever know the name tenant-a-web.',
        ],
      },
      code: {
        title: { zh: '一个最小可用的 Service', en: 'A minimal Service' },
        yaml: `apiVersion: v1
kind: Service
metadata:
  name: tenant-a-web
  namespace: tenant-a
spec:
  type: ClusterIP
  selector:
    app: tenant-a-web
  ports:
    - port: 80
      targetPort: 8080`,
        caption: {
          zh: 'selector.app 必须和 Pod 模板上的 labels.app 完全一致，否则 endpoints 是空的。',
          en: 'selector.app must match the labels.app on the pod template exactly, otherwise the endpoints stay empty.',
        },
      },
      tip: {
        zh: '一个文件里放 Deployment + Service 很常见（示例里的 tenant-a-app.yaml 就是）。两者靠 label 连接，代码里没有引用关系。',
        en: 'Putting a Deployment and a Service in one file is normal (tenant-a-app.yaml does exactly that). They are joined by labels, not by any reference in code.',
      },
    },
    {
      id: 'endpoints',
      heading: { zh: 'endpoints 是实时算出来的', en: 'Endpoints are computed live' },
      body: {
        zh: [
          '扩容到 5 个副本，10 秒后 endpoints 就是 5 个。删掉一个 Pod，控制器补一个新的，endpoints 里换了个名字但数量不变。',
          '所以「Pod 的 IP 会变」这件事对客户完全不可见 —— 前提是客户连的是 Service，而不是 Pod IP。',
          '运维上最有用的两条命令：kubectl get svc（看 endpoints 数量）和 kubectl describe svc（看具体是哪些 Pod）。',
        ],
        en: [
          'Scale to 5 replicas and 10 seconds later there are 5 endpoints. Delete a Pod, the controller creates another, and the endpoints list swaps a name without changing size.',
          'So "Pod IPs change" is invisible to customers — as long as they connect to the Service and not to a Pod IP.',
          'The two most useful commands in operations: kubectl get svc (endpoint count) and kubectl describe svc (which Pods exactly).',
        ],
      },
    },
    {
      id: 'types',
      heading: { zh: '三种类型，三种暴露范围', en: 'Three types, three scopes' },
      body: {
        zh: [
          'ClusterIP 只在集群内部可访问，是最常见的类型：网关调用后端、服务之间互相调用。',
          'NodePort 会在每台机器上开一个端口（30000-32767），外部可以通过任意节点 IP:端口 访问。方便调试，不适合正式生产。',
          'LoadBalancer 会向云厂商申请一个外部负载均衡（阿里云上就是 SLB），给你一个外部 IP。这条链路的全貌在第 7 章。',
        ],
        en: [
          'ClusterIP is only reachable inside the cluster and is the default: gateways calling backends, services calling each other.',
          'NodePort opens a port (30000-32767) on every machine, so the outside can reach any node IP:port. Handy for debugging, rarely the production choice.',
          'LoadBalancer asks the cloud for an external load balancer (an SLB on Alibaba Cloud) and hands you an external IP. The full path is chapter 7.',
        ],
      },
      table: {
        headers: { zh: ['类型', '谁能访问', '典型用途'], en: ['Type', 'Reachable from', 'Typical use'] },
        rows: [
          { zh: ['ClusterIP', '集群内部', '服务间调用、网关后端'], en: ['ClusterIP', 'inside the cluster', 'service-to-service, gateway backends'] },
          { zh: ['NodePort', '集群外部（节点 IP + 端口）', '调试、临时暴露'], en: ['NodePort', 'outside via node IP + port', 'debugging, temporary exposure'] },
          { zh: ['LoadBalancer', '集群外部（外部 IP / 域名）', '正式对外服务'], en: ['LoadBalancer', 'outside via external IP / domain', 'production traffic'] },
        ],
      },
    },
    {
      id: 'debug',
      heading: { zh: '服务不通，先看 endpoints', en: 'When it does not work, look at the endpoints first' },
      body: {
        zh: [
          '「域名解析到了、IP 也对，但请求全部失败」—— 90% 是 endpoints 为 0。endpoints 为 0 只有三种原因：selector 和 Pod 标签不一致、Pod 不处于 Running、Pod 不在同一个 namespace。',
          '第二种最常见：写错一个字母，Service 看起来完全正常（IP 在、端口在），但它谁也不认识。这类 bug 不会报错，只会 502。',
          '排查顺序：get svc 看 endpoints 数量 → describe svc 看 selector → get pods --show-labels 看实际标签 → 对上就通了。',
        ],
        en: [
          '"DNS resolves, the IP is right, but every request fails" — 90% of the time the endpoints are empty. That happens for three reasons: the selector does not match the Pod labels, the Pods are not Running, or the Pods live in another namespace.',
          'The second one is the most common: one letter wrong and the Service looks perfectly healthy (IP there, port there) while matching nothing. It throws no error, only 502s.',
          'Debug order: get svc for the endpoint count → describe svc for the selector → get pods --show-labels for the real labels → fix the mismatch.',
        ],
      },
      tip: {
        zh: 'namespace 是隐形的一层：Service 只能选到同一个 namespace 里的 Pod。跨 namespace 的 selector 永远匹配不到。',
        en: 'Namespaces are an invisible layer: a Service can only select Pods in its own namespace. A cross-namespace selector never matches anything.',
      },
    },
  ],
  experiments: [
    {
      id: 'create',
      title: { zh: '建一个 Deployment + Service', en: 'Create a Deployment plus a Service' },
      goal: {
        zh: '让 tenant-a-web 有 3 个 Running 的 Pod，并且 Service 认出这 3 个后端。',
        en: 'Get 3 running Pods for tenant-a-web and have the Service recognise all 3 as backends.',
      },
      commands: ['kubectl apply -f tenant-a-app.yaml'],
      hint: {
        zh: '一个文件两个对象。apply 之后用 kubectl get svc -A 看 ENDPOINTS 这一列。',
        en: 'Two objects in one file. After applying, check the ENDPOINTS column with kubectl get svc -A.',
      },
      check: () => {
        const svc = findService('tenant-a-web', 'tenant-a')
        const d = findDeployment('tenant-a-web', 'tenant-a')
        return !!svc && !!d && endpointsOf(svc).length === 3 && runningOfDeployment(d).length === 3
      },
    },
    {
      id: 'first-request',
      title: { zh: '打一次请求进去', en: 'Send one request' },
      goal: {
        zh: '从集群内部用服务名访问，看请求被转给了哪个 Pod。',
        en: 'Reach the service by name from inside the cluster and see which Pod served it.',
      },
      commands: ['kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web'],
      hint: {
        zh: '多跑几次：请求会在 3 个 Pod 之间轮流。注意画布上对应的后端会闪一下。',
        en: 'Run it a few times: requests rotate across the 3 Pods. Watch the matching backend flash in the canvas.',
      },
      check: () => cluster.stats.serviceRequests >= 1,
    },
    {
      id: 'scale-follows',
      title: { zh: '扩容，endpoints 自己跟上', en: 'Scale up and endpoints follow' },
      goal: {
        zh: '把副本数加到 5，确认 endpoints 也变成 5，而 Service 的 IP 没变。',
        en: 'Scale to 5 and confirm the endpoints become 5 while the Service IP stays the same.',
      },
      commands: ['kubectl scale deploy tenant-a-web --replicas=5 -n tenant-a'],
      hint: {
        zh: '先 kubectl get svc -n tenant-a 记下 CLUSTER-IP，扩容后再看一次：IP 不变，enpoints 变多。',
        en: 'Note the CLUSTER-IP from kubectl get svc -n tenant-a, scale, then look again: same IP, more endpoints.',
      },
      check: () => {
        const svc = findService('tenant-a-web', 'tenant-a')
        return !!svc && endpointsOf(svc).length === 5
      },
    },
    {
      id: 'describe',
      title: { zh: '从 Service 反查后端', en: 'Walk backwards from the Service' },
      goal: {
        zh: '用 describe 看到每个端点的 Pod IP 和名字。',
        en: 'Use describe to see every endpoint\'s Pod IP and name.',
      },
      commands: ['kubectl describe svc tenant-a-web -n tenant-a'],
      hint: {
        zh: '注意 Endpoints 一行里的 IP:端口，和下面 Backing pods 里的名字是一一对应的。',
        en: 'The IP:port list on the Endpoints line maps one-to-one to the names under Backing pods.',
      },
      check: () => cluster.commands.some((c) => /describe\s+svc/.test(c.raw)),
    },
    {
      id: 'typo',
      title: { zh: '写错一个字母，服务全挂', en: 'One wrong letter and the service dies' },
      goal: {
        zh: '用错误的 selector 覆盖 Service，看到 endpoints 变成 0、请求失败。',
        en: 'Overwrite the Service with a wrong selector and watch the endpoints drop to zero.',
      },
      commands: [
        'kubectl apply -f tenant-a-service-typo.yaml',
        'kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web',
      ],
      hint: {
        zh: 'first apply 改坏了 selector；然后跑一次 curl，你会看到 Connection refused —— 完全没有报错，只是连不上。',
        en: 'The first apply breaks the selector; then run curl and you get Connection refused — no error anywhere, just nothing listening.',
      },
      check: () => {
        const svc = findService('tenant-a-web', 'tenant-a')
        return !!svc && svc.selector.app === 'tenant-a-webb' && endpointsOf(svc).length === 0
      },
    },
    {
      id: 'loadbalancer',
      title: { zh: '再要一个外部入口', en: 'Ask for an external entry point' },
      goal: {
        zh: '创建一个 LoadBalancer 类型的 Service，看它拿到外部 IP。',
        en: 'Create a LoadBalancer Service and see it pick up an external IP.',
      },
      commands: ['kubectl apply -f tenant-a-service-lb.yaml'],
      hint: {
        zh: '内部用 ClusterIP，对外用 LoadBalancer —— 但通常不直接暴露每个服务，而是先过一个网关，第 7 章会讲。',
        en: 'ClusterIP internally, LoadBalancer for the outside — though you rarely expose each service directly; usually a gateway sits in front. Chapter 7.',
      },
      check: () => {
        const svc = findService('tenant-a-public', 'tenant-a')
        return !!svc && svc.type === 'LoadBalancer' && !!svc.externalIP
      },
    },
  ],
  quiz: [
    {
      type: 'choice',
      q: {
        zh: '一个 Service 的 endpoints 突然变成 0，Pod 却都是 Running。最可能的原因是什么？',
        en: 'A Service\'s endpoints suddenly drop to 0 while all Pods are Running. What is the most likely cause?',
      },
      options: [
        { zh: 'Service 的 selector 和 Pod 的标签对不上', en: 'The Service selector no longer matches the Pod labels' },
        { zh: 'Pod 的 IP 变了', en: 'The Pod IPs changed' },
        { zh: 'Service 需要重启', en: 'The Service needs a restart' },
      ],
      answer: 0,
      explain: {
        zh: 'Service 只通过 label 找后端。标签或 selector 变了，endpoints 立刻清零，而 Service 本身看起来一切正常 —— 所以它不报错，只给你 502。',
        en: 'A Service finds backends purely through labels. Change a label or the selector and the endpoints empty out instantly while the Service still looks healthy — which is why it yields 502s instead of errors.',
      },
    },
    {
      type: 'multi',
      q: {
        zh: '下面哪些情况会让一个新 Pod 自动出现在 endpoints 里？',
        en: 'Which of these automatically put a new Pod into the endpoints list?',
      },
      options: [
        { zh: '扩容副本数', en: 'Scaling the replica count up' },
        { zh: 'Pod 被删后由控制器重建', en: 'The controller recreating a deleted Pod' },
        { zh: '手工修改 Service 的 targetPort', en: 'Editing the Service targetPort by hand' },
        { zh: '把新 Pod 的标签改成和 selector 一致', en: 'Giving a new Pod labels that match the selector' },
      ],
      answers: [0, 1, 3],
      explain: {
        zh: 'endpoints = 「同 namespace + Running + 标签匹配」。满足这三条就自动加入。targetPort 改的是转发到容器哪个端口，不影响成员资格。',
        en: 'Endpoints = "same namespace + Running + labels match". Meet those three and you are in. targetPort only changes which container port traffic is sent to, not membership.',
      },
    },
    {
      type: 'order',
      q: {
        zh: '把一次「客户请求打到 Pod」的过程按顺序排好。',
        en: 'Put the steps of a customer request reaching a Pod in order.',
      },
      items: [
        { zh: '客户解析域名，拿到 Service 的 ClusterIP', en: 'The client resolves the domain to the Service ClusterIP' },
        { zh: '请求到达 ClusterIP 的端口', en: 'The request arrives at the ClusterIP port' },
        { zh: 'kube-proxy 按规则转发到某个 endpoint', en: 'kube-proxy forwards it to one of the endpoints' },
        { zh: '目标 Pod 的容器（targetPort）处理请求', en: 'The target Pod\'s container handles it on targetPort' },
      ],
      explain: {
        zh: '域名 → ClusterIP → kube-proxy 转发 → 容器端口。中间任何一环坏掉都表现为「连不上」，但排查入口永远是从 get endpoints 开始。',
        en: 'Domain → ClusterIP → kube-proxy → container port. Breaking any link looks like "cannot connect", but the debugging entry point is always get endpoints.',
      },
    },
  ],
}
