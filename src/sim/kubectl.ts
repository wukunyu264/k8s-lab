import { GATEWAY_CLASS, MANIFESTS, findManifest, manifestPaths, manifestYaml } from './manifests'
import { ageOf, cpuText, memText, pct } from './format'
import { editorYaml, applyEditorYaml } from './editorStore'
import { podIP } from './inspect'
import { locale } from '../i18n'
import { curlGateway, findGateway, findHttpRoute, httpRouteStatus } from './gateway'
import {
  applyFile,
  canReach,
  certificateRenewAt,
  checkTls,
  cluster,
  curlService,
  curlTarget,
  deleteCertificate,
  deleteDeployment,
  deleteIngress,
  deleteIssuer,
  deleteNetpol,
  deletePod,
  deleteQuota,
  deleteService,
  endpointsOf,
  findCertificate,
  findDeployment,
  findIngress,
  findIssuer,
  findPod,
  findQuota,
  findService,
  findTlsSecret,
  gpuOwnerName,
  gpuOwnerPod,
  gpuResourceOf,
  labelNode,
  netpolsIn,
  nodeUsage,
  observeService,
  parseUrl,
  podsOfDeployment,
  quotaUsage,
  recordObservation,
  rolloutState,
  rolloutUndo,
  runningOfDeployment,
  scaleDeployment,
  setDeploymentImage,
  setSelection,
  simulateCertificateExpiry,
  taintNode,
  totalGpu,
  totalGpuCapacity,
  totalGpuUsed,
  usedCards,
} from './cluster'
import type {
  KCertificate,
  KDeployment,
  KEvent,
  KIngress,
  KNode,
  KPod,
  KQuota,
  KService,
  TermLine,
} from './types'

export interface ExecResult {
  lines: TermLine[]
  clear?: boolean
}

const out = (text: string, kind: TermLine['kind'] = 'out'): TermLine => ({ text, kind })
const blank = (): TermLine => ({ text: '' })

/* -------------------------------------------------------------------------- */
/* tables                                                                      */
/* -------------------------------------------------------------------------- */

function table(headers: string[], rows: string[][]): TermLine[] {
  const widths = headers.map((h, i) => rows.reduce((acc, row) => Math.max(acc, (row[i] ?? '').length), h.length))
  const fmt = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i] + 3))).join('')
  return [out(fmt(headers), 'heading'), ...rows.map((r) => out(fmt(r)))]
}

function emptyish(text: string): TermLine[] {
  return [out(text, 'muted')]
}

/* -------------------------------------------------------------------------- */
/* resources                                                                   */
/* -------------------------------------------------------------------------- */

const RES_ALIASES: Record<string, string> = {
  pod: 'pod',
  pods: 'pod',
  po: 'pod',
  deployment: 'deployment',
  deployments: 'deployment',
  deploy: 'deployment',
  node: 'node',
  nodes: 'node',
  no: 'node',
  event: 'event',
  events: 'event',
  ev: 'event',
  ns: 'namespace',
  namespace: 'namespace',
  namespaces: 'namespace',
  service: 'service',
  services: 'service',
  svc: 'service',
  quota: 'quota',
  quotas: 'quota',
  resourcequota: 'quota',
  resourcequotas: 'quota',
  netpol: 'netpol',
  netpols: 'netpol',
  networkpolicy: 'netpol',
  networkpolicies: 'netpol',
  endpoints: 'endpoints',
  ep: 'endpoints',
  ingress: 'ingress',
  ingresses: 'ingress',
  ing: 'ingress',
  gateway: 'gateway',
  gateways: 'gateway',
  gatewayclass: 'gatewayclass',
  gatewayclasses: 'gatewayclass',
  httproute: 'httproute',
  httproutes: 'httproute',
  certificate: 'certificate',
  certificates: 'certificate',
  cert: 'certificate',
  certs: 'certificate',
  issuer: 'issuer',
  issuers: 'issuer',
  clusterissuer: 'issuer',
  clusterissuers: 'issuer',
  secret: 'secret',
  secrets: 'secret',
}

function resKind(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  return RES_ALIASES[raw.toLowerCase()]
}

const BOOL_FLAGS = new Set([
  'A',
  'all',
  'all-namespaces',
  'force',
  'now',
  'watch',
  'w',
  'show-labels',
  'ignore-not-found',
  'recursive',
  'R',
  'overwrite',
])

function parseArgs(args: string[]): { flags: Record<string, string | true>; positional: string[] } {
  const flags: Record<string, string | true> = {}
  const positional: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') {
      positional.push(...args.slice(i + 1))
      break
    }
    if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      const body = a.replace(/^--?/, '')
      if (body.includes('=')) {
        const idx = body.indexOf('=')
        flags[body.slice(0, idx)] = body.slice(idx + 1)
      } else if (BOOL_FLAGS.has(body)) {
        flags[body] = true
      } else {
        const next = args[i + 1]
        if (next !== undefined && !next.startsWith('-')) {
          flags[body] = next
          i++
        } else {
          flags[body] = true
        }
      }
    } else {
      positional.push(a)
    }
  }
  return { flags, positional }
}

function nsOf(flags: Record<string, string | true>): string | undefined {
  const raw = flags.n ?? flags.namespace
  return typeof raw === 'string' ? raw : undefined
}

function allNamespaces(flags: Record<string, string | true>): boolean {
  return flags.A === true || flags['all-namespaces'] === true || flags['all-namespaces'] === 'true' || flags.all === true
}

function showLabels(flags: Record<string, string | true>): boolean {
  return flags['show-labels'] === true || flags['show-labels'] === 'true'
}

function isWide(flags: Record<string, string | true>): boolean {
  return flags['o'] === 'wide' || flags['output'] === 'wide' || flags.wide === true
}

function targetOf(positional: string[]): { kind: string | undefined; names: string[] } {
  const first = positional[0]
  if (!first) return { kind: undefined, names: [] }
  if (first.includes('/')) {
    const [kind, ...rest] = first.split('/')
    return { kind, names: [rest.join('/'), ...positional.slice(1)].filter(Boolean) }
  }
  return { kind: first, names: positional.slice(1) }
}

function shortRes(resource: string | null): string {
  if (!resource) return ''
  if (resource === 'nvidia.com/gpu') return 'gpu'
  return resource.replace('nvidia.com/', '')
}

/* -------------------------------------------------------------------------- */
/* get                                                                        */
/* -------------------------------------------------------------------------- */

function readyOf(p: KPod): string {
  return p.phase === 'Running' ? '1/1' : '0/1'
}

function getPods(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const wide = isWide(flags)
  const withLabels = showLabels(flags)
  const pods = cluster.pods.filter((p) => all || p.namespace === (ns ?? 'default'))
  if (!pods.length) {
    const lines: TermLine[] = emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
    if (!all && cluster.pods.length) {
      lines.push(out(`hint: ${cluster.pods.length} pod(s) exist in other namespaces. Try: kubectl get pods -A`, 'warn'))
    }
    return lines
  }
  const headers = [
    ...(all ? ['NAMESPACE'] : []),
    'NAME',
    'READY',
    'STATUS',
    'RESTARTS',
    'AGE',
    ...(wide ? ['GPU', 'NODE'] : []),
    ...(withLabels ? ['LABELS'] : []),
  ]
  const rows = pods
    .slice()
    .sort((a, b) => (a.namespace === b.namespace ? a.createdAt - b.createdAt : a.namespace.localeCompare(b.namespace)))
    .map((p) => [
      ...(all ? [p.namespace] : []),
      p.name,
      readyOf(p),
      p.phase,
      String(p.restarts),
      ageOf(p.createdAt),
      ...(wide
        ? [p.req.gpu ? `${p.req.gpu}×${shortRes(p.req.gpuResource)}` : '-', p.node ?? '<none>']
        : []),
      ...(withLabels ? [Object.entries(p.labels).map(([key, value]) => `${key}=${value}`).join(',') || '<none>'] : []),
    ])
  const lines = table(headers, rows)
  const stuck = pods.filter((p) => p.phase === 'Pending' && p.message)
  if (stuck.length) {
    lines.push(blank())
    for (const p of stuck) lines.push(out(`note: ${p.name} cannot be scheduled: ${p.message}`, 'warn'))
    lines.push(out('run `kubectl describe pod <name>` for the full story', 'muted'))
  }
  return lines
}

