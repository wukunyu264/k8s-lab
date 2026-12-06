import { actedOn, applyFile, cluster, deleteService, endpointsOf, findDeployment, findService, runningOfDeployment } from '../sim/cluster'
import type { Chapter, Experiment } from './types'

function serviceObservations(name: string, namespace: string, chapter = 'service') {
  const service = findService(name, namespace)
  return service && cluster.serviceObservations.get(service.uid)?.[chapter]
}

export function serviceRepairSteps(chapter: string): NonNullable<Experiment['steps']> {
  return [
    {
      label: { zh: '复现无可用后端的请求失败', en: 'Reproduce the failed request with no backends' },
      check: () => serviceObservations('web-repair', 'default', chapter)?.sawNoEndpoints === true,
    },
    {
      label: { zh: '恢复指向 Web 副本的后端', en: 'Restore the web replicas as backends' },
      check: () => {
        const service = findService('web-repair', 'default')
        if (!service || service.port !== 80 || service.targetPort !== 80) return false
        const endpoints = endpointsOf(service)
        return endpoints.length > 0 && endpoints.every((pod) => pod.owner === 'web-demo')
      },
    },
    {
      label: { zh: '再次请求并收到 HTTP 200', en: 'Send another request and receive HTTP 200' },
      check: () => serviceObservations('web-repair', 'default', chapter)?.requestOk === true,
    },
  ]
}

const repairSteps = serviceRepairSteps('service')

