import type { Loc } from '../i18n'
import { toYaml } from './yaml'

export const GATEWAY_CLASS = 'k8slab'
export const GATEWAY_HOST = 'shop.gateway.k8slab.test'
export const GATEWAY_PATH = '/shop'

export interface ManifestFile {
  /** file name used by `kubectl apply -f` */
  path: string
  /** short bilingual note rendered above the YAML */
  note: Loc
  docs: Record<string, any>[]
}

const podDoc = (
  name: string,
  namespace: string,
  image: string,
  cpu: string,
  mem: string,
  gpu: number,
  extra: { metadata?: Record<string, any>; spec?: Record<string, any>; gpuResource?: string } = {},
): Record<string, any> => ({
  apiVersion: 'v1',
  kind: 'Pod',
  metadata: {
    name,
    namespace,
    labels: { tenant: namespace, workload: 'training' },
    ...(extra.metadata ?? {}),
  },
  spec: {
    containers: [
      {
        name: 'trainer',
        image,
        resources: {
          limits: { cpu, memory: mem, [extra.gpuResource ?? 'nvidia.com/gpu']: gpu },
        },
      },
    ],
    ...(extra.spec ?? {}),
  },
})

const deploymentDoc = (
  name: string,
  namespace: string,
  replicas: number,
  image: string,
  io: {
    cpu: string
    mem: string
    gpu?: number
    gpuResource?: string
    port?: number
    requests?: { cpu?: string; mem?: string }
    nodeSelector?: Record<string, string>
    tolerations?: Record<string, any>[]
    labels?: Record<string, string>
    annotations?: Record<string, string>
  },
): Record<string, any> => {
  const labels = { app: name, tenant: namespace, ...(io.labels ?? {}) }
  const resources: Record<string, any> = {
    limits: {
      cpu: io.cpu,
      memory: io.mem,
      ...(io.gpu ? { [io.gpuResource ?? 'nvidia.com/gpu']: io.gpu } : {}),
    },
  }
  if (io.requests) {
    resources.requests = {
      ...(io.requests.cpu ? { cpu: io.requests.cpu } : {}),
      ...(io.requests.mem ? { memory: io.requests.mem } : {}),
    }
  }
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name, namespace, labels },
    spec: {
      replicas,
      selector: { matchLabels: { app: name } },
      template: {
        metadata: { labels, ...(io.annotations ? { annotations: io.annotations } : {}) },
        spec: {
          ...(io.nodeSelector ? { nodeSelector: io.nodeSelector } : {}),
          ...(io.tolerations ? { tolerations: io.tolerations } : {}),
          containers: [
            {
              name: 'app',
              image,
              ...(io.port ? { ports: [{ containerPort: io.port }] } : {}),
              resources,
            },
          ],
        },
      },
    },
  }
}

const serviceDoc = (
  name: string,
  namespace: string,
  selector: Record<string, string>,
  port: number,
  targetPort: number,
  type: 'ClusterIP' | 'NodePort' | 'LoadBalancer' = 'ClusterIP',
): Record<string, any> => ({
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name, namespace, labels: { app: name } },
  spec: {
    type,
    selector,
    ports: [{ port, targetPort, protocol: 'TCP' }],
  },
})

const ingressDoc = (
  name: string,
  namespace: string,
  host: string,
  routes: { path: string; service: string; port?: number }[],
  tls?: { secretName: string; hosts?: string[] },
): Record<string, any> => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: { name, namespace, labels: { app: name } },
  spec: {
    ingressClassName: 'nginx',
    ...(tls
      ? { tls: [{ hosts: tls.hosts ?? [host], secretName: tls.secretName }] }
      : {}),
    rules: [
      {
        host,
        http: {
          paths: routes.map((route) => ({
            path: route.path,
            pathType: 'Prefix',
            backend: { service: { name: route.service, port: { number: route.port ?? 80 } } },
          })),
        },
      },
    ],
  },
})

const issuerDoc = (name = 'letsencrypt', kind: 'ClusterIssuer' | 'Issuer' = 'ClusterIssuer'): Record<string, any> => ({
  apiVersion: 'cert-manager.io/v1',
  kind,
  metadata: { name },
  spec: {
    acme: {
      server: 'https://acme-v02.api.letsencrypt.org/directory',
      email: 'platform@sim.k8slab.io',
      privateKeySecretRef: { name: `${name}-account-key` },
      solvers: [{ http01: { ingress: { ingressClassName: 'nginx' } } }],
    },
  },
})