function getDeployments(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const deploy = cluster.deployments.filter((d) => all || d.namespace === (ns ?? 'default'))
  if (!deploy.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  const headers = [...(all ? ['NAMESPACE'] : []), 'NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE', 'GPU/REPLICA']
  const rows = deploy.map((d) => {
    const pods = podsOfDeployment(d)
    const ready = pods.filter((p) => p.phase === 'Running').length
    return [
      ...(all ? [d.namespace] : []),
      d.name,
      `${ready}/${d.replicas}`,
      String(pods.length),
      String(ready),
      ageOf(d.createdAt),
      d.req.gpu ? `${d.req.gpu}×${shortRes(d.req.gpuResource)}` : '-',
    ]
  })
  const lines = table(headers, rows)
  const failing = deploy.filter((d) => d.lastError)
  for (const d of failing) lines.push(out(`warning: ${d.name}: ${d.lastError}`, 'warn'))
  return lines
}

function getNodes(flags: Record<string, string | true>, names: string[] = [], chapter?: string): TermLine[] {
  const wide = isWide(flags)
  const withLabels = showLabels(flags)
  const missing = names.find((name) => !cluster.nodes.some((node) => node.name === name))
  if (missing) return [out(`Error from server (NotFound): nodes "${missing}" not found`, 'err')]
  const nodes = names.length ? cluster.nodes.filter((node) => names.includes(node.name)) : cluster.nodes
  if (!names.length && nodes.length) recordObservation(chapter, { kind: 'node-list', labels: withLabels })
  const headers = [
    'NAME',
    'STATUS',
    'ROLES',
    'AGE',
    'VERSION',
    ...(wide ? ['GPU (units)', 'CPU', 'MEMORY'] : []),
    ...(withLabels ? ['LABELS'] : []),
  ]
  const rows = nodes.map((n) => {
    const u = nodeUsage(n)
    const tainted = n.taints.length ? ' (tainted)' : ''
    return [
      n.name,
      `${n.ready ? 'Ready' : 'NotReady'}${tainted}`,
      n.roles.join(','),
      ageOf(cluster.startedAt),
      'v1.31.2',
      ...(wide ? [`${u.gpuUsed}/${u.gpuCapacity} (${usedCards(n)}/${n.gpu} cards)`, `${cpuText(u.cpu)}/${n.cpu}`, `${memText(u.memGi)}/${n.memGi}`] : []),
      ...(withLabels
        ? [Object.entries(n.labels).filter(([k]) => !k.startsWith('node-role')).map(([k, v]) => (v ? `${k}=${v}` : k)).join(',')]
        : []),
    ]
  })
  const lines = table(headers, rows)
  lines.push(blank())
  lines.push(
    out(
      `GPU pool: ${totalGpu()} cards, ${totalGpuCapacity()} shareable units, ${totalGpuUsed()} in use, ${totalGpuCapacity() - totalGpuUsed()} free`,
      'muted',
    ),
  )
  const cards = cluster.nodes
    .filter((n) => n.gpu > 0)
    .map((n) => `${n.name} ${n.gpuMode} ${nodeUsage(n).gpuUsed}/${nodeUsage(n).gpuCapacity}`)
    .join('   ')
  if (cards) lines.push(out(`  ${cards}`, 'muted'))
  if (!wide) lines.push(out('hint: `kubectl get nodes -o wide` shows capacity usage, `--show-labels` shows labels', 'muted'))
  return lines
}

function getServices(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const svcs = cluster.services.filter((s) => all || s.namespace === (ns ?? 'default'))
  if (!svcs.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  const headers = [...(all ? ['NAMESPACE'] : []), 'NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'ENDPOINTS', 'AGE']
  const rows = svcs.map((s) => [
    ...(all ? [s.namespace] : []),
    s.name,
    s.type,
    s.clusterIP,
    s.externalIP ?? '<none>',
    `${s.port}:${s.targetPort}/TCP`,
    String(endpointsOf(s).length),
    ageOf(s.createdAt),
  ])
  return table(headers, rows)
}

function getQuotas(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const quotas = cluster.quotas.filter((q) => all || q.namespace === (ns ?? 'default'))
  if (!quotas.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    [...(all ? ['NAMESPACE'] : []), 'NAME', 'AGE'],
    quotas.map((q) => [...(all ? [q.namespace] : []), q.name, ageOf(cluster.startedAt)]),
  )
}

function getNetpols(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const policies = cluster.netpols.filter((p) => all || p.namespace === (ns ?? 'default'))
  if (!policies.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    [...(all ? ['NAMESPACE'] : []), 'NAME', 'POD-SELECTOR', 'ALLOW-FROM', 'AGE'],
    policies.map((p) => [
      ...(all ? [p.namespace] : []),
      p.name,
      Object.entries(p.podSelector).map(([k, v]) => `${k}=${v}`).join(','),
      p.allowFrom.length ? p.allowFrom.join(',') : 'none (deny all ingress)',
      ageOf(p.createdAt),
    ]),
  )
}

function getEndpoints(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const svcs = cluster.services.filter((s) => s.namespace === (ns ?? 'default'))
  if (!svcs.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    ['NAME', 'ENDPOINTS', 'PODS'],
    svcs.map((s) => {
      const eps = endpointsOf(s)
      return [
        s.name,
        eps.length ? eps.map((p) => `${podIP(p)}:${s.targetPort}`).join(',') : '<none>',
        eps.map((p) => p.name).join(',') || '-',
      ]
    }),
  )
}

function eventRow(e: KEvent): string[] {
  return [ageOf(e.at), e.type, e.reason, e.object, e.message]
}

function getEvents(): TermLine[] {
  if (!cluster.events.length) return emptyish('No resources found.')
  return table(['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'], cluster.events.slice(0, 25).map(eventRow))
}

function getNamespaces(): TermLine[] {
  return table(
    ['NAME', 'STATUS', 'AGE'],
    cluster.namespaces.map((n) => [n, 'Active', ageOf(cluster.startedAt)]),
  )
}

/* -------------------------------------------------------------------------- */
/* describe                                                                    */
/* -------------------------------------------------------------------------- */

function kv(label: string, value: string): TermLine {
  return out(`${label.padEnd(19)}${value}`)
}

function describePod(name: string, ns: string | undefined, chapter?: string): TermLine[] {
  const pod = findPod(name, ns)
  if (!pod) return [out(`Error from server (NotFound): pods "${name}" not found`, 'err')]
  recordObservation(chapter, { kind: 'pod-description', name, namespace: pod.namespace, phase: pod.phase, message: pod.message })
  setSelection({ kind: 'pod', name: pod.name, namespace: pod.namespace })
  const lines: TermLine[] = []
  lines.push(out(`Name:               ${pod.name}`, 'heading'))
  lines.push(kv('Namespace:', pod.namespace))
  lines.push(kv('Priority:', '0'))
  lines.push(kv('Node:', pod.node ? `${pod.node}/10.0.1.11` : '<none>'))
  lines.push(kv('Start Time:', new Date(pod.createdAt).toLocaleString()))
  lines.push(kv('Labels:', Object.entries(pod.labels).map(([k, v]) => `${k}=${v}`).join(',') || '<none>'))
  lines.push(kv('Status:', pod.phase))
  lines.push(kv('IP:', pod.node ? podIP(pod) : '<none>'))
  if (pod.nodeSelector) {
    lines.push(kv('Node-Selectors:', Object.entries(pod.nodeSelector).map(([k, v]) => `${k}=${v}`).join(',')))
  }
  if (pod.tolerations?.length) {
    lines.push(
      kv(
        'Tolerations:',
        pod.tolerations.map((t) => `${t.key}${t.value ? `=${t.value}` : ''}:${t.effect ?? 'all'}`).join(','),
      ),
    )
  }
  if (pod.req.gpu) {
    lines.push(
      kv(
        'GPU:',
        `${pod.req.gpu} × ${pod.req.gpuResource} — unit indices ${pod.gpuIndices.join(',') || 'pending'} on ${pod.node ?? 'none'}`,
      ),
    )
  }
  lines.push(out('Containers:', 'out'))
  lines.push(out(`  trainer:`, 'out'))
  lines.push(out(`    Image:          ${pod.image}`, 'out'))
  lines.push(out(`    Port:           ${pod.port ?? '<none>'}`, 'out'))
  lines.push(out(`    Requests:`, 'out'))
  lines.push(out(`      cpu:                ${cpuText(pod.req.cpu)}`, 'out'))
  lines.push(out(`      memory:             ${memText(pod.req.memGi)}`, 'out'))
  if (pod.req.gpu) lines.push(out(`      ${pod.req.gpuResource}:     ${pod.req.gpu}`, 'out'))
  if (pod.limits) {
    lines.push(out(`    Limits:`, 'out'))
    lines.push(out(`      cpu:                ${cpuText(pod.limits.cpu)}`, 'out'))
    lines.push(out(`      memory:             ${memText(pod.limits.memGi)}`, 'out'))
    if (pod.limits.gpu) lines.push(out(`      ${pod.req.gpuResource}:     ${pod.limits.gpu}`, 'out'))
  }
  lines.push(out(`    State:          ${containerState(pod)}`, 'out'))
  lines.push(out('Conditions:', 'out'))
  lines.push(out(`  ${'Type'.padEnd(18)}Status`, 'out'))
  const scheduled = pod.node !== null
  const ready = pod.phase === 'Running'
  lines.push(out(`  ${'Initialized'.padEnd(18)}${scheduled ? 'True' : 'False'}`, 'out'))
  lines.push(out(`  ${'Ready'.padEnd(18)}${ready ? 'True' : 'False'}`, 'out'))
  lines.push(out(`  ${'PodScheduled'.padEnd(18)}${scheduled ? 'True' : 'False'}`, 'out'))
  if (pod.message) {
    lines.push(blank())
    lines.push(out(`Message: ${pod.message}`, 'warn'))
  }
  lines.push(blank())
  lines.push(out('Events:', 'out'))
  const evs = cluster.events.filter((e) => e.object === `pod/${pod.name}`).slice(0, 8).reverse()
  if (!evs.length) {
    lines.push(out('  <none>', 'muted'))
  } else {
    lines.push(...table(['  TYPE', 'REASON', 'AGE', 'MESSAGE'], evs.map((e) => [`  ${e.type}`, e.reason, ageOf(e.at), e.message])))
  }
  return lines
}

function containerState(pod: KPod): string {
  switch (pod.phase) {
    case 'Running':
      return 'Running'
    case 'ContainerCreating':
      return 'ContainerCreating'
    case 'ImagePullBackOff':
      return `Waiting (reason: ImagePullBackOff) — ${pod.message}`
    case 'Pending':
      return pod.message ? `Waiting (reason: Unschedulable) — ${pod.message}` : 'Waiting (reason: ContainerCreating)'
    default:
      return pod.phase
  }
}

function describeNode(name: string, chapter?: string): TermLine[] {
  const node = cluster.nodes.find((n) => n.name === name)
  if (!node) return [out(`Error from server (NotFound): nodes "${name}" not found`, 'err')]
  cluster.stats.describedNode = true
  const gpuPodUids = [...new Set(node.gpuOwner.filter((uid): uid is string => uid !== null))]
  recordObservation(chapter, { kind: 'node-description', gpuPodUids, name, gpuResource: node.gpu ? gpuResourceOf(node) : undefined })
  setSelection({ kind: 'node', name: node.name })
  const u = nodeUsage(node)
  const lines: TermLine[] = []
  lines.push(out(`Name:               ${node.name}`, 'heading'))
  lines.push(kv('Roles:', node.roles.join(',')))
  lines.push(
    kv(
      'Labels:',
      Object.entries(node.labels)
        .map(([k, v]) => (v ? `${k}=${v}` : k))
        .join('\n' + ' '.repeat(20)),
    ),
  )
  lines.push(kv('Taints:', node.taints.length ? node.taints.map((t) => `${t.key}${t.value ? `=${t.value}` : ''}:${t.effect}`).join(',') : '<none>'))
  lines.push(out('Allocatable:', 'out'))
  lines.push(out(`  cpu:                ${node.cpu}`, 'out'))
  lines.push(out(`  memory:             ${node.memGi}Gi`, 'out'))
  if (node.gpu) {
    lines.push(out(`  ${gpuResourceOf(node)}: ${u.gpuCapacity}${node.gpuMode === 'mig' ? '  (7 profiles × 8 cards)' : node.gpuMode === 'shared' ? '  (4 shared replicas × 8 cards)' : ''}`, 'out'))
  }
  lines.push(out('Allocated resources:', 'out'))
  lines.push(out(`  Resource           Requests`, 'muted'))
  lines.push(out(`  --------           --------`, 'muted'))
  lines.push(out(`  cpu                ${cpuText(u.cpu)} (${pct(u.cpuFrac)})`, 'out'))
  lines.push(out(`  memory             ${memText(u.memGi)} (${pct(u.memFrac)})`, 'out'))
  if (node.gpu) lines.push(out(`  ${gpuResourceOf(node).padEnd(19)}${u.gpuUsed} (${pct(u.gpuFrac)})`, 'out'))
  if (node.gpu) {
    lines.push(blank())
    lines.push(out(`GPU cards (${node.gpuMode}, ${node.slicesPerCard} unit(s) per card):`, 'out'))
    for (let card = 0; card < node.gpu; card++) {
      const units: string[] = []
      for (let s = 0; s < node.slicesPerCard; s++) {
        const idx = card * node.slicesPerCard + s
        const owner = gpuOwnerName(node, idx)
        units.push(owner ? '▮' : '▯')
      }
      const owners = new Map<string, string>()
      for (let s = 0; s < node.slicesPerCard; s++) {
        const pod = gpuOwnerPod(node, card * node.slicesPerCard + s)
        if (pod) owners.set(pod.uid, `${pod.namespace}/${pod.name}`)
      }
      const detail = owners.size ? [...owners.values()].join(',') : 'Free'
      lines.push(out(`  card ${String(card).padEnd(3)} ${units.join('')}  ${detail}`, owners.size ? 'out' : 'muted'))
    }
  }
  lines.push(blank())
  lines.push(out('Pods on this node:', 'out'))
  if (!u.pods.length) {
    lines.push(out('  <none>', 'muted'))
  } else {
    lines.push(
      ...table(
        ['  NAMESPACE', 'NAME', 'STATUS', 'GPU UNITS'],
        u.pods.map((p) => [`  ${p.namespace}`, p.name, p.phase, p.gpuIndices.length ? p.gpuIndices.join(',') : '-']),
      ),
    )
  }
  return lines
}

function describeDeployment(name: string, ns: string | undefined): TermLine[] {
  const d = findDeployment(name, ns)
  if (!d) return [out(`Error from server (NotFound): deployments.apps "${name}" not found`, 'err')]
  setSelection({ kind: 'deployment', name: d.name, namespace: d.namespace })
  const pods = podsOfDeployment(d)
  const ready = pods.filter((p) => p.phase === 'Running').length
  const lines: TermLine[] = []
  lines.push(out(`Name:                   ${d.name}`, 'heading'))
  lines.push(kv('Namespace:', d.namespace))
  lines.push(kv('CreationTimestamp:', new Date(d.createdAt).toLocaleString()))
  lines.push(kv('Labels:', Object.entries(d.labels).map(([k, v]) => `${k}=${v}`).join(',')))
  lines.push(kv('Selector:', `app=${d.name}`))
  lines.push(kv('Replicas:', `${d.replicas} desired | ${pods.length} total | ${ready} available`))
  lines.push(kv('StrategyType:', `RollingUpdate (maxSurge ${d.strategy.maxSurge}, maxUnavailable ${d.strategy.maxUnavailable})`))
  lines.push(kv('Revision:', `${d.revision} (history keeps ${d.history.length})`))
  if (d.lastError) lines.push(out(`Conditions:  ReplicaFailure — ${d.lastError}`, 'warn'))
  lines.push(out('Pod Template:', 'out'))
  lines.push(out(`  Labels:  ${Object.entries(d.labels).map(([k, v]) => `${k}=${v}`).join(',')}`, 'out'))
  if (d.nodeSelector) {
    lines.push(out(`  Node-Selectors:  ${Object.entries(d.nodeSelector).map(([k, v]) => `${k}=${v}`).join(',')}`, 'out'))
  }
  lines.push(out(`  Containers:`, 'out'))
  lines.push(out(`   app:`, 'out'))
  lines.push(out(`    Image:      ${d.image}`, 'out'))
  lines.push(out(`    Port:       ${d.port ?? '<none>'}`, 'out'))
  lines.push(out(`    Requests:`, 'out'))
  lines.push(out(`      cpu:                ${cpuText(d.req.cpu)}`, 'out'))
  lines.push(out(`      memory:             ${memText(d.req.memGi)}`, 'out'))
  if (d.req.gpu) lines.push(out(`      ${d.req.gpuResource}:     ${d.req.gpu}`, 'out'))
  lines.push(blank())
  lines.push(out('Pods:', 'out'))
  if (!pods.length) {
    lines.push(out('  <none>', 'muted'))
  } else {
    lines.push(
      ...table(
        ['  NAME', 'STATUS', 'GPU', 'NODE'],
        pods.map((p) => [`  ${p.name}`, p.phase, p.gpuIndices.length ? p.gpuIndices.join(',') : '-', p.node ?? '<none>']),
      ),
    )
  }
  return lines
}

function describeService(name: string, ns: string | undefined, chapter?: string): TermLine[] {
  const svc = findService(name, ns ?? 'default')
  if (!svc) return [out(`Error from server (NotFound): services "${name}" not found`, 'err')]
  observeService(svc, chapter, { described: true })
  setSelection({ kind: 'service', name: svc.name, namespace: svc.namespace })
  const eps = endpointsOf(svc)
  const lines: TermLine[] = []
  lines.push(out(`Name:              ${svc.name}`, 'heading'))
  lines.push(kv('Namespace:', svc.namespace))
  lines.push(kv('Selector:', Object.entries(svc.selector).map(([k, v]) => `${k}=${v}`).join(',')))
  lines.push(kv('Type:', svc.type))
  lines.push(kv('IP:', svc.clusterIP))
  if (svc.type === 'LoadBalancer') {
    lines.push(kv('LoadBalancer Ingress:', svc.externalIP ?? '<pending>'))
  }
  lines.push(kv('Port:', `${svc.port}/TCP`))
  lines.push(kv('TargetPort:', `${svc.targetPort}/TCP`))
  lines.push(kv('Endpoints:', eps.length ? eps.map((p) => `${podIP(p)}:${svc.targetPort}`).join(',') : '<none>'))
  lines.push(blank())
  lines.push(out('Backing pods:', 'out'))
  if (!eps.length) {
    lines.push(out('  <none>', 'warn'))
    lines.push(out('  hint: no pod labels match this selector — check `kubectl get pods --show-labels`', 'muted'))
  } else {
    lines.push(...table(['  NAME', 'IP', 'STATUS'], eps.map((p) => [`  ${p.name}`, podIP(p), p.phase])))
  }
  return lines
}

function describeQuota(name: string | undefined, ns: string | undefined): TermLine[] {
  const namespace = ns ?? 'default'
  const quota = findQuota(namespace)
  if (!quota || (name && quota.name !== name)) {
    return [out(`Error from server (NotFound): resourcequotas "${name ?? 'resourcequota'}" not found`, 'err')]
  }
  const used = quotaUsage(namespace)
  const lines: TermLine[] = []
  lines.push(out(`Name:            ${quota.name}`, 'heading'))
  lines.push(kv('Namespace:', namespace))
  lines.push(blank())
  const rows: string[][] = []
  if (quota.hard.pods !== undefined) rows.push(['pods', String(used.pods), String(quota.hard.pods)])
  if (quota.hard.cpu !== undefined) rows.push(['cpu', cpuText(used.cpu), cpuText(quota.hard.cpu)])
  if (quota.hard.memGi !== undefined) rows.push(['memory', memText(used.memGi), memText(quota.hard.memGi)])
  if (quota.hard.gpu !== undefined) rows.push(['nvidia.com/gpu', String(used.gpu), String(quota.hard.gpu)])
  lines.push(...table(['Resource', 'Used', 'Hard'], rows))
  return lines
}

/* -------------------------------------------------------------------------- */
/* commands                                                                    */
/* -------------------------------------------------------------------------- */

function helpLines(): TermLine[] {
  return [
    { text: 'Kubernetes Lab · simulated cluster (nothing here touches a real cluster)', kind: 'heading' },
    { text: '' },
    { text: 'Read the cluster', kind: 'muted' },
    { text: '  kubectl get nodes [-o wide] [--show-labels]' },
    { text: '  kubectl get pods -A [-o wide]      kubectl get deploy -A' },
    { text: '  kubectl get svc|quota|netpol|endpoints [-n ns]' },
    { text: '  kubectl describe pod|node|deploy|svc|quota <name>' },
    { text: '  kubectl logs <pod>' },
    { text: '' },
    { text: 'Change the cluster', kind: 'muted' },
    { text: '  kubectl apply -f <file>            create what the YAML describes' },
    { text: '  kubectl delete pod|deploy|svc|netpol <name>' },
    { text: '  kubectl scale deploy <name> --replicas=5' },
    { text: '  kubectl label node <name> <key>=<value>' },
    { text: '  kubectl taint node <name> <key>=<value>:NoSchedule' },
    { text: '  kubectl exec deploy/<name> -n <ns> -- curl <service>[.<ns>]' },
    { text: '  kubectl exec deploy/<name> -- curl https://<host><path>   # 走 Ingress' },
    { text: '  kubectl get ingress|certificate|issuer|secret' },
    { text: '  kubectl describe ingress|certificate <name>' },
    { text: '  kubectl get gatewayclass|gateway|httproute' },
    { text: '  kubectl describe gateway|httproute <name>' },
    { text: '  kubectl simulate certificate-expiry <cert>   (simulator only)' },
    { text: '  kubectl rollout status|history|undo deploy/<name>' },
    { text: '  kubectl set image deploy/<name> app=<image>' },
    { text: '' },
    { text: 'Sample YAML files', kind: 'muted' },
    ...MANIFESTS.map((m) => ({ text: `  ${m.path}`, kind: 'out' as const })),
    { text: '  editor.yaml                        what you have in the editor tab', kind: 'out' as const },
    { text: '' },
    { text: '  ls   cat <file>   clear   help' },
  ]
}

function kubectlGet(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  if (!positional.length) {
    return [
      out('error: you must specify the type of resource to get', 'err'),
      out('examples: kubectl get pods -A   |   kubectl get nodes -o wide   |   kubectl get svc -A', 'muted'),
    ]
  }
  if (positional[0] === 'all') {
    return [
      ...getDeployments(flags),
      blank(),
      ...getPods(flags),
      blank(),
      ...getServices(flags),
      blank(),
      ...getNodes({}),
    ]
  }
  const target = targetOf(positional)
  const kind = resKind(target.kind) === 'node' ? 'node' : resKind(positional[0])
  if (!kind) {
    return [
      out(`error: the server doesn't have a resource type "${positional[0]}"`, 'err'),
      out('try: pods, deployments, nodes, services, events, namespaces, quota, netpol', 'muted'),
    ]
  }
  switch (kind) {
    case 'pod':
      return getPods(flags)
    case 'deployment':
      return getDeployments(flags)
    case 'node':
      return getNodes(flags, target.names, chapter)
    case 'service':
      return getServices(flags)
    case 'quota':
      if (allNamespaces(flags) && !target.names.length) recordObservation(chapter, { kind: 'policy-list', resource: 'quota' })
      return getQuotas(flags)
    case 'netpol':
      if (allNamespaces(flags) && !target.names.length) recordObservation(chapter, { kind: 'policy-list', resource: 'netpol' })
      return getNetpols(flags)
    case 'endpoints':
      return getEndpoints(flags)
    case 'ingress':
      return getIngresses(flags)
    case 'gatewayclass':
      return table(['NAME', 'CONTROLLER', 'ACCEPTED'],
        target.names.length && !target.names.includes(GATEWAY_CLASS) ? [] : [[GATEWAY_CLASS, 'k8slab.io/gateway-controller', 'True']])
    case 'gateway': {
      const gateways = cluster.gateways.filter((item) => (allNamespaces(flags) || item.namespace === (nsOf(flags) ?? 'default')) &&
        (!target.names.length || target.names.includes(item.name)))
      return table(['NAMESPACE', 'NAME', 'CLASS', 'PROGRAMMED'], gateways.map((item) =>
        [item.namespace, item.name, item.className, item.className === GATEWAY_CLASS ? 'True' : 'False']))
    }
    case 'httproute': {
      const routes = cluster.httpRoutes.filter((item) => (allNamespaces(flags) || item.namespace === (nsOf(flags) ?? 'default')) &&
        (!target.names.length || target.names.includes(item.name)))
      return table(['NAMESPACE', 'NAME', 'HOSTNAMES', 'PARENT'], routes.map((item) =>
        [item.namespace, item.name, item.hostnames.join(',') || '*', item.parent]))
    }
    case 'certificate':
      return getCertificates(flags)
    case 'issuer':
      return getIssuers(flags)
    case 'secret':
      return getSecrets(flags)
    case 'event':
      return getEvents()
    case 'namespace':
      return getNamespaces()
    default:
      return [out(`error: unsupported resource "${positional[0]}"`, 'err')]
  }
}

function kubectlDescribe(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const { kind, names } = targetOf(positional)
  if (!kind || !names.length) {
    return [
      out('error: you must specify the type and name of the resource to describe', 'err'),
      out('example: kubectl describe pod tenant-a-job -n tenant-a', 'muted'),
    ]
  }
  const ns = nsOf(flags)
  const name = names[0]
  switch (resKind(kind)) {
    case 'pod':
      return describePod(name, ns, chapter)
    case 'node':
      return describeNode(name, chapter)
    case 'deployment':
      return describeDeployment(name, ns)
    case 'service':
      return describeService(name, ns, chapter)
    case 'quota':
      return describeQuota(name, ns)
    case 'ingress':
      return describeIngress(name, ns)
    case 'gateway': {
      const gateway = findGateway(name, ns)
      if (!gateway) return [out(`Error from server (NotFound): gateways "${name}" not found`, 'err')]
      return [kv('Name:', name), kv('Namespace:', gateway.namespace), kv('Gateway Class:', gateway.className),
        kv('Listener:', `${gateway.listener} HTTP:${gateway.port}`), kv('Programmed:', gateway.className === GATEWAY_CLASS ? 'True' : 'False')]
    }
    case 'httproute': {
      const route = findHttpRoute(name, ns)
      if (!route) return [out(`Error from server (NotFound): httproutes "${name}" not found`, 'err')]
      const { accepted, refsResolved } = httpRouteStatus(route)
      recordObservation(chapter, { kind: 'gateway-inspection', route: name, namespace: route.namespace, accepted, refsResolved })
      return [kv('Name:', name), kv('Namespace:', route.namespace), kv('Parent:', route.parent),
        kv('Hostnames:', route.hostnames.join(', ') || '*'), kv('Match:', `${route.exact ? 'Exact' : 'PathPrefix'} ${route.path}`),
        kv('Backend:', `${route.backend}:${route.port}`), out('Status:', 'heading'),
        kv('Accepted:', accepted ? 'True' : 'False (no matching Gateway listener)'),
        kv('ResolvedRefs:', refsResolved ? 'True' : 'False (BackendNotFound)')]
    }
    case 'certificate':
      return describeCertificate(name, ns)
    default:
      return [out(`error: unsupported describe target "${kind}"`, 'err')]
  }
}

function kubectlApply(args: string[], chapter?: string): TermLine[] {
  const { flags } = parseArgs(args)
  const file = flags.f
  if (typeof file !== 'string') {
    return [out('error: must specify one of -f or -k', 'err'), out('example: kubectl apply -f tenant-a-pod.yaml', 'muted')]
  }
  if (file.replace(/^\.\//, '').toLowerCase() === 'editor.yaml') {
    const res = applyEditorYaml(chapter)
    return res.lines
  }
  const res = applyFile(file, chapter)
  if (!res.file) {
    return [...res.lines, out('hint: `ls` shows every sample file in this lab, `editor.yaml` is the editor tab', 'muted')]
  }
  return res.lines
}

function kubectlDelete(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const { kind, names } = targetOf(positional)
  if (!kind || !names.length) {
    return [
      out('error: you must specify the type and name of the resource to delete', 'err'),
      out('example: kubectl delete pod tenant-a-job -n tenant-a', 'muted'),
    ]
  }
  const ns = nsOf(flags)
  const lines: TermLine[] = []
  for (const name of names) {
    switch (resKind(kind)) {
      case 'pod': {
        const res = deletePod(name, ns)
        if (res.pod) {
          const { namespace, owner, phase } = res.pod
          recordObservation(chapter, { kind: 'pod-deletion', name, namespace, owner, phase })
        }
        lines.push(res.ok ? out(`pod "${name}" deleted`, 'ok') : out(`Error from server (NotFound): pods "${name}" not found`, 'err'))
        break
      }
      case 'deployment': {
        const deployment = findDeployment(name, ns)
        const res = deleteDeployment(name, ns)
        if (res.ok && deployment) {
          recordObservation(chapter, { kind: 'deployment-deletion', name, namespace: deployment.namespace })
        }
        lines.push(
          res.ok
            ? out(`deployment.apps "${name}" deleted`, 'ok')
            : out(`Error from server (NotFound): deployments.apps "${name}" not found`, 'err'),
        )
        break
      }
      case 'service': {
        const res = deleteService(name, ns)
        lines.push(res.ok ? out(`service "${name}" deleted`, 'ok') : out(`Error from server (NotFound): services "${name}" not found`, 'err'))
        break
      }
      case 'quota': {
        const res = deleteQuota(ns ?? 'default', name)
        lines.push(res.ok ? out(`resourcequota "${name}" deleted`, 'ok') : out(`Error from server (NotFound): resourcequotas "${name}" not found`, 'err'))
        break
      }
      case 'ingress': {
        const res = deleteIngress(name, ns)
        lines.push(
          res.ok
            ? out(`ingress.networking.k8s.io "${name}" deleted`, 'ok')
            : out(`Error from server (NotFound): ingresses.networking.k8s.io "${name}" not found`, 'err'),
        )
        break
      }
      case 'certificate': {
        const res = deleteCertificate(name, ns)
        lines.push(
          res.ok
            ? out(`certificate.cert-manager.io "${name}" deleted`, 'ok')
            : out(`Error from server (NotFound): certificates.cert-manager.io "${name}" not found`, 'err'),
        )
        break
      }
      case 'issuer': {
        const res = deleteIssuer(name, 'ClusterIssuer')
        lines.push(
          res.ok
            ? out(`clusterissuer.cert-manager.io "${name}" deleted`, 'ok')
            : out(`Error from server (NotFound): clusterissuers.cert-manager.io "${name}" not found`, 'err'),
        )
        break
      }
      case 'netpol': {
        const res = deleteNetpol(ns ?? 'default', name)
        lines.push(
          res.ok
            ? out(`networkpolicy.networking.k8s.io "${name}" deleted`, 'ok')
            : out(`Error from server (NotFound): networkpolicies "${name}" not found`, 'err'),
        )
        break
      }
      default:
        lines.push(out(`error: deleting ${kind} is not supported in this lab`, 'err'))
    }
  }
  return lines
}

function kubectlScale(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const replicaRaw = flags.replicas ?? flags.r
  const replicas = Number(replicaRaw)
  if (!Number.isFinite(replicas)) {
    return [
      out('error: required flag(s) "replicas" not set', 'err'),
      out('example: kubectl scale deploy tenant-a-web --replicas=5', 'muted'),
    ]
  }
  const { kind, names } = targetOf(positional)
  if (resKind(kind) !== 'deployment' || !names.length) {
    return [out('error: only deployments can be scaled in this lab', 'err'), out('example: kubectl scale deploy tenant-a-web --replicas=5', 'muted')]
  }
  const namespace = nsOf(flags)
  const deployment = findDeployment(names[0], namespace)
  const res = scaleDeployment(names[0], namespace, replicas)
  if (!res.ok) return [out(`Error from server (NotFound): ${res.error}`, 'err')]
  if (deployment) recordObservation(chapter, { kind: 'resource-action', action: 'scale', resource: 'Deployment', name: deployment.name, namespace: deployment.namespace, value: Math.max(0, Math.floor(replicas)) })
  return [out(`deployment.apps/${names[0]} scaled`, 'ok')]
}

function readyText(phase: string): string {
  return phase === 'Ready' ? 'True' : 'False'
}

function getIngresses(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const list = cluster.ingresses.filter((i) => all || i.namespace === (ns ?? 'default'))
  if (!list.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    [...(all ? ['NAMESPACE'] : []), 'NAME', 'CLASS', 'HOSTS', 'ADDRESS', 'PORTS', 'AGE'],
    list.map((i) => [
      ...(all ? [i.namespace] : []),
      i.name,
      i.className,
      i.rules.map((r) => r.host || '*').join(','),
      i.address ?? '<pending>',
      i.tls ? '80, 443' : '80',
      ageOf(i.createdAt),
    ]),
  )
}

function getCertificates(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const list = cluster.certificates.filter((c) => all || c.namespace === (ns ?? 'default'))
  if (!list.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    [...(all ? ['NAMESPACE'] : []), 'NAME', 'READY', 'SECRET', 'ISSUER', 'EXPIRES', 'AGE'],
    list.map((c) => [
      ...(all ? [c.namespace] : []),
      c.name,
      readyText(c.phase),
      c.secretName,
      c.issuerName,
      c.phase === 'Ready' ? `${Math.max(0, Math.round((c.notAfter - Date.now()) / 86400000))}d` : '-',
      ageOf(c.createdAt),
    ]),
  )
}

function getIssuers(flags: Record<string, string | true>): TermLine[] {
  if (!cluster.issuers.length) {
    return emptyish('No resources found.')
  }
  return table(
    ['NAME', 'KIND', 'TYPE', 'SERVER', 'AGE'],
    cluster.issuers.map((i) => [i.name, i.kind, i.type, i.server || '<self>', ageOf(i.createdAt)]),
  )
}

function getSecrets(flags: Record<string, string | true>): TermLine[] {
  const ns = nsOf(flags)
  const all = allNamespaces(flags)
  const list = cluster.tlsSecrets.filter((s) => all || s.namespace === (ns ?? 'default'))
  if (!list.length) return emptyish(`No resources found in ${ns ?? 'default'} namespace.`)
  return table(
    [...(all ? ['NAMESPACE'] : []), 'NAME', 'TYPE', 'DATA', 'AGE'],
    list.map((s) => [...(all ? [s.namespace] : []), s.name, 'kubernetes.io/tls', '2', ageOf(s.createdAt)]),
  )
}

function describeIngress(name: string, ns: string | undefined): TermLine[] {
  const ingress = findIngress(name, ns) ?? findIngress(name)
  if (!ingress) return [out(`Error from server (NotFound): ingresses.networking.k8s.io "${name}" not found`, 'err')]
  setSelection({ kind: 'ingress', name: ingress.name, namespace: ingress.namespace })
  const lines: TermLine[] = []
  lines.push(out(`Name:             ${ingress.name}`, 'heading'))
  lines.push(kv('Namespace:', ingress.namespace))
  lines.push(kv('IngressClass:', ingress.className))
  lines.push(kv('Address:', ingress.address ?? '<pending>'))
  lines.push(kv('Age:', ageOf(ingress.createdAt)))
  lines.push(blank())
  lines.push(out('Rules:', 'out'))
  for (const rule of ingress.rules) {
    lines.push(out(`  Host  ${rule.host || '*'}   Path  /   Backends`, 'muted'))
    for (const path of rule.paths) {
      const svc = findService(path.serviceName, ingress.namespace)
      const endpoints = svc ? endpointsOf(svc).length : 0
      lines.push(
        out(
          `        ${path.path.padEnd(10)} (${path.pathType}) → ${path.serviceName}:${path.servicePort}/TCP ${svc ? `(${endpoints} endpoints)` : '(service not found)'}`,
        ),
      )
    }
  }
  if (ingress.tls) {
    lines.push(blank())
    lines.push(out('TLS:', 'out'))
    lines.push(out(`  Secret:  ${ingress.namespace}/${ingress.tls.secretName}`, 'out'))
    lines.push(out(`  Hosts:   ${ingress.tls.hosts.join(', ') || '<all>'}`, 'out'))
    const tls = checkTls(ingress, ingress.tls.hosts[0] ?? '')
    lines.push(out(`  Status:  ${tls.ok ? 'certificate is valid' : tls.reason}`, tls.ok ? 'ok' : 'warn'))
    if (tls.secret) {
      lines.push(out(`  Expires: ${new Date(tls.secret.notAfter).toISOString().slice(0, 10)}`, 'out'))
    }
  }
  lines.push(blank())
  lines.push(out('Events:', 'out'))
  const events = cluster.events.filter((e) => e.object === `ingress/${ingress.name}`).slice(0, 8).reverse()
  if (!events.length) lines.push(out('  <none>', 'muted'))
  else lines.push(...table(['  TYPE', 'REASON', 'AGE', 'MESSAGE'], events.map((e) => [`  ${e.type}`, e.reason, ageOf(e.at), e.message])))
  return lines
}

function describeCertificate(name: string, ns: string | undefined): TermLine[] {
  const cert = findCertificate(name, ns) ?? findCertificate(name)
  if (!cert) return [out(`Error from server (NotFound): certificates.cert-manager.io "${name}" not found`, 'err')]
  setSelection({ kind: 'certificate', name: cert.name, namespace: cert.namespace })
  const lines: TermLine[] = []
  lines.push(out(`Name:          ${cert.name}`, 'heading'))
  lines.push(kv('Namespace:', cert.namespace))
  lines.push(kv('Issuer:', `${cert.issuerKind} ${cert.issuerName}`))
  lines.push(kv('Secret:', `${cert.namespace}/${cert.secretName}`))
  lines.push(kv('DNS Names:', cert.dnsNames.join(', ')))
  lines.push(kv('Status:', cert.phase))
  lines.push(kv('Message:', cert.message))
  if (cert.phase === 'Ready') {
    lines.push(kv('Not Before:', new Date(cert.notBefore).toISOString().slice(0, 19).replace('T', ' ')))
    lines.push(kv('Not After:', new Date(cert.notAfter).toISOString().slice(0, 19).replace('T', ' ')))
    lines.push(kv('Renew At:', new Date(certificateRenewAt(cert)).toISOString().slice(0, 10)))
    lines.push(kv('Renewals:', String(cert.renewals)))
  }
  const secret = findTlsSecret(cert.secretName, cert.namespace)
  lines.push(blank())
  lines.push(out('Secret contents:', 'out'))
  lines.push(out(`  tls.crt  ${secret ? `${secret.hosts.join(', ')} (expires ${new Date(secret.notAfter).toISOString().slice(0, 10)})` : '<missing>'}`, secret ? 'out' : 'warn'))
  lines.push(out(`  tls.key  ${secret ? '<redacted>' : '<missing>'}`, 'muted'))
  lines.push(blank())
  lines.push(out('Events:', 'out'))
  const events = cluster.events.filter((e) => e.object === `certificate/${cert.name}`).slice(0, 8).reverse()
  if (!events.length) lines.push(out('  <none>', 'muted'))
  else lines.push(...table(['  TYPE', 'REASON', 'AGE', 'MESSAGE'], events.map((e) => [`  ${e.type}`, e.reason, ageOf(e.at), e.message])))
  return lines
}

function kubectlSimulate(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const [what, ...rest] = positional
  if (what !== 'certificate-expiry') {
    return [
      out('simulator-only command — it moves time forward so you can watch something happen', 'muted'),
      out('  kubectl simulate certificate-expiry <certificate> [-n <ns>]', 'muted'),
    ]
  }
  const name = rest.join(' ')
  if (!name) return [out('error: expected a certificate name', 'err')]
  const namespace = nsOf(flags)
  const cert = findCertificate(name, namespace)
  const res = simulateCertificateExpiry(name, namespace)
  if (!res.ok) return [out(`Error from server (NotFound): ${res.error}`, 'err')]
  if (cert) recordObservation(chapter, { kind: 'certificate-expiry', uid: cert.uid, renewals: cert.renewals })
  return [
    out(`certificate/${name} now expires in 5 days`, 'ok'),
    out('cert-manager renews at 30 days before expiry, so watch `kubectl get certificate -n <ns>`', 'muted'),
  ]
}

function kubectlRollout(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const sub = positional[0]
  const { kind, names } = targetOf(positional.slice(1))
  if (!sub || resKind(kind) !== 'deployment' || !names.length) {
    return [
      out('error: expected `kubectl rollout status|history|undo deploy/<name>`', 'err'),
      out('examples: kubectl rollout status deploy/tenant-a-web -n tenant-a', 'muted'),
    ]
  }
  const d = findDeployment(names[0], nsOf(flags))
  if (!d) return [out(`Error from server (NotFound): deployments.apps "${names[0]}" not found`, 'err')]
  setSelection({ kind: 'deployment', name: d.name, namespace: d.namespace })

  if (sub === 'status') {
    const state = rolloutState(d)
    if (state.complete) return [out(`deployment "${d.name}" successfully rolled out`, 'ok')]
    const lines: TermLine[] = [
      out(
        `Waiting for deployment "${d.name}" rollout to finish: ${state.updatedRunning} out of ${d.replicas} new replicas are available...`,
        'warn',
      ),
      out(
        `${state.total} pods total (${state.oldPods} on an older revision), ${state.available} available, maxSurge ${d.strategy.maxSurge}, maxUnavailable ${d.strategy.maxUnavailable}`,
        'muted',
      ),
    ]
    if (state.stalled) {
      lines.push(
        out(
          'warning: the new pods are not starting (ImagePullBackOff or unschedulable) — the rollout cannot continue, and the old pods keep serving traffic.',
          'warn',
        ),
      )
    }
    return lines
  }

  if (sub === 'history') {
    const lines: TermLine[] = [out(`deployment.apps/${d.name}`, 'heading')]
    lines.push(
      ...table(
        ['REVISION', 'IMAGE', 'CHANGE-CAUSE'],
        d.history.map((h) => [
          h.revision === d.revision ? `${h.revision} (current)` : String(h.revision),
          h.image,
          h.cause || '<none>',
        ]),
      ),
    )
    return lines
  }

  if (sub === 'undo') {
    const raw = flags['to-revision']
    const res = rolloutUndo(d.name, d.namespace, typeof raw === 'string' ? Number(raw) : undefined)
    if (!res.ok) return [out(`error: ${res.error}`, 'err')]
    recordObservation(chapter, {
      kind: 'rollout-undo', name: d.name, namespace: d.namespace, createdAt: d.createdAt, revision: d.revision,
    })
    return [
      out(`deployment.apps/${d.name} rolled back`, 'ok'),
      out(`restored revision ${res.revision} (${d.image}) — the old ReplicaSet is active again`, 'muted'),
      out('a fresh rolling update has started — the old pods stay up until the new ones are ready', 'muted'),
    ]
  }

  return [out(`error: unknown rollout subcommand "${sub}"`, 'err'), out('supported: status, history, undo', 'muted')]
}

function kubectlSetImage(args: string[], chapter?: string): TermLine[] {
  const { flags, positional } = parseArgs(args)
  const { kind, names } = targetOf(positional)
  if (resKind(kind) !== 'deployment' || names.length < 2) {
    return [
      out('error: expected `kubectl set image deploy/<name> <container>=<image>`', 'err'),
      out('example: kubectl set image deploy/tenant-a-web app=registry.local/pytorch-serve:2.0 -n tenant-a', 'muted'),
    ]
  }
  const pair = names[1]
  const image = pair.slice(pair.indexOf('=') + 1)
  if (!image || !pair.includes('=')) {
    return [out('error: the container=image pair is malformed', 'err')]
  }
  const namespace = nsOf(flags)
  const deployment = findDeployment(names[0], namespace)
  const res = setDeploymentImage(names[0], namespace, image, `kubectl set image (${image})`)
  if (!res.ok) return [out(`Error from server (NotFound): ${res.error}`, 'err')]
  if (deployment) recordObservation(chapter, { kind: 'resource-action', action: 'image', resource: 'Deployment', name: deployment.name, namespace: deployment.namespace, value: image })
  return [
    out(`deployment.apps/${names[0]} image updated`, 'ok'),
    out(
      res.changed
        ? `rolling out revision ${res.revision} (${image})`
        : `already running ${image} — nothing to roll out`,
      'muted',
    ),
  ]
}

function kubectlLogs(args: string[]): TermLine[] {
  const { flags, positional } = parseArgs(args)
  if (!positional.length) return [out('error: expected a pod name', 'err'), out('example: kubectl logs tenant-a-job -n tenant-a', 'muted')]
  const { kind, names } = targetOf(positional)
  const podName = resKind(kind) === 'pod' ? names[0] ?? kind : kind
  const pod = findPod(podName!, nsOf(flags))
  if (!pod) return [out(`Error from server (NotFound): pods "${podName}" not found`, 'err')]
  if (!pod.logs.length) {
    return [out(`logs not available: container is ${pod.phase}${pod.message ? ` (${pod.message})` : ''}`, 'warn')]
  }
  return pod.logs.map((l) => out(l, 'muted'))
}

function kubectlExec(args: string[], chapter?: string): TermLine[] {
  const dashIndex = args.indexOf('--')
  const head = dashIndex >= 0 ? args.slice(0, dashIndex) : args
  const tail = dashIndex >= 0 ? args.slice(dashIndex + 1) : []
  const { flags, positional } = parseArgs(head)
  if (!positional.length) {
    return [
      out('error: you must specify a pod to exec into', 'err'),
      out('example: kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a', 'muted'),
    ]
  }
  const { kind, names } = targetOf(positional)
  const ns = nsOf(flags)
  let pod: KPod | undefined
  if (resKind(kind) === 'deployment') {
    const d = findDeployment(names[0], ns)
    pod = d ? runningOfDeployment(d)[0] : undefined
  } else {
    pod = findPod(names[0] ?? kind, ns)
  }
  if (!pod) {
    return [out('error: no running pod found for that target', 'err')]
  }
  if (pod.phase !== 'Running') {
    return [out(`error: cannot exec into ${pod.name}: container is ${pod.phase}`, 'err')]
  }
  const command = tail.join(' ').trim()
  if (!command) {
    return [out('error: you must specify a command to run', 'err'), out('this lab supports: kubectl exec <pod> -- curl <service>', 'muted')]
  }
  if (!/^curl\s+/.test(command)) {
    return [
      out('this lab only simulates one command inside a container:', 'warn'),
      out('  kubectl exec <pod> -- curl <service>[.<namespace>][:port]', 'muted'),
    ]
  }
  const target = command.replace(/^curl\s+/, '').trim().split(/\s+/)[0]
  if (target.startsWith('http://') && URL.canParse(target)) {
    const gateway = curlGateway(pod, new URL(target), chapter)
    if (gateway) return [
      out(`HTTP/1.1 ${gateway.status}${gateway.status === 200 ? ' OK' : ''}`, gateway.status === 200 ? 'out' : 'warn'),
      ...(gateway.pod ? [out(`x-served-by: ${gateway.pod}`)] : []),
      out(gateway.reason, gateway.status === 200 ? 'ok' : 'warn'),
    ]
  }
  const routed = curlTarget(pod, target, chapter)
  const lines: TermLine[] = [out(`Defaulted container "trainer" out of: trainer`, 'muted')]

  if (routed.kind === 'ingress') {
    const res = routed.result
    if (res.ingress) {
      recordObservation(chapter, {
        kind: 'ingress-request', ...parseUrl(target), status: res.status, hostMismatch: res.hostMismatch === true,
      })
    }
    for (const line of res.lines) {
      lines.push(out(line, line.startsWith('curl:') ? 'err' : !res.ok && res.status >= 400 ? 'warn' : undefined))
    }
    if (res.ingress) {
      lines.push(
        out(
          `→ ${res.ingress.address ?? '<pending>'} → ${res.ingress.name} → ${res.reason}`,
          'muted',
        ),
      )
    } else {
      lines.push(out(`→ ${res.reason}`, 'muted'))
    }
    lines.push(
      res.ok
        ? out(`✓ HTTP ${res.status} served by ${res.targetPod?.name ?? res.service?.name}`, 'ok')
        : out(`✗ HTTP ${res.status || '—'} — ${res.reason}`, 'warn'),
    )
    if (res.status === 404) {
      lines.push(out('hint: 404 here comes from the ingress controller, not from your app', 'muted'))
    }
    if (res.status === 503) {
      lines.push(out('hint: 503 means the rule matched but the Service behind it has no endpoints', 'muted'))
    }
    return lines
  }

  const res = routed.result
  if (res.service && res.policyOutcome) {
    recordObservation(chapter, {
      kind: 'service-policy', name: res.service.name, namespace: res.service.namespace,
      from: pod.namespace, outcome: res.policyOutcome,
    })
  }
  if (res.ok && res.targetPod && res.service) {
    lines.push(out('HTTP/1.1 200 OK'))
    lines.push(out('content-type: application/json'))
    lines.push(out(`x-served-by: ${res.targetPod.name}`))
    lines.push(out(`{"service":"${res.service.name}","namespace":"${res.service.namespace}","pod":"${res.targetPod.name}"}`))
    lines.push(
      out(
        `→ ${res.service.clusterIP}:${res.service.port} → ${podIP(res.targetPod)}:${res.service.targetPort} in ${res.endpoints} ms · ${res.endpoints} endpoint(s)`,
        'muted',
      ),
    )
    lines.push(out(`✓ ${res.reason}`, 'ok'))
    return lines
  }
  if (!res.service) {
    lines.push(out(res.errorLine ?? 'curl: (6) Could not resolve host', 'err'))
    return lines
  }
  lines.push(out(res.errorLine ?? "curl: (7) Failed to connect", 'err'))
  lines.push(out(`from ${pod.namespace}/${pod.name} → ${res.service.namespace}/${res.service.name}`, 'muted'))
  lines.push(out(`✗ ${res.reason}`, 'warn'))
  if (!res.endpoints) {
    lines.push(out('hint: `kubectl get endpoints` shows what a Service currently points at', 'muted'))
  }
  return lines
}

function kubectlTaint(args: string[], chapter?: string): TermLine[] {
  const { positional } = parseArgs(args)
  const [, nodeName, spec] = positional
  if (!nodeName || !spec) {
    return [
      out('error: expected `kubectl taint node <name> <key>[=<value>]:<effect>`', 'err'),
      out('example: kubectl taint node gpu-node-02 dedicated=tenant-b:NoSchedule', 'muted'),
    ]
  }
  const res = taintNode(nodeName, spec)
  if (!res.ok) return [out(`Error from server (NotFound): ${res.error}`, 'err')]
  if (res.message?.includes('not found')) return [out(res.message, 'warn')]
  recordObservation(chapter, { kind: 'resource-action', action: 'taint', resource: 'Node', name: nodeName, namespace: 'default', value: spec })
  return [out(`node/${nodeName} ${spec.endsWith('-') ? 'untainted' : 'tainted'}`, 'ok')]
}

function kubectlLabel(args: string[], chapter?: string): TermLine[] {
  const { positional } = parseArgs(args)
  const [, nodeName, spec] = positional
  if (!nodeName || !spec) {
    return [
      out('error: expected `kubectl label node <name> <key>=<value>`', 'err'),
      out('example: kubectl label node gpu-node-02 nvidia.com/mig.config=all-1g.5gb', 'muted'),
    ]
  }
  const res = labelNode(nodeName, spec)
  if (!res.ok) return [out(`Error from server: ${res.error}`, 'err')]
  recordObservation(chapter, { kind: 'resource-action', action: 'label', resource: 'Node', name: nodeName, namespace: 'default', value: spec })
  return [out(`node/${nodeName} labeled`, 'ok')]
}

function kubectlVersion(): TermLine[] {
  return [out('Client Version: v1.31.2 (simulated)', 'out'), out('Server Version: v1.31.2 (simulated control plane)', 'out')]
}

function kubectlDispatch(args: string[], chapter?: string): TermLine[] {
  const cmd = args[0] as string | undefined
  const rest = args.slice(1)
  switch (cmd) {
    case 'get':
      return kubectlGet(rest, chapter)
    case 'describe':
      return kubectlDescribe(rest, chapter)
    case 'apply':
      return kubectlApply(rest, chapter)
    case 'create':
      return [
        out('tip: this lab uses declarative commands. Try `kubectl apply -f <file>` instead.', 'warn'),
        out('apply reads the YAML you already have and makes the cluster match it.', 'muted'),
      ]
    case 'delete':
      return kubectlDelete(rest, chapter)
    case 'scale':
      return kubectlScale(rest, chapter)
    case 'logs':
      return kubectlLogs(rest)
    case 'rollout':
      return kubectlRollout(rest, chapter)
    case 'simulate':
      return kubectlSimulate(rest, chapter)
    case 'set':
      return (rest[0] as string | undefined) === 'image'
        ? kubectlSetImage(rest.slice(1), chapter)
        : [out('this lab only supports `kubectl set image`', 'warn')]
    case 'exec':
      return kubectlExec(rest, chapter)
    case 'taint':
      return kubectlTaint(rest, chapter)
    case 'label':
      return kubectlLabel(rest, chapter)
    case 'version':
      return kubectlVersion()
    case 'help':
    case undefined:
      return helpLines()
    default:
      return [out(`error: unknown command "${cmd}" for "kubectl"`, 'err'), out('run `help` to see what this lab supports', 'muted')]
  }
}

function listFiles(): TermLine[] {
  return [
    out('sample manifests in the lab filesystem:', 'muted'),
    ...MANIFESTS.map((m) => out(`  ${m.path.padEnd(28)}${m.note[locale.value]}`)),
    out(`  ${'editor.yaml'.padEnd(28)}${locale.value === 'zh' ? '编辑器标签页里的内容' : 'whatever is in the editor tab'}`),
    out('', 'muted'),
    out('open one with: cat tenant-a-pod.yaml', 'muted'),
  ]
}

function catFile(arg: string | undefined): TermLine[] {
  if (!arg) return [out('usage: cat <file>    (run `ls` to see the files)', 'warn')]
  if (arg.replace(/^\.\//, '').toLowerCase() === 'editor.yaml') {
    return editorYaml.value.split('\n').map((l) => out(l))
  }
  const file = findManifest(arg)
  if (!file) {
    return [out(`cat: ${arg}: No such file`, 'err'), out(`available: ${manifestPaths().join(', ')}, editor.yaml`, 'muted')]
  }
  return manifestYaml(file).split('\n').map((l) => out(l))
}

/* -------------------------------------------------------------------------- */
/* entry point                                                                 */
/* -------------------------------------------------------------------------- */

const KUBECTL_VERBS = new Set([
  'get',
  'describe',
  'apply',
  'delete',
  'scale',
  'logs',
  'rollout',
  'set',
  'simulate',
  'exec',
  'taint',
  'label',
  'create',
  'version',
  'help',
])

export function exec(rawInput: string, chapter?: string): ExecResult {
  const raw = rawInput.trim()
  if (!raw) return { lines: [] }
  const argv = raw.split(/\s+/)
  cluster.stats.commandsRun += 1

  const head = argv[0]

  if (head === 'clear') return { lines: [], clear: true }
  if (head === 'help' || head === '?') return { lines: helpLines() }
  if (head === 'ls' || head === 'ls-files') return { lines: listFiles() }
  if (head === 'cat') return { lines: catFile(argv[1]) }

  if (head === 'kubectl' || head === 'kc') {
    return { lines: kubectlDispatch(argv.slice(1), chapter) }
  }

  if (KUBECTL_VERBS.has(head)) {
    return {
      lines: [out(`note: no "kubectl" prefix — running as kubectl ${argv.join(' ')}`, 'muted'), ...kubectlDispatch(argv, chapter)],
    }
  }

  return {
    lines: [
      out(`bash: ${head}: command not found`, 'err'),
      out('this terminal only understands kubectl (plus help, ls, cat, clear)', 'muted'),
      out('try: kubectl get nodes -o wide', 'muted'),
    ],
  }
}

export function completionsFor(prefix: string): string[] {
  const pool: string[] = [
    'kubectl get nodes -o wide',
    'kubectl get nodes --show-labels',
    'kubectl get pods -A -o wide',
    'kubectl get deploy -A',
    'kubectl get svc -A',
    'kubectl get endpoints',
    'kubectl get quota',
    'kubectl get netpol',
    'kubectl get gatewayclass',
    'kubectl get gateway',
    'kubectl get httproute',
    'kubectl describe httproute web-route',
    'kubectl get ingress',
    'kubectl get certificate',
    'kubectl describe ingress ',
    'kubectl describe certificate ',
    'kubectl get events',
    'kubectl apply -f ',
    'kubectl delete pod ',
    'kubectl delete deploy ',
    'kubectl scale deploy ',
    'kubectl describe pod ',
    'kubectl describe node ',
    'kubectl describe svc ',
    'kubectl describe deploy ',
    'kubectl exec deploy/ -- curl ',
    'kubectl logs ',
    'kubectl rollout status deploy/',
    'kubectl rollout history deploy/',
    'kubectl rollout undo deploy/',
    'kubectl set image deploy/',
    'kubectl label node ',
    'kubectl taint node ',
    'help',
    'ls',
    'cat ',
    'clear',
  ]
  const trimmed = prefix.trimStart()
  if (!trimmed) return pool
  const matches = pool.filter((c) => c.startsWith(trimmed))
  if (trimmed.startsWith('kubectl apply -f') || trimmed.startsWith('cat')) {
    return [
      ...matches,
      ...manifestPaths().map((p) => (trimmed.startsWith('cat') ? `cat ${p}` : `kubectl apply -f ${p}`)),
      trimmed.startsWith('cat') ? 'cat editor.yaml' : 'kubectl apply -f editor.yaml',
    ]
  }
  return matches
}

export { canReach, netpolsIn }
export type { KDeployment, KNode, KQuota, KService }