export const chapterService: Chapter = {
  slug: 'service',
  index: 3,
  minutes: 21,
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
          'Service 的 selector 按标签选择同一命名空间的 Pod。真实集群用 EndpointSlice 记录后端及其就绪状态。模拟器把匹配且处于 Running 的 Pod 视为可用后端。',
          '关键点：Pod 变、endpoints 自动变，Service 的 IP 和名字不变。客户永远只知道 tenant-a-web 这个名字。',
        ],
        en: [
          'A Service is only three things: a selector (which Pods I want), a port (exposed port and container port), and a type (ClusterIP / NodePort / LoadBalancer).',
          'A Service selector matches Pod labels in its own namespace. Real clusters use EndpointSlices to record backends and their readiness. The simulator treats matching Running Pods as available.',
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
          '扩容后，等 5 个 Pod 就绪，可用后端会增加到 5 个。替换 Pod 期间，可用后端可能暂时减少。',
          '客户端可以继续访问同一个 Service 地址。删除 Pod 仍可能中断发往该 Pod 的现有连接。',
          '模拟器在 kubectl get svc 的输出中多显示一列 ENDPOINTS。真实集群请按 Service 名称查询 EndpointSlice。',
        ],
        en: [
          'Scale to 5 replicas and wait for them to become ready. Replacing a Pod can briefly reduce the number of available backends.',
          'Clients can keep using the same Service address. Existing connections to a deleted Pod may still be interrupted.',
          'The simulator adds an ENDPOINTS column to kubectl get svc. In a real cluster, query EndpointSlices by Service name.',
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
          '确认 Service 名称和端口后，检查它是否有可用后端。即使 Service 已有 ClusterIP，selector 拼错也会导致它选不到 Pod。本章模拟器会显示 Connection refused。',
          '真实集群中可用 kubectl get endpointslices -n tenant-a -l kubernetes.io/service-name=tenant-a-web 检查后端。再用 kubectl describe svc tenant-a-web -n tenant-a 查看 selector，并用 kubectl get pods -n tenant-a --show-labels 比对标签和 READY 列。',
          '有可用后端时，继续核对 targetPort、应用是否在该端口监听，以及网络策略是否允许请求。',
        ],
        en: [
          'After confirming the Service name and port, check whether it has usable backends. A typo in the selector can leave a Service with a ClusterIP and no matching Pods. This simulator reports Connection refused.',
          'In a real cluster, run kubectl get endpointslices -n tenant-a -l kubernetes.io/service-name=tenant-a-web to inspect backends. Compare the selector from kubectl describe svc tenant-a-web -n tenant-a with the labels and READY column from kubectl get pods -n tenant-a --show-labels.',
          'If backends are available, check targetPort, whether the app listens on that port, and whether network policy permits the request.',
        ],
      },
      tip: {
        zh: 'namespace 是隐形的一层：Service 只能选到同一个 namespace 里的 Pod。跨 namespace 的 selector 永远匹配不到。',
        en: 'Namespaces are an invisible layer: a Service can only select Pods in its own namespace. A cross-namespace selector never matches anything.',
      },
      reference: {
        title: { zh: 'Kubernetes 官方 Service 排障指南', en: 'Kubernetes guide to debugging Services' },
        url: 'https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/',
      },
    },
  ],
  experiments: [
    {
      id: 'web-service',
      title: { zh: '入门 · 通过 Service 访问 Web 应用', en: 'Start here · Reach the web app through a Service' },
      goal: { zh: '从集群内部访问 web-demo，并收到 HTTP 200。', en: 'Reach web-demo from inside the cluster and get HTTP 200.' },
      commands: [
        'kubectl apply -f web-demo-deploy.yaml',
        'kubectl apply -f web-demo-service.yaml',
        'kubectl exec deploy/web-demo -- curl web-demo',
      ],
      hint: { zh: '等副本运行后再发请求。留意 x-served-by，看看哪个 Pod 响应了请求。', en: 'Wait for the replicas, then send a request. Check x-served-by to see which Pod answered.' },
      check: () => serviceObservations('web-demo', 'default')?.requestOk === true,
    },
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
        return actedOn('service', 'apply', 'Service', 'tenant-a-web', 'tenant-a') &&
          actedOn('service', 'apply', 'Deployment', 'tenant-a-web', 'tenant-a') &&
          !!svc && !!d && endpointsOf(svc).length === 3 && runningOfDeployment(d).length === 3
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
      check: () => serviceObservations('tenant-a-web', 'tenant-a')?.requestOk === true,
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
        return actedOn('service', 'scale', 'Deployment', 'tenant-a-web', 'tenant-a', 5) && !!svc && endpointsOf(svc).length === 5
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
      check: () => serviceObservations('tenant-a-web', 'tenant-a')?.described === true,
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
        zh: '应用清单后再发请求。模拟器会显示 Connection refused，并指出 Service 没有可用后端。',
        en: 'Send a request after applying the manifest. The simulator reports Connection refused and identifies the missing backends.',
      },
      check: () => {
        const svc = findService('tenant-a-web', 'tenant-a')
        return !!svc && svc.selector.app === 'tenant-a-webb' && endpointsOf(svc).length === 0 &&
          serviceObservations('tenant-a-web', 'tenant-a')?.requestOk === false
      },
    },
    {
      id: 'repair-service',
      title: { zh: '独立挑战 · 恢复 Web 服务', en: 'Challenge · Restore the web service' },
      goal: {
        zh: '运行下方两条命令布置场景。等 web-demo 副本就绪后，验证 web-repair 无法访问。找到原因，用 YAML 编辑器修复 Service，再请求一次确认返回 HTTP 200。',
        en: 'Run the two setup commands below. Once the web-demo replicas are ready, reproduce the failure on web-repair. Diagnose the cause, fix the Service in the YAML editor, and verify HTTP 200.',
      },
      commands: ['kubectl apply -f web-demo-deploy.yaml', 'kubectl apply -f web-repair.yaml'],
      hint: {
        zh: '用 kubectl exec deploy/web-demo -- curl web-repair 复现故障。再检查 web-repair 的 selector 和实际 Pod 标签。',
        en: 'Reproduce the failure with kubectl exec deploy/web-demo -- curl web-repair. Then compare the Service selector with the actual Pod labels.',
      },
      moreHints: [
        {
          zh: '用 kubectl describe service web-repair 和 kubectl get pods --show-labels 找出差异。留意由 web-demo Deployment 创建的副本。',
          en: 'Use kubectl describe service web-repair and kubectl get pods --show-labels to find the mismatch. Look for the replicas managed by web-demo.',
        },
        {
          zh: '在 YAML 编辑器的“载入”菜单中打开 web-repair.yaml，调整 spec.selector 后应用，再重复第一次请求。',
          en: 'Load web-repair.yaml from the YAML editor menu. Adjust spec.selector, apply the manifest, and repeat your first request.',
        },
      ],
      steps: repairSteps,
      sandboxLab: 'sandbox-service-lab',
      check: () => repairSteps.every((step) => step.check()),
      restart: () => {
        if (!findDeployment('web-demo', 'default')) applyFile('web-demo-deploy.yaml')
        deleteService('web-repair', 'default')
        applyFile('web-repair.yaml')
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
        return actedOn('service', 'apply', 'Service', 'tenant-a-public', 'tenant-a') && !!svc && svc.type === 'LoadBalancer' && !!svc.externalIP
      },
    },
  ],
  quiz: [
    {
      id: 'selector-mismatch',
      experimentId: 'repair-service',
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
        zh: '如果 selector 和所有 Pod 的标签都对不上，Service 仍可保有 ClusterIP，但没有可用后端。',
        en: 'If the selector matches none of the Pod labels, the Service keeps its ClusterIP and has no usable backends.',
      },
    },
    {
      id: 'endpoint-membership',
      experimentId: 'scale-follows',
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
        zh: '同一命名空间中，标签匹配的新 Pod 就绪后可接收流量。此处数字类型的 targetPort 指定后端端口。',
        en: 'A new Pod with matching labels in the same namespace can serve traffic once ready. This example uses a numeric targetPort to specify the backend port.',
      },
    },
    {
      id: 'request-path',
      experimentId: 'first-request',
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
        zh: '客户端先解析域名，再访问 ClusterIP。集群数据平面将流量转发到后端 Pod 的端口。',
        en: 'The client resolves the DNS name and connects to the ClusterIP. The cluster data plane forwards traffic to the backend Pod port.',
      },
    },
  ],
}