const certificateDoc = (
  name: string,
  namespace: string,
  secretName: string,
  dnsNames: string[],
  issuerName = 'letsencrypt',
): Record<string, any> => ({
  apiVersion: 'cert-manager.io/v1',
  kind: 'Certificate',
  metadata: { name, namespace },
  spec: {
    secretName,
    dnsNames,
    issuerRef: { name: issuerName, kind: 'ClusterIssuer' },
  },
})

const netpolDoc = (name: string, namespace: string, appLabel: string, allowFrom: string[]): Record<string, any> => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name, namespace },
  spec: {
    podSelector: { matchLabels: { app: appLabel } },
    policyTypes: ['Ingress'],
    ingress: allowFrom.length
      ? [
          {
            from: allowFrom.map((ns) => ({
              namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': ns } },
            })),
          },
        ]
      : [],
  },
})

const webDemoImage = 'nginx:alpine'

export const MANIFESTS: ManifestFile[] = [
  {
    path: 'web-demo-pod.yaml',
    note: { zh: '入门练习使用的纯 CPU Web Pod。', en: 'CPU-only web Pod for the introductory exercise.' },
    docs: [{
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: 'web-demo', namespace: 'default', labels: { app: 'web-demo-pod' } },
      spec: { containers: [{ name: 'web', image: webDemoImage, ports: [{ containerPort: 80 }] }] },
    }],
  },
  {
    path: 'web-demo-deploy.yaml',
    note: { zh: '让同一个 Web 镜像保持两个副本。', en: 'Keep two replicas of the same web image running.' },
    docs: [deploymentDoc('web-demo', 'default', 2, webDemoImage, { cpu: '100m', mem: '64Mi', port: 80 })],
  },
  {
    path: 'web-demo-service.yaml',
    note: { zh: '通过 ClusterIP 访问入门练习的 Web 应用。', en: 'Reach the introductory web app through a ClusterIP Service.' },
    docs: [serviceDoc('web-demo', 'default', { app: 'web-demo' }, 80, 80)],
  },
  {
    path: 'web-repair.yaml',
    note: { zh: 'Service 独立排障挑战的初始清单。', en: 'Starting manifest for the independent Service troubleshooting challenge.' },
    docs: [serviceDoc('web-repair', 'default', { app: 'web-demo-v2' }, 80, 80)],
  },
  /* ------------------------------- chapter 1 ------------------------------- */
  {
    path: 'tenant-a-pod.yaml',
    note: {
      zh: '租户 A 的一个训练任务：1 张 GPU。先看它怎么被调度到某台机器。',
      en: 'One training job for tenant A: a single GPU. Watch how it lands on a node.',
    },
    docs: [podDoc('tenant-a-job', 'tenant-a', 'registry.local/pytorch:2.4-cuda12', '4', '16Gi', 1)],
  },
  {
    path: 'tenant-b-pod.yaml',
    note: {
      zh: '租户 B 的训练任务：2 张 GPU。它在同一个卡池里排队。',
      en: 'A tenant B job asking for 2 GPUs. It queues in the same pool of cards.',
    },
    docs: [podDoc('tenant-b-job', 'tenant-b', 'registry.local/tensorflow:2.16-cuda12', '8', '32Gi', 2)],
  },
  {
    path: 'oversized-pod.yaml',
    note: {
      zh: '一次要 9 张卡，但任何一台机器最多只有 8 张 —— 会发生什么？',
      en: 'This one asks for 9 cards while no single machine has more than 8. What happens?',
    },
    docs: [podDoc('greedy-job', 'tenant-a', 'registry.local/pytorch:2.4-cuda12', '16', '64Gi', 9)],
  },
  {
    path: 'broken-image-pod.yaml',
    note: {
      zh: '注解让模拟器假装镜像拉不下来。真实集群里这通常意味着私有仓库没配 imagePullSecrets。',
      en: 'The annotation tells the simulator to fail the image pull. In a real cluster this usually means a private registry without imagePullSecrets.',
    },
    docs: [
      podDoc('broken-job', 'tenant-b', 'registry.internal/private/trainer:v9', '4', '8Gi', 1, {
        metadata: { annotations: { 'sim.k8slab.io/fail-image-pull': 'true' } },
      }),
    ],
  },
  {
    path: 'tenant-a-deployment.yaml',
    note: {
      zh: '用 Deployment 描述「我要 3 个副本一直在跑」，而不是自己造 3 个 Pod。',
      en: 'A Deployment describes "I want 3 copies running at all times" instead of hand-creating 3 Pods.',
    },
    docs: [
      deploymentDoc('tenant-a-web', 'tenant-a', 3, 'registry.local/pytorch-serve:1.2', {
        cpu: '4',
        mem: '16Gi',
        gpu: 1,
        port: 8080,
      }),
    ],
  },
  {
    path: 'tenant-b-deployment.yaml',
    note: {
      zh: '租户 B 要 2 个副本，每个占 2 张卡 —— 一共吃掉 4 张。',
      en: 'Tenant B wants 2 replicas with 2 cards each — 4 cards in total.',
    },
    docs: [
      deploymentDoc('tenant-b-web', 'tenant-b', 2, 'registry.local/tf-serve:2.16', {
        cpu: '8',
        mem: '32Gi',
        gpu: 2,
        port: 8501,
      }),
    ],
  },

  {
    path: 'tenant-a-web-v2.yaml',
    note: {
      zh: '同一个 Deployment，只把镜像换成 2.0。apply 之后控制器会一个个换 Pod，而不是全杀重来。',
      en: 'The same Deployment with the image bumped to 2.0. After apply the controller swaps Pods one at a time instead of killing everything.',
    },
    docs: [
      deploymentDoc('tenant-a-web', 'tenant-a', 5, 'registry.local/pytorch-serve:2.0', {
        cpu: '4',
        mem: '16Gi',
        gpu: 1,
        port: 8080,
      }),
    ],
  },
  {
    path: 'tenant-a-web-broken.yaml',
    note: {
      zh: '新镜像根本拉不下来。滚动更新会卡住：新 Pod 起不来，老 Pod 继续服务 —— 这正是回滚存在的意义。',
      en: 'The new image cannot be pulled. The rollout stalls: new Pods never start while old ones keep serving — exactly why rollback exists.',
    },
    docs: [
      deploymentDoc('tenant-a-web', 'tenant-a', 5, 'registry.internal/private/serve:3.0-rc', {
        cpu: '4',
        mem: '16Gi',
        gpu: 1,
        port: 8080,
        annotations: { 'sim.k8slab.io/fail-image-pull': 'true' },
      }),
    ],
  },

  /* ------------------------------- chapter 3 ------------------------------- */
  {
    path: 'tenant-a-app.yaml',
    note: {
      zh: '一个文件里两件事：3 个副本的 Deployment + 一个 Service。Service 靠 selector 找到 Pod。',
      en: 'Two things in one file: a 3-replica Deployment plus a Service. The Service finds Pods through its selector.',
    },
    docs: [
      deploymentDoc('tenant-a-web', 'tenant-a', 3, 'registry.local/pytorch-serve:1.2', {
        cpu: '4',
        mem: '16Gi',
        gpu: 1,
        port: 8080,
      }),
      serviceDoc('tenant-a-web', 'tenant-a', { app: 'tenant-a-web' }, 80, 8080, 'ClusterIP'),
    ],
  },
  {
    path: 'tenant-a-service-typo.yaml',
    note: {
      zh: 'selector 写错了一个字母。Service 依然存在、IP 依然在，但它什么都找不到 —— 这是最常见的「服务 502」。',
      en: 'The selector has one letter wrong. The Service still exists with the same IP, but it matches nothing — the classic cause of 502s.',
    },
    docs: [serviceDoc('tenant-a-web', 'tenant-a', { app: 'tenant-a-webb' }, 80, 8080, 'ClusterIP')],
  },
  {
    path: 'tenant-a-service-lb.yaml',
    note: {
      zh: 'type: LoadBalancer 会让云厂商分配一个外部 IP（阿里云上就是一个 SLB）。这一章先看到 IP，链路留到第 7 章。',
      en: 'type: LoadBalancer asks the cloud for an external IP (an SLB on Alibaba Cloud). We only look at the IP here; the whole path is chapter 7.',
    },
    docs: [serviceDoc('tenant-a-public', 'tenant-a', { app: 'tenant-a-web' }, 80, 8080, 'LoadBalancer')],
  },

  /* ------------------------------- chapter 4 ------------------------------- */
  {
    path: 'tenant-a-pin-node02.yaml',
    note: {
      zh: 'nodeSelector 把 Pod 钉在带指定标签的机器上。这里钉到 gpu-node-02。',
      en: 'nodeSelector pins the Pod to machines carrying a label. Here: gpu-node-02.',
    },
    docs: [
      podDoc('pinned-job', 'tenant-a', 'registry.local/pytorch:2.4-cuda12', '4', '16Gi', 1, {
        spec: { nodeSelector: { 'kubernetes.io/hostname': 'gpu-node-02' } },
      }),
    ],
  },
  {
    path: 'tenant-a-pin-h100.yaml',
    note: {
      zh: '这台集群里没有 H100。标签匹配不上，Pod 就永远调度不出去 —— 别把它当成故障，它是配置写错了。',
      en: 'There is no H100 in this cluster. With no matching label the Pod can never schedule — that is a config bug, not a failure.',
    },
    docs: [
      podDoc('h100-only', 'tenant-a', 'registry.local/pytorch:2.4-cuda12', '4', '16Gi', 1, {
        spec: { nodeSelector: { 'nvidia.com/gpu.product': 'H100-SXM5-80GB' } },
      }),
    ],
  },
  {
    path: 'tenant-a-heavy-deploy.yaml',
    note: {
      zh: 'requests 决定 Pod 被放到哪台机器（不是 limits）。每个副本要 24 核，所以一台 32 核的机器只能放一个。',
      en: 'requests decide placement, not limits. Each replica wants 24 cores, so a 32-core machine fits only one.',
    },
    docs: [
      deploymentDoc('tenant-a-heavy', 'tenant-a', 2, 'registry.local/etl:0.9', {
        cpu: '32',
        mem: '64Gi',
        requests: { cpu: '24', mem: '32Gi' },
      }),
    ],
  },
  {
    path: 'tenant-a-taint-test.yaml',
    note: {
      zh: '它想上 gpu-node-02，但没有对应的 toleration。节点一旦打好 taint，这个 Pod 就上不去。',
      en: 'It wants gpu-node-02 but has no matching toleration. Once the node is tainted, this Pod cannot land.',
    },
    docs: [
      deploymentDoc('tenant-a-taint-test', 'tenant-a', 1, 'registry.local/pytorch:2.4-cuda12', {
        cpu: '4',
        mem: '8Gi',
        gpu: 1,
        nodeSelector: { 'kubernetes.io/hostname': 'gpu-node-02' },
      }),
    ],
  },
  {
    path: 'tenant-b-tolerated-pod.yaml',
    note: {
      zh: '同样的目标节点，但带上了 toleration：只有被「允许」的 Pod 才能用这台被污染的机器。',
      en: 'Same target node, but with a toleration: only Pods that explicitly tolerate the taint may use that machine.',
    },
    docs: [
      podDoc('dedicated-job', 'tenant-b', 'registry.local/tensorflow:2.16-cuda12', '4', '8Gi', 1, {
        spec: {
          nodeSelector: { 'kubernetes.io/hostname': 'gpu-node-02' },
          tolerations: [{ key: 'dedicated', operator: 'Equal', value: 'tenant-b', effect: 'NoSchedule' }],
        },
      }),
    ],
  },

  /* ------------------------------- chapter 5 ------------------------------- */
  {
    path: 'gpu-fill-node01.yaml',
    note: {
      zh: '8 个副本，每个 1 张整卡，全部钉在 gpu-node-01：正好把这台机器的 8 张卡占满。',
      en: '8 replicas, one whole card each, all pinned to gpu-node-01: exactly fills its 8 cards.',
    },
    docs: [
      deploymentDoc('gpu-fill', 'tenant-a', 8, 'registry.local/pytorch:2.4-cuda12', {
        cpu: '2',
        mem: '8Gi',
        gpu: 1,
        nodeSelector: { 'kubernetes.io/hostname': 'gpu-node-01' },
      }),
    ],
  },
  {
    path: 'mig-tenant-pod.yaml',
    note: {
      zh: '它申请的不是整卡，而是 MIG 切片 nvidia.com/mig-1g.5gb。资源名不一样，能去的节点也不一样。',
      en: 'It asks for a MIG slice (nvidia.com/mig-1g.5gb) rather than a whole card. Different resource name, different nodes.',
    },
    docs: [
      podDoc('mig-job', 'tenant-a', 'registry.local/inference:1.0', '2', '4Gi', 1, {
        gpuResource: 'nvidia.com/mig-1g.5gb',
      }),
    ],
  },
  {
    path: 'whole-card-pod.yaml',
    note: {
      zh: '一个要整卡的 Pod。如果只有 MIG 节点还有余量，它也去不了 —— 资源名对不上就是不行。',
      en: 'A Pod that needs a whole card. Even if a MIG node has spare slices, it cannot go there — the resource names do not match.',
    },
    docs: [podDoc('whole-card-job', 'tenant-b', 'registry.local/pytorch:2.4-cuda12', '4', '16Gi', 1)],
  },

  /* ------------------------------- chapter 6 ------------------------------- */
  {
    path: 'tenant-b-app.yaml',
    note: {
      zh: '另一个租户的工作负载，用来测试「能不能访问 tenant-a」。',
      en: 'Another tenant\'s workload, used to test whether it can reach tenant-a.',
    },
    docs: [
      deploymentDoc('tenant-b-worker', 'tenant-b', 1, 'registry.local/tf-serve:2.16', {
        cpu: '2',
        mem: '4Gi',
        port: 8501,
      }),
    ],
  },
  {
    path: 'tenant-a-quota.yaml',
    note: {
      zh: 'ResourceQuota 是租户的硬上限。配额一旦存在，控制器也绕不过它 —— 副本数写 8，实际只能建到 6。',
      en: 'A ResourceQuota is a hard tenant ceiling. Once set, even the controller cannot go past it: it asks for 8 replicas and only gets 6.',
    },
    docs: [
      {
        apiVersion: 'v1',
        kind: 'ResourceQuota',
        metadata: { name: 'tenant-a-quota', namespace: 'tenant-a' },
        spec: {
          hard: {
            pods: '8',
            cpu: '24',
            memory: '96Gi',
            'nvidia.com/gpu': '6',
          },
        },
      },
    ],
  },
  {
    path: 'tenant-a-netpol-deny.yaml',
    note: {
      zh: '一张「拒绝所有入站」的策略。只要它选中了某个 Pod，这个 Pod 就只接受白名单里的命名空间。',
      en: 'A deny-all-ingress policy. Once it selects a Pod, that Pod only accepts traffic from allow-listed namespaces.',
    },
    docs: [netpolDoc('tenant-a-isolation', 'tenant-a', 'tenant-a-web', [])],
  },
  {
    path: 'tenant-a-netpol-allow-tb.yaml',
    note: {
      zh: '同名策略，白名单里加上了 tenant-a 自己和 tenant-b。注意：策略一旦选中某个 Pod，连它自己租户的流量也要显式写进白名单。',
      en: 'Same policy name, with tenant-a itself and tenant-b added to the allow list. Note: once a policy selects a Pod, even its own namespace must be listed explicitly.',
    },
    docs: [netpolDoc('tenant-a-isolation', 'tenant-a', 'tenant-a-web', ['tenant-a', 'tenant-b'])],
  },

  /* ------------------------------- chapter 7 ------------------------------- */
  {
    path: 'web-gateway.yaml',
    note: { zh: '用模拟器内置的 GatewayClass 创建 HTTP 监听器。', en: 'Create an HTTP listener with the simulator’s built-in GatewayClass.' },
    docs: [{
      apiVersion: 'gateway.networking.k8s.io/v1',
      kind: 'Gateway',
      metadata: { name: 'web-gateway', namespace: 'default' },
      spec: {
        gatewayClassName: GATEWAY_CLASS,
        listeners: [{ name: 'http', protocol: 'HTTP', port: 80 }],
      },
    }],
  },
  {
    path: 'web-httproute-broken.yaml',
    note: { zh: '这条 HTTPRoute 已绑定入口，后端 Service 名称需要修复。', en: 'This HTTPRoute attaches to the Gateway and its backend Service name needs repair.' },
    docs: [{
      apiVersion: 'gateway.networking.k8s.io/v1',
      kind: 'HTTPRoute',
      metadata: { name: 'web-route', namespace: 'default' },
      spec: {
        parentRefs: [{ name: 'web-gateway', sectionName: 'http' }],
        hostnames: [GATEWAY_HOST],
        rules: [{
          matches: [{ path: { type: 'PathPrefix', value: GATEWAY_PATH } }],
          backendRefs: [{ name: 'web-demo-typo', port: 80 }],
        }],
      },
    }],
  },
  {
    path: 'tenant-a-ingress.yaml',
    note: {
      zh: '一个 Ingress：域名 shop.sim.k8slab.io 的 /shop 路由到 tenant-a-web。提交后要先等一下才会拿到 SLB 地址。',
      en: 'One Ingress: the /shop path on shop.sim.k8slab.io goes to tenant-a-web. The SLB address shows up a moment after you apply it.',
    },
    docs: [ingressDoc('tenant-a-shop', 'tenant-a', 'shop.sim.k8slab.io', [{ path: '/shop', service: 'tenant-a-web' }])],
  },
  {
    path: 'tenant-a-ingress-wrong-path.yaml',
    note: {
      zh: '路径写成 /store —— 控制器会给你一个 404，而且这个 404 不是你的应用返回的。',
      en: 'The path is /store — the controller answers with a 404 that did not come from your application.',
    },
    docs: [
      ingressDoc('tenant-a-shop', 'tenant-a', 'shop.sim.k8slab.io', [{ path: '/store', service: 'tenant-a-web' }]),
    ],
  },
  {
    path: 'tenant-a-ingress-ghost.yaml',
    note: {
      zh: '规则匹配上了，但后端 Service 根本不存在 —— 这时是 503，不是 404，也不是 502。',
      en: 'The rule matches but the backend Service does not exist — that is a 503, not a 404 and not a 502.',
    },
    docs: [
      ingressDoc('tenant-a-shop', 'tenant-a', 'shop.sim.k8slab.io', [{ path: '/shop', service: 'tenant-a-ghost' }]),
    ],
  },
  {
    path: 'tenant-b-ingress.yaml',
    note: {
      zh: '第二个租户的 Ingress：另一个域名，共用同一个 SLB 地址。入口只有一个，规则可以有很多条。',
      en: 'A second tenant shares the same SLB address on a different domain. One entry point, many rules.',
    },
    docs: [
      ingressDoc('tenant-b-shop', 'tenant-b', 'shop-b.sim.k8slab.io', [{ path: '/', service: 'tenant-b-web' }]),
    ],
  },

  /* ------------------------------- chapter 8 ------------------------------- */
  {
    path: 'letsencrypt-issuer.yaml',
    note: {
      zh: 'ClusterIssuer：告诉 cert-manager 去哪个 ACME 服务器申请证书、用哪种挑战方式。',
      en: 'A ClusterIssuer tells cert-manager which ACME server to talk to and which challenge to use.',
    },
    docs: [issuerDoc('letsencrypt')],
  },
  {
    path: 'shop-cert.yaml',
    note: {
      zh: '申请 shop.sim.k8slab.io 的证书。cert-manager 签发成功后会把证书写进 Secret shop-tls。',
      en: 'Request a certificate for shop.sim.k8slab.io. Once issued, cert-manager writes it into the Secret shop-tls.',
    },
    docs: [certificateDoc('shop-cert', 'tenant-a', 'shop-tls', ['shop.sim.k8slab.io'])],
  },
  {
    path: 'shop-cert-wrong-host.yaml',
    note: {
      zh: '证书域名写成 www.sim.k8slab.io，却仍然塞进同一个 Secret —— 证书是 Ready 的，但浏览器会报域名不匹配。',
      en: 'The certificate covers www.sim.k8slab.io but is stored in the same Secret — it is Ready, yet the browser rejects the hostname.',
    },
    docs: [certificateDoc('shop-cert', 'tenant-a', 'shop-tls', ['www.sim.k8slab.io'])],
  },
  {
    path: 'shop-cert-bad-issuer.yaml',
    note: {
      zh: 'issuerRef 指向一个不存在的 ClusterIssuer，cert-manager 会卡在 False 并告诉你为什么。',
      en: 'The issuerRef points at a ClusterIssuer that does not exist; cert-manager stays False and tells you why.',
    },
    docs: [certificateDoc('shop-cert-broken', 'tenant-a', 'shop-tls-broken', ['shop.sim.k8slab.io'], 'letsencrypt-prod')],
  },
  {
    path: 'tenant-a-ingress-tls.yaml',
    note: {
      zh: '给 Ingress 加上 tls 段，引用 shop-tls。同一个域名从此同时支持 80 和 443。',
      en: 'Adds the tls section to the Ingress pointing at shop-tls, so the same host serves both 80 and 443.',
    },
    docs: [
      ingressDoc(
        'tenant-a-shop',
        'tenant-a',
        'shop.sim.k8slab.io',
        [{ path: '/shop', service: 'tenant-a-web' }],
        { secretName: 'shop-tls' },
      ),
    ],
  },
]

export function findManifest(input: string): ManifestFile | undefined {
  const clean = input.replace(/^\.\//, '').split('/').pop()?.toLowerCase() ?? ''
  return MANIFESTS.find((m) => m.path.toLowerCase() === clean)
}

export function manifestYaml(file: ManifestFile): string {
  return file.docs.map((doc) => toYaml(doc)).join('\n---\n')
}

export function manifestPaths(): string[] {
  return MANIFESTS.map((m) => m.path)
}
