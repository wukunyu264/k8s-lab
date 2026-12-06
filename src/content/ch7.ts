import { findIngress, findService, observed } from '../sim/cluster'
import type { Chapter } from './types'

function observedShopResponse(status: number) {
  return observed('ingress', (entry) => entry.kind === 'ingress-request' &&
    entry.scheme === 'http' && entry.host === 'shop.sim.k8slab.io' && entry.path === '/shop' && entry.status === status)
}

export const chapterIngress: Chapter = {
  slug: 'ingress',
  index: 7,
  minutes: 15,
  title: { zh: 'Ingress 与 SLB：一个入口，很多域名', en: 'Ingress and load balancers: one door, many domains' },
  subtitle: {
    zh: '域名怎么走进集群：路由规则、404 与 503 的区别',
    en: 'How a domain gets into the cluster: routing rules, and why 404 and 503 mean different things',
  },
  sections: [
    {
      id: 'why',
      heading: { zh: '每个服务一个 SLB，很快就买不起了', en: 'One load balancer per service gets expensive fast' },
      body: {
        zh: [
          '上一章你给 tenant-a-web 要了一个 type: LoadBalancer 的 Service，云厂商立刻给你开了一个 SLB，分配了一个公网 IP。看起来很省事。',
          '问题在于：每多一个对外服务，就多一个 SLB、多一个公网 IP、多一张证书要管。十个服务就是十份账单，而且每个 IP 都要单独配 DNS 和证书。',
          '你真正想要的是：一个入口 IP，按域名和路径把请求分发到不同的服务。这正是 Ingress 做的事 —— 它是一组 HTTP 路由规则，而不是一个新的负载均衡器。',
        ],
        en: [
          'Last chapter you asked for a Service of type LoadBalancer, and the cloud immediately created an SLB with a public IP. Convenient.',
          'The catch: every external service brings another load balancer, another public IP, another certificate. Ten services, ten bills, each needing its own DNS record and certificate.',
          'What you actually want is one entry IP that routes by host and path to different services. That is exactly what an Ingress is — a set of HTTP routing rules, not another load balancer.',
        ],
      },
      analogy: {
        title: { zh: '写字楼前台', en: 'The building reception desk' },
        text: {
          zh: '一栋楼只有一个前台（SLB），访客报「去哪家公司、找哪个部门」（域名 + 路径），前台指路。要是每家公司都在楼外单独开一扇大门、配一个门牌号，那栋楼就没法管了。Ingress 就是那张指路表。',
          en: 'A building has one reception desk (the SLB). Visitors say which company and which department they want (host and path), and reception points the way. If every company insisted on its own street door and street number, the building would be unmanageable. The Ingress is the directory at that desk.',
        },
      },
    },
    {
      id: 'what',
      heading: { zh: 'Ingress 是规则，不是负载均衡器', en: 'An Ingress is rules, not a load balancer' },
      body: {
        zh: [
          '一个 Ingress 对象本身什么也不做：它只是一份「域名 + 路径 → 服务」的清单。真正把规则变成运行中的 Nginx 配置的，是「ingress controller」（我们集群里跑的是 ingress-nginx）。',
          '所以一个集群里通常只有一个 controller，它有自己的 Service 和唯一的 SLB 地址。你创建的每个 Ingress 都只是给它增加几条路由 —— 这就是为什么 `kubectl get ingress -A` 里所有条目显示的是同一个 ADDRESS。',
          '这也是 Ingress 和 Service 的类型容易混的地方：LoadBalancer 类型的 Service 会自己买一个 SLB；Ingress 只是借用一个已经存在的入口。',
        ],
        en: [
          'An Ingress object does nothing by itself: it is a list of "host + path → service" rules. What turns those rules into a running Nginx config is the ingress controller (ingress-nginx in our cluster).',
          'So a cluster normally has one controller, with its own Service and its own single SLB address. Every Ingress you create just adds a few routes to it — which is why `kubectl get ingress -A` shows the same ADDRESS on every row.',
          'This is where Ingress and Service types get confused: a LoadBalancer Service buys its own SLB; an Ingress borrows an entry point that already exists.',
        ],
      },
      code: {
        title: { zh: '一条规则的全部内容', en: 'Everything a rule needs' },
        yaml: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: tenant-a-shop
  namespace: tenant-a
spec:
  ingressClassName: nginx
  rules:
    - host: shop.sim.k8slab.io
      http:
        paths:
          - path: /shop
            pathType: Prefix
            backend:
              service:
                name: tenant-a-web
                port:
                  number: 80`,
        caption: {
          zh: 'host 和 path 都是匹配条件；backend 指向同 namespace 里的 Service。prefix 匹配会选最长的那个。',
          en: 'host and path are match conditions; backend points at a Service in the same namespace. With prefix matching the longest path wins.',
        },
      },
    },
    {
      id: 'path',
      anim: 'ingress',
      heading: { zh: '一次请求要经过四跳', en: 'A request makes four hops' },
      body: {
        zh: [
          '客户端解析域名 → 得到 SLB 的公网 IP → SLB 把连接交给 ingress controller → controller 按 host/path 查到 Service → Service 再转发到某个 Pod。',
          '注意这里有两层负载均衡：SLB 在 controller 的多个副本之间分发，Service 在 Pod 之间分发。两层都可能出问题，排查时要分清是哪一层。',
          '还有一件常被忽略的事：请求进入集群后，源 IP 变成了 SLB 或 controller 的地址，所以「按来源 IP 限制」这类策略会失效 —— 真实世界里你要靠 X-Forwarded-For。',
        ],
        en: [
          'The client resolves DNS → gets the SLB public IP → the SLB hands the connection to the ingress controller → the controller matches host/path to a Service → the Service forwards to a Pod.',
          'Notice there are two layers of load balancing: the SLB across controller replicas, and the Service across Pods. Either can break, so debugging has to say which layer you are looking at.',
          'One thing people forget: once traffic is inside the cluster the source IP is the SLB or the controller, so "restrict by client IP" stops meaning what you think. Real setups use X-Forwarded-For.',
        ],
      },
    },
    {
      id: 'errors',
      heading: { zh: '404、502、503：三个不同的人返回的', en: '404, 502, 503: three different authors' },
      body: {
        zh: [
          '404：controller 说「我这个入口上没有匹配的 host/path」。请求根本没到你的应用，看应用日志什么也看不到。',
          '503：规则匹配上了，但后端 Service 没有可用的 endpoints（没 Pod、Pod 没就绪，或者 Service 名字写错了）。',
          '502：controller 找到后端了，但连不上 —— 常见于 NetworkPolicy 挡住了 controller、或者后端 Pod 端口不对。',
          '这三个状态码是排错的地图：先看是谁返回的（响应头 server: nginx 就是 controller 返回的），再看下一跳是谁。',
        ],
        en: [
          '404: the controller says "I have no host/path matching this". The request never reached your app, so your app logs show nothing.',
          '503: the rule matched, but the backend Service has no ready endpoints (no Pods, Pods not ready, or the Service name is wrong).',
          '502: the controller found the backend but could not connect — often a NetworkPolicy blocking the controller, or the wrong container port.',
          'Those three codes are a debugging map: first ask who returned it (a `server: nginx` header means the controller), then ask who the next hop is.',
        ],
      },
      table: {
        headers: { zh: ['状态码', '谁返回的', '常见原因'], en: ['Code', 'Returned by', 'Usual cause'] },
        rows: [
          { zh: ['404', 'ingress controller', 'host/path 没匹配上，或规则被后来的 apply 覆盖了'], en: ['404', 'the ingress controller', 'no host/path match, or a later apply overwrote the rule'] },
          { zh: ['503', 'ingress controller', '规则匹配但 Service 没有 endpoints / 名字写错'], en: ['503', 'the ingress controller', 'rule matched but the Service has no endpoints / wrong name'] },
          { zh: ['502', 'ingress controller', '连不上后端：网络策略、端口、Pod 挂掉'], en: ['502', 'the ingress controller', 'cannot reach the backend: policy, port, dead Pod'] },
          { zh: ['500', '你的应用', '这次终于是应用自己报错了'], en: ['500', 'your application', 'finally, an error from your app itself'] },
        ],
      },
    },
    {
      id: 'class',
      heading: { zh: 'IngressClass：集群里可能有好几个控制器', en: 'IngressClass: a cluster can run several controllers' },
      body: {
        zh: [
          '一个集群里可以同时装 ingress-nginx 和 云厂商自己的 controller，靠 IngressClass 区分：你的 Ingress 写了 ingressClassName: nginx，就由 nginx 那个控制器接管。',
          '如果写了一个不存在的 class，你的 Ingress 会被创建出来，但永远拿不到 ADDRESS，也不会有任何事件说「我不管这条」以外的信息 —— 这是很常见的一个「为什么不生效」原因。',
          '检查顺序：get ingress 看 ADDRESS 是否为空 → describe ingress 看 IngressClass → get ingressclass 看控制器是否存在。',
        ],
        en: [
          'A cluster can run ingress-nginx and a cloud provider controller side by side, told apart by IngressClass: your Ingress says ingressClassName: nginx, so the nginx controller picks it up.',
          'Write a class that does not exist and the Ingress is still created, but it never gets an ADDRESS and nothing useful happens — a very common "why is this not working".',
          'Check in this order: get ingress for an empty ADDRESS → describe ingress for the class → get ingressclass for whether that controller exists.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'create-ingress',
      title: { zh: '建第一个 Ingress', en: 'Create your first Ingress' },
      goal: {
        zh: '让 shop.sim.k8slab.io 的 /shop 路由到 tenant-a-web，并等它拿到 SLB 地址。',
        en: 'Route /shop on shop.sim.k8slab.io to tenant-a-web and wait for the SLB address.',
      },
      commands: ['kubectl apply -f tenant-a-app.yaml', 'kubectl apply -f tenant-a-ingress.yaml', 'kubectl get ingress -n tenant-a'],
      hint: {
        zh: 'apply 之后 ADDRESS 会先空一下（控制器正在创建负载均衡），几秒后再看就有了。',
        en: 'ADDRESS stays empty for a moment after apply (the controller is creating the load balancer). Look again in a few seconds.',
      },
      check: () => {
        const ingress = findIngress('tenant-a-shop', 'tenant-a')
        return !!ingress && !!ingress.address && ingress.rules.some((r) => r.host === 'shop.sim.k8slab.io')
      },
    },
    {
      id: 'through-ingress',
      title: { zh: '走域名把请求送进去', en: 'Send a request through the domain' },
      goal: {
        zh: '从 tenant-b 的 Pod 用域名访问，看到请求穿过 controller 落到 tenant-a 的 Pod 上。',
        en: 'Call the domain from a tenant-b Pod and watch the request cross the controller into a tenant-a Pod.',
      },
      commands: ['kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop'],
      hint: {
        zh: '响应头里有 server: nginx（说明是控制器转发）和 x-served-by（真正的 Pod）。多跑几次会换 Pod。',
        en: 'The response carries server: nginx (the controller forwarded it) and x-served-by (the real Pod). Repeat and the Pod changes.',
      },
      check: () => observedShopResponse(200),
    },
    {
      id: 'wrong-path',
      title: { zh: '路径写错：404 是谁给的？', en: 'Wrong path: who sends the 404?' },
      goal: {
        zh: '把路由改成 /store，再访问 /shop，看清 404 来自控制器而不是你的应用。',
        en: 'Change the route to /store, then call /shop and see that the 404 came from the controller, not your app.',
      },
      commands: [
        'kubectl apply -f tenant-a-ingress-wrong-path.yaml',
        'kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop',
      ],
      hint: {
        zh: '响应里能看到 nginx 的 404 页面。这时候去看应用的日志会发现什么都没有 —— 因为请求根本没到。',
        en: 'You get nginx\'s 404 page, and the application logs show nothing at all — the request never arrived.',
      },
      check: () => observedShopResponse(404),
    },
    {
      id: 'ghost-service',
      title: { zh: '后端服务不存在：503', en: 'Missing backend: 503' },
      goal: {
        zh: '把规则指向一个不存在的 Service，确认这次是 503 —— 和 404 的含义完全不同。',
        en: 'Point the rule at a Service that does not exist and confirm it is a 503 — very different from a 404.',
      },
      commands: [
        'kubectl apply -f tenant-a-ingress-ghost.yaml',
        'kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop',
      ],
      hint: {
        zh: '规则匹配上了（所以不是 404），但下一跳没有 endpoints（所以是 503）。用 get endpoints 对照着看。',
        en: 'The rule matched (so not a 404) but the next hop has no endpoints (so 503). Compare with get endpoints.',
      },
      check: () => observedShopResponse(503),
    },
    {
      id: 'compare-slb',
      title: { zh: '对比：直接给 Service 开 SLB', en: 'Compare: a load balancer straight on a Service' },
      goal: {
        zh: '给 tenant-a-web 再开一个 LoadBalancer 类型的 Service，看它会拿到自己的另一个公网 IP。',
        en: 'Create a LoadBalancer Service for tenant-a-web and see it get a second, separate public IP.',
      },
      commands: ['kubectl apply -f tenant-a-service-lb.yaml', 'kubectl get svc -n tenant-a', 'kubectl get ingress -n tenant-a'],
      hint: {
        zh: 'Service 的 EXTERNAL-IP 和 Ingress 的 ADDRESS 是两个不同的地址：一个是按服务买的，一个是共享入口。',
        en: 'The Service EXTERNAL-IP and the Ingress ADDRESS are two different addresses: one bought per service, one shared.',
      },
      check: () => {
        const svc = findService('tenant-a-public', 'tenant-a')
        const ingress = findIngress('tenant-a-shop', 'tenant-a')
        return !!svc?.externalIP && !!ingress?.address && svc.externalIP !== ingress.address
      },
    },
    {
      id: 'share-entry',
      title: { zh: '两个租户共享同一个入口', en: 'Two tenants, one entry point' },
      goal: {
        zh: '给 tenant-b 也加一条 Ingress，确认两条规则共用同一个 ADDRESS。',
        en: 'Add an Ingress for tenant-b and confirm both rules share one ADDRESS.',
      },
      commands: ['kubectl apply -f tenant-b-ingress.yaml', 'kubectl get ingress -A'],
      hint: {
        zh: '一个 SLB、两个域名、两条规则。这就是 Ingress 存在的理由：入口只有一个，规则可以无限加。',
        en: 'One SLB, two domains, two rules. That is the whole reason Ingress exists: one entry point, unlimited rules.',
      },
      check: () => {
        const a = findIngress('tenant-a-shop', 'tenant-a')
        const b = findIngress('tenant-b-shop', 'tenant-b')
        return !!a?.address && !!b?.address && a.address === b.address
      },
    },
  ],
  quiz: [
    {
      id: 'missing-backend',
      experimentId: 'ghost-service',
      type: 'choice',
      q: {
        zh: '访问 http://shop.sim.k8slab.io/shop 返回 503，说明什么？',
        en: 'A request to http://shop.sim.k8slab.io/shop returns 503. What does that tell you?',
      },
      options: [
        { zh: '域名没配对，Ingress 里没有这条规则', en: 'The host does not match any Ingress rule' },
        { zh: '规则匹配上了，但后端 Service 没有可用的 endpoints', en: 'The rule matched, but the backend Service has no ready endpoints' },
        { zh: '你的应用代码报错了', en: 'Your application code threw an error' },
      ],
      answer: 1,
      explain: {
        zh: '404 才是「没有规则」；503 是「有规则但没有后端」。看到一个状态码先问「谁返回的」——server: nginx 就说明是控制器，不是你的应用。',
        en: 'A 404 means "no rule"; a 503 means "a rule but no backend". Always ask who returned the code first — server: nginx means the controller, not your app.',
      },
    },
    {
      id: 'ingress-prerequisites',
      experimentId: 'create-ingress',
      type: 'multi',
      q: {
        zh: '一个 Ingress 要真的把流量送到 Pod，需要同时满足哪些条件？',
        en: 'What has to be true at the same time for an Ingress to actually deliver traffic?',
      },
      options: [
        { zh: '集群里有一个匹配 IngressClass 的控制器', en: 'A controller matching the IngressClass is running' },
        { zh: 'host 和 path 能匹配上规则', en: 'Host and path match a rule' },
        { zh: '后端 Service 存在并且有 endpoints', en: 'The backend Service exists and has endpoints' },
        { zh: '每个 Service 都必须有自己的 LoadBalancer', en: 'Every Service needs its own LoadBalancer' },
      ],
      answers: [0, 1, 2],
      explain: {
        zh: '前三项缺一不可：没有控制器就没有 ADDRESS，没匹配上就是 404，没 endpoints 就是 503。整章的重点正是最后一条是错的 —— 一个共享入口就够。',
        en: 'The first three are all required: no controller means no ADDRESS, no match means 404, no endpoints means 503. The point of the chapter is that the last one is false — one shared entry point suffices.',
      },
    },
    {
      id: 'ingress-request-path',
      experimentId: 'through-ingress',
      type: 'order',
      q: {
        zh: '把一次「公网请求打到 Pod」的路径按顺序排好。',
        en: 'Put the hops of a public request in order.',
      },
      items: [
        { zh: 'DNS 解析域名，得到 SLB 的公网 IP', en: 'DNS resolves the domain to the SLB public IP' },
        { zh: 'SLB 把连接交给 ingress controller', en: 'The SLB hands the connection to the ingress controller' },
        { zh: 'controller 按 host/path 找到后端 Service', en: 'The controller matches host/path to a backend Service' },
        { zh: 'Service 把请求转发给其中一个 Pod', en: 'The Service forwards it to one of the Pods' },
      ],
      explain: {
        zh: '两层负载均衡叠在一起：SLB 分发到控制器副本，Service 分发到 Pod。排错时先确定卡在哪一层，再看那一层的对象。',
        en: 'Two layers of load balancing stack up: the SLB spreads across controller replicas, the Service spreads across Pods. Find which layer is broken before looking at objects.',
      },
    },
  ],
}
