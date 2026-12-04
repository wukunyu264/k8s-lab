import type { Loc } from '../i18n'
import {
  certificateRenewAt,
  cluster,
  endpointsOf,
  findCertificate,
  findIngress,
  findTlsSecret,
  findDeployment,
  findPod,
  findService,
  gpuOwnerName,
  nodeUsage,
  podsOfDeployment,
} from './cluster'
import type { Selection } from './types'
import { toYaml } from './yaml'

export interface InspectResult {
  title: string
  subtitle: Loc
  doc: Record<string, any>
}

function resources(req: { cpu: number; memGi: number; gpu: number; gpuResource: string | null }) {
  const out: Record<string, any> = {
    cpu: String(req.cpu),
    memory: `${req.memGi}Gi`,
  }
  if (req.gpu > 0) out[req.gpuResource ?? 'nvidia.com/gpu'] = req.gpu
  return out
}

/** Builds an editable manifest for the current selection. */
export function selectionDoc(sel: Selection): InspectResult | null {
  if (!sel) return null

  if (sel.kind === 'pod') {
    const pod = findPod(sel.name, sel.namespace) ?? findPod(sel.name)
    if (!pod) return null
    const doc: Record<string, any> = {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: {
        name: pod.name,
        namespace: pod.namespace,
        labels: pod.labels,
        ...(pod.owner ? { ownerReferences: [{ kind: 'ReplicaSet', name: `${pod.owner}-7d8f9c6b5` }] } : {}),
      },
      spec: {
        ...(pod.nodeSelector ? { nodeSelector: pod.nodeSelector } : {}),
        ...(pod.tolerations?.length ? { tolerations: pod.tolerations } : {}),
        containers: [
          {
            name: 'trainer',
            image: pod.image,
            resources: {
              ...(pod.limits ? { limits: resources({ ...pod.req, ...pod.limits }) } : {}),
              requests: resources(pod.req),
            },
          },
        ],
        ...(pod.node ? { nodeName: pod.node } : {}),
      },
      status: {
        phase: pod.phase,
        ...(pod.node ? { podIP: podIP(pod) } : {}),
        ...(pod.gpuIndices.length
          ? { gpu: { units: pod.gpuIndices.length, resource: pod.req.gpuResource, node: pod.node } }
          : {}),
        ...(pod.message ? { message: pod.message } : {}),
      },
    }
    return {
      title: `pod/${pod.name}`,
      subtitle: {
        zh: '当前选中的 Pod（status 由模拟器实时填充）',
        en: 'Selected Pod (status is filled in live by the simulator)',
      },
      doc,
    }
  }

  if (sel.kind === 'deployment') {
    const d = findDeployment(sel.name, sel.namespace) ?? findDeployment(sel.name)
    if (!d) return null
    const pods = podsOfDeployment(d)
    const doc: Record<string, any> = {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: d.name, namespace: d.namespace, labels: d.labels },
      spec: {
        replicas: d.replicas,
        selector: { matchLabels: { app: d.name } },
        template: {
          metadata: { labels: d.labels },
          spec: {
            ...(d.nodeSelector ? { nodeSelector: d.nodeSelector } : {}),
            ...(d.tolerations?.length ? { tolerations: d.tolerations } : {}),
            containers: [
              {
                name: 'app',
                image: d.image,
                ...(d.port ? { ports: [{ containerPort: d.port }] } : {}),
                resources: {
                  ...(d.limits ? { limits: resources({ ...d.req, ...d.limits }) } : {}),
                  requests: resources(d.req),
                },
              },
            ],
          },
        },
      },
      status: {
        replicas: pods.length,
        readyReplicas: pods.filter((p) => p.phase === 'Running').length,
        pods: pods.map((p) => ({ name: p.name, phase: p.phase, node: p.node ?? 'none', gpu: p.gpuIndices.length })),
        ...(d.lastError ? { lastError: d.lastError } : {}),
      },
    }
    return {
      title: `deployment/${d.name}`,
      subtitle: { zh: 'Deployment 与它正在管的 Pod', en: 'The Deployment and the Pods it currently owns' },
      doc,
    }
  }

  if (sel.kind === 'service') {
    const svc = findService(sel.name, sel.namespace) ?? findService(sel.name)
    if (!svc) return null
    const endpoints = endpointsOf(svc)
    const doc: Record<string, any> = {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: svc.name, namespace: svc.namespace },
      spec: {
        type: svc.type,
        selector: svc.selector,
        ports: [{ port: svc.port, targetPort: svc.targetPort, protocol: 'TCP' }],
      },
      status: {
        loadBalancer: svc.externalIP ? { ingress: [{ ip: svc.externalIP }] } : {},
        clusterIP: svc.clusterIP,
        endpoints: endpoints.map((p) => `${podIP(p)}:${svc.targetPort} (${p.name})`),
      },
    }
    return {
      title: `service/${svc.name}`,
      subtitle: {
        zh: 'Service 用 selector 找到后端 Pod；selector 一变，endpoints 立刻重算。',
        en: 'A Service finds backends through its selector; change the selector and the endpoints are recomputed immediately.',
      },
      doc,
    }
  }

  if (sel.kind === 'ingress') {
    const ingress = findIngress(sel.name, sel.namespace) ?? findIngress(sel.name)
    if (!ingress) return null
    const doc: Record<string, any> = {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'Ingress',
      metadata: { name: ingress.name, namespace: ingress.namespace },
      spec: {
        ingressClassName: ingress.className,
        ...(ingress.tls
          ? { tls: [{ hosts: ingress.tls.hosts, secretName: ingress.tls.secretName }] }
          : {}),
        rules: ingress.rules.map((rule) => ({
          host: rule.host,
          http: {
            paths: rule.paths.map((path) => ({
              path: path.path,
              pathType: path.pathType,
              backend: { service: { name: path.serviceName, port: { number: path.servicePort } } },
            })),
          },
        })),
      },
      status: {
        loadBalancer: ingress.address ? { ingress: [{ ip: ingress.address }] } : {},
      },
    }
    return {
      title: `ingress/${ingress.name}`,
      subtitle: {
        zh: 'Ingress 的规则，以及它当前拿到的入口地址',
        en: 'The Ingress rules and the entry address it currently holds',
      },
      doc,
    }
  }

  if (sel.kind === 'certificate') {
    const cert = findCertificate(sel.name, sel.namespace) ?? findCertificate(sel.name)
    if (!cert) return null
    const secret = findTlsSecret(cert.secretName, cert.namespace)
    const doc: Record<string, any> = {
      apiVersion: 'cert-manager.io/v1',
      kind: 'Certificate',
      metadata: { name: cert.name, namespace: cert.namespace },
      spec: {
        secretName: cert.secretName,
        dnsNames: cert.dnsNames,
        issuerRef: { name: cert.issuerName, kind: cert.issuerKind },
      },
      status: {
        conditions: [
          {
            type: 'Ready',
            status: cert.phase === 'Ready' ? 'True' : 'False',
            reason: cert.phase,
            message: cert.message,
          },
        ],
        ...(cert.phase === 'Ready'
          ? {
              notBefore: new Date(cert.notBefore).toISOString(),
              notAfter: new Date(cert.notAfter).toISOString(),
              renewalTime: new Date(certificateRenewAt(cert)).toISOString(),
              renewals: cert.renewals,
            }
          : {}),
        secret: secret ? { name: secret.name, hosts: secret.hosts } : null,
      },
    }
    return {
      title: `certificate/${cert.name}`,
      subtitle: {
        zh: 'cert-manager 的申请对象与它写进 Secret 的结果',
        en: 'The cert-manager request and the result written into its Secret',
      },
      doc,
    }
  }

  const node = cluster.nodes.find((n) => n.name === sel.name)
  if (!node) return null
  const u = nodeUsage(node)
  const doc: Record<string, any> = {
    apiVersion: 'v1',
    kind: 'Node',
    metadata: { name: node.name, labels: node.labels },
    spec: {
      taints: node.taints,
      ...(node.gpu ? { gpuMode: node.gpuMode, shareableUnits: u.gpuCapacity } : {}),
    },
    status: {
      conditions: [{ type: 'Ready', status: node.ready ? 'True' : 'False' }],
      allocatable: {
        cpu: String(node.cpu),
        memory: `${node.memGi}Gi`,
        [node.gpuMode === 'mig' ? 'nvidia.com/mig-1g.5gb' : 'nvidia.com/gpu']: u.gpuCapacity,
      },
      capacityUsed: {
        cpu: String(u.cpu),
        memory: `${u.memGi}Gi`,
        gpuUnits: u.gpuUsed,
      },
      gpuCards: node.gpuOwner.reduce<Record<string, any>[]>((acc, _uid, index) => {
        const card = Math.floor(index / node.slicesPerCard)
        if (!acc[card]) acc[card] = { card, units: [] }
        const owner = gpuOwnerName(node, index)
        acc[card].units.push(owner ?? null)
        return acc
      }, []),
      pods: u.pods.map((p) => ({
        namespace: p.namespace,
        name: p.name,
        phase: p.phase,
        gpuUnits: p.gpuIndices,
      })),
    },
  }
  return {
    title: `node/${node.name}`,
    subtitle: {
      zh: '节点视角：每张卡、每个切片归谁，一眼看清',
      en: 'The node view: every card and slice, and who holds it',
    },
    doc,
  }
}

export function inspectSelection(sel: Selection): { title: string; subtitle: Loc; yaml: string } | null {
  const result = selectionDoc(sel)
  if (!result) return null
  return { title: result.title, subtitle: result.subtitle, yaml: toYaml(result.doc) }
}

export function podIP(pod: { uid: string }): string {
  const digits = pod.uid.replace(/\D/g, '') || '1'
  const n = Number(digits.slice(-3))
  return `10.244.${1 + (n % 3)}.${10 + (n % 200)}`
}
