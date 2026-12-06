import { reactive } from 'vue'
import type {
  ApiTaint,
  ApiToleration,
  ExperimentObservation,
  GpuMode,
  KDeployment,
  KEvent,
  KGateway,
  KHttpRoute,
  KNetworkPolicy,
  KNode,
  KPod,
  KQuota,
  KService,
  CertPhase,
  DeploymentRevision,
  KCertificate,
  KIngress,
  KIngressClass,
  KIngressPath,
  KIngressRule,
  KIssuer,
  KStats,
  KTlsSecret,
  PodPhase,
  ResourceLimits,
  ResourceAction,
  ResourceReq,
  Selection,
  TermLine,
} from './types'
import { findManifest, MANIFESTS, type ManifestFile } from './manifests'
import { applyGateway, applyHttpRoute } from './gateway'

export const TICK_MS = 500

let uidSeq = 1
let eventSeq = 1
let suffixSeq = 0
let ipSeq = 10

function freshNodes(): KNode[] {
  const mk = (
    name: string,
    cpu: number,
    memGi: number,
    gpu: number,
    roles: string[],
    labels: Record<string, string>,
  ): KNode => ({
    name,
    cpu,
    memGi,
    gpu,
    gpuMode: 'whole',
    slicesPerCard: 1,
    roles,
    labels: { 'kubernetes.io/hostname': name, 'node-role.kubernetes.io/worker': '', ...labels },
    ready: true,
    taints: [],
    gpuOwner: Array.from({ length: gpu }, () => null),
  })
  return [
    mk('gpu-node-01', 32, 128, 8, ['worker', 'gpu'], {
      'nvidia.com/gpu.product': 'A100-SXM4-80GB',
      'topology.kubernetes.io/zone': 'zone-a',
      'node.kubernetes.io/instance-type': 'gpu-8x-a100',
    }),
    mk('gpu-node-02', 32, 128, 8, ['worker', 'gpu'], {
      'nvidia.com/gpu.product': 'A100-SXM4-80GB',
      'topology.kubernetes.io/zone': 'zone-b',
      'node.kubernetes.io/instance-type': 'gpu-8x-a100',
    }),
    mk('cpu-node-01', 16, 64, 0, ['worker', 'cpu'], {
      'nvidia.com/gpu.product': 'none',
      'topology.kubernetes.io/zone': 'zone-a',
      'node.kubernetes.io/instance-type': 'cpu-16x',
    }),
  ]
}

function freshStats(): KStats {
  return {
    commandsRun: 0,
    podDeletes: 0,
    deploymentDeletes: 0,
    barePodDeleted: false,
    ownedPodDeleted: false,
    sawUnschedulable: false,
    sawImagePullError: false,
    sawGpuSaturated: false,
    sawBarePodVanish: false,
    sawSelfHeal: false,
    describedNode: false,
    quotaRejected: false,
    execCount: 0,
    networkBlocked: false,
    networkAllowed: false,
    networkAllowedWithPolicy: false,
    sawMigMismatch: false,
    editorApplies: 0,
    serviceRequests: 0,
    rolledBack: false,
    rolloutStallObserved: false,
    ingressRequests: 0,
    ingressHttpsRequests: 0,
    ingressServed: false,
    httpsServed: false,
    sawIngress404: false,
    sawIngress503: false,
    sawIngressPending: false,
    sawTlsHandshakeError: false,
    sawCertHostMismatch: false,
    certIssued: false,
    certRenewed: false,
    sawIssuerMissing: false,
  }
}

export interface TrafficBurst {
  id: number
  serviceName: string
  namespace: string
  podName: string | null
  ok: boolean
  at: number
  note: string
}

interface ServiceObservations {
  described: boolean
  sawNoEndpoints?: boolean
  requestOk?: boolean
}

export const cluster = reactive({
  nodes: freshNodes(),
  pods: [] as KPod[],
  deployments: [] as KDeployment[],
  services: [] as KService[],
  quotas: [] as KQuota[],
  netpols: [] as KNetworkPolicy[],
  ingresses: [] as KIngress[],
  gateways: [] as KGateway[],
  httpRoutes: [] as KHttpRoute[],
  /** the ingress controller's Service owns ONE load balancer address, shared by every Ingress */
  ingressAddress: null as string | null,
  ingressClasses: [{ name: 'nginx', controller: 'k8s.io/ingress-nginx' }] as KIngressClass[],
  issuers: [] as KIssuer[],
  certificates: [] as KCertificate[],
  tlsSecrets: [] as KTlsSecret[],
  events: [] as KEvent[],
  namespaces: ['default', 'tenant-a', 'tenant-b'],
  selection: null as Selection,
  paused: false,
  tick: 0,
  startedAt: Date.now(),
  stats: freshStats(),
  observations: {} as Record<string, ExperimentObservation[]>,
  serviceObservations: new Map<string, Record<string, ServiceObservations>>(),
  traffic: null as TrafficBurst | null,
})

export function recordObservation(chapter: string | undefined, observation: ExperimentObservation) {
  if (!chapter) return
  cluster.observations[chapter] ??= []
  const entries = cluster.observations[chapter]
  const key = JSON.stringify(observation)
  if (entries.some((entry) => JSON.stringify(entry) === key)) return
  entries.push(observation)
  if (entries.length > 256) entries.shift()
}

export function observed(chapter: string, matches: (observation: ExperimentObservation) => boolean): boolean {
  return cluster.observations[chapter]?.some(matches) ?? false
}

export function actedOn(chapter: string, action: ResourceAction['action'], resource: string, name: string, namespace = 'default', value?: ResourceAction['value']) {
  return observed(chapter, (entry) => entry.kind === 'resource-action' && entry.action === action &&
    entry.resource === resource && entry.name === name && entry.namespace === namespace &&
    (value === undefined || entry.value === value))
}

export function clearExperimentEvidence() {
  cluster.observations = {}
  cluster.serviceObservations.clear()
}

export function observeService(service: KService, chapter: string | undefined, observation: Partial<ServiceObservations>) {
  if (!chapter) return
  if (!cluster.serviceObservations.has(service.uid)) cluster.serviceObservations.set(service.uid, {})
  const entries = cluster.serviceObservations.get(service.uid)!
  const previous = entries[chapter] ?? { described: false }
  entries[chapter] = { ...previous, ...observation }
}

/* -------------------------------------------------------------------------- */
/* GPU helpers                                                                 */
/* -------------------------------------------------------------------------- */

export const MIG_RESOURCE = 'nvidia.com/mig-1g.5gb'

export function gpuResourceOf(node: KNode): string {
  return node.gpuMode === 'mig' ? MIG_RESOURCE : 'nvidia.com/gpu'
}

export function gpuCapacity(node: KNode): number {
  return node.gpu * node.slicesPerCard
}

export function gpuUnitsUsed(node: KNode): number {
  return node.gpuOwner.filter(Boolean).length
}

export function gpuUnitsFree(node: KNode): number {
  return gpuCapacity(node) - gpuUnitsUsed(node)
}

/** A card counts as "in use" when at least one of its units is taken. */
export function cardInUse(node: KNode, card: number): boolean {
  const start = card * node.slicesPerCard
  for (let i = start; i < start + node.slicesPerCard; i++) {
    if (node.gpuOwner[i]) return true
  }
  return false
}

export function usedCards(node: KNode): number {
  let n = 0
  for (let c = 0; c < node.gpu; c++) if (cardInUse(node, c)) n += 1
  return n
}

/* -------------------------------------------------------------------------- */
/* queries                                                                     */
/* -------------------------------------------------------------------------- */

export interface NodeUsage {
  pods: KPod[]
  cpu: number
  memGi: number
  gpuUsed: number
  gpuCapacity: number
  gpuFree: number
  cardsUsed: number
  cpuFrac: number
  memFrac: number
  gpuFrac: number
}

export function nodeUsage(node: KNode): NodeUsage {
  const pods = cluster.pods.filter((p) => p.node === node.name)
  const cpu = pods.reduce((a, p) => a + p.req.cpu, 0)
  const memGi = pods.reduce((a, p) => a + p.req.memGi, 0)
  const gpuUsed = gpuUnitsUsed(node)
  const capacity = gpuCapacity(node)
  return {
    pods,
    cpu,
    memGi,
    gpuUsed,
    gpuCapacity: capacity,
    gpuFree: capacity - gpuUsed,
    cardsUsed: usedCards(node),
    cpuFrac: node.cpu ? cpu / node.cpu : 0,
    memFrac: node.memGi ? memGi / node.memGi : 0,
    gpuFrac: capacity ? gpuUsed / capacity : 0,
  }
}

export function podByUid(uid: string | null): KPod | null {
  if (!uid) return null
  return cluster.pods.find((p) => p.uid === uid) ?? null
}

export function gpuOwnerName(node: KNode, index: number): string | null {
  const pod = podByUid(node.gpuOwner[index])
  return pod ? pod.name : null
}

export function gpuOwnerPod(node: KNode, index: number): KPod | null {
  return podByUid(node.gpuOwner[index])
}

export function totalGpu(): number {
  return cluster.nodes.reduce((a, n) => a + n.gpu, 0)
}

export function totalCardsUsed(): number {
  return cluster.nodes.reduce((a, n) => a + usedCards(n), 0)
}

export function totalGpuCapacity(): number {
  return cluster.nodes.reduce((a, n) => a + gpuCapacity(n), 0)
}

export function totalGpuUsed(): number {
  return cluster.nodes.reduce((a, n) => a + gpuUnitsUsed(n), 0)
}

export function freeGpu(node: KNode): number {
  return gpuUnitsFree(node)
}

export function freeCpu(node: KNode): number {
  return node.cpu - nodeUsage(node).cpu
}

export function freeMem(node: KNode): number {
  return node.memGi - nodeUsage(node).memGi
}

export function podsOfDeployment(d: KDeployment): KPod[] {
  return cluster.pods.filter((p) => p.owner === d.name && p.namespace === d.namespace)
}

export function runningOfDeployment(d: KDeployment): KPod[] {
  return podsOfDeployment(d).filter((p) => p.phase === 'Running')
}

export function pendingPods(): KPod[] {
  return cluster.pods.filter((p) => p.phase === 'Pending')
}

export function findPod(name: string, namespace?: string): KPod | undefined {
  return cluster.pods.find((p) => p.name === name && (!namespace || p.namespace === namespace))
}

export function findDeployment(name: string, namespace?: string): KDeployment | undefined {
  return cluster.deployments.find((d) => d.name === name && (!namespace || d.namespace === namespace))
}

export function findService(name: string, namespace?: string): KService | undefined {
  return cluster.services.find((s) => s.name === name && (!namespace || s.namespace === namespace))
}

export function findQuota(namespace: string): KQuota | undefined {
  return cluster.quotas.find((q) => q.namespace === namespace)
}

export function netpolsIn(namespace: string): KNetworkPolicy[] {
  return cluster.netpols.filter((p) => p.namespace === namespace)
}

export function matchesLabelSet(labels: Record<string, string>, selector: Record<string, string>): boolean {
  const keys = Object.keys(selector)
  if (!keys.length) return false
  return keys.every((k) => labels[k] === selector[k])
}

export function endpointsOf(svc: KService): KPod[] {
  return cluster.pods.filter(
    (p) => p.namespace === svc.namespace && p.phase === 'Running' && matchesLabelSet(p.labels, svc.selector),
  )
}

export function servicesSelecting(pod: KPod): KService[] {
  return cluster.services.filter((s) => s.namespace === pod.namespace && matchesLabelSet(pod.labels, s.selector))
}

export function quotaUsage(namespace: string) {
  const pods = cluster.pods.filter((p) => p.namespace === namespace)
  return {
    pods: pods.length,
    cpu: pods.reduce((a, p) => a + p.req.cpu, 0),
    memGi: pods.reduce((a, p) => a + p.req.memGi, 0),
    gpu: pods.reduce((a, p) => a + p.req.gpu, 0),
  }
}

/* -------------------------------------------------------------------------- */
/* events                                                                      */
/* -------------------------------------------------------------------------- */

export function pushEvent(type: 'Normal' | 'Warning', reason: string, object: string, message: string) {
  const ev: KEvent = { id: eventSeq++, tick: cluster.tick, at: Date.now(), type, reason, object, message }
  cluster.events.unshift(ev)
  if (cluster.events.length > 120) cluster.events.length = 120
}

function ensureNamespace(ns: string) {
  if (ns && !cluster.namespaces.includes(ns)) cluster.namespaces.push(ns)
}

/* -------------------------------------------------------------------------- */
/* pods                                                                       */
/* -------------------------------------------------------------------------- */

function podSuffix(): string {
  suffixSeq += 1
  const base = (uidSeq * 7919 + suffixSeq * 104729) % 60466176
  return base.toString(36).padStart(5, '0')
}

export interface PodInput {
  name: string
  namespace: string
  image: string
  req: ResourceReq
  limits?: ResourceLimits | null
  owner?: string | null
  port?: number | null
  labels?: Record<string, string>
  pullFails?: boolean
  revision?: number
  nodeSelector?: Record<string, string>
  tolerations?: ApiToleration[]
}

function quotaViolation(namespace: string, req: ResourceReq): string | null {
  const quota = findQuota(namespace)
  if (!quota) return null
  const used = quotaUsage(namespace)
  const checks: { key: 'pods' | 'cpu' | 'memGi' | 'gpu'; requested: number; field: string; unit: string }[] = [
    { key: 'pods', requested: 1, field: 'pods', unit: '' },
    { key: 'cpu', requested: req.cpu, field: 'cpu', unit: '' },
    { key: 'memGi', requested: req.memGi, field: 'memory', unit: 'Gi' },
    { key: 'gpu', requested: req.gpu, field: req.gpuResource ?? 'nvidia.com/gpu', unit: '' },
  ]
  for (const check of checks) {
    const hard = quota.hard[check.key]
    if (hard === undefined || check.requested === 0) continue
    if (used[check.key] + check.requested > hard) {
      cluster.stats.quotaRejected = true
      return `${check.field}=${used[check.key] + check.requested}, used: ${check.field}=${used[check.key]}, limited: ${check.field}=${hard}`
    }
  }
  return null
}

export function createPod(input: PodInput): { ok: boolean; pod?: KPod; error?: string } {
  const namespace = input.namespace || 'default'
  ensureNamespace(namespace)
  if (findPod(input.name, namespace)) {
    return { ok: false, error: `pods "${input.name}" already exists` }
  }
  const violation = quotaViolation(namespace, input.req)
  if (violation) {
    return {
      ok: false,
      error: `pods "${input.name}" is forbidden: exceeded quota: ${findQuota(namespace)?.name ?? 'quota'}, requested: ${violation}`,
    }
  }
  const pod: KPod = {
    uid: `uid-${uidSeq++}`,
    name: input.name,
    namespace,
    image: input.image,
    req: { ...input.req },
    limits: input.limits ?? null,
    phase: 'Pending',
    node: null,
    gpuIndices: [],
    owner: input.owner ?? null,
    createdAt: Date.now(),
    phaseSince: cluster.tick,
    restarts: 0,
    message: '',
    labels: input.labels ?? {},
    port: input.port ?? null,
    logs: [],
    pullFails: input.pullFails ?? false,
    revision: input.revision ?? 0,
    nodeSelector: input.nodeSelector,
    tolerations: input.tolerations,
  }
  cluster.pods.push(pod)
  pushEvent('Normal', 'Created', `pod/${pod.name}`, `Pod ${pod.namespace}/${pod.name} created`)
  return { ok: true, pod }
}

function releaseGpus(pod: KPod) {
  if (!pod.node) return
  const node = cluster.nodes.find((n) => n.name === pod.node)
  if (!node) return
  node.gpuOwner.forEach((uid, i) => {
    if (uid === pod.uid) node.gpuOwner[i] = null
  })
}

function removePodInternal(pod: KPod) {
  const idx = cluster.pods.findIndex((p) => p.uid === pod.uid)
  if (idx < 0) return
  releaseGpus(pod)
  cluster.pods.splice(idx, 1)
  if (cluster.selection?.kind === 'pod' && cluster.selection.name === pod.name) cluster.selection = null
}

export function deletePod(name: string, namespace?: string): { ok: boolean; pod?: KPod; error?: string } {
  const pod = findPod(name, namespace)
  if (!pod) return { ok: false, error: `pods "${name}" not found` }
  const wasRunning = pod.phase === 'Running'
  removePodInternal(pod)
  pushEvent('Normal', 'Killing', `pod/${pod.name}`, `Stopping container trainer (namespace ${pod.namespace})`)
  cluster.stats.podDeletes += 1
  if (pod.owner) cluster.stats.ownedPodDeleted = true
  else if (wasRunning) {
    cluster.stats.barePodDeleted = true
    cluster.stats.sawBarePodVanish = true
  }
  return { ok: true, pod }
}

export function deleteDeployment(name: string, namespace?: string): { ok: boolean; error?: string } {
  const idx = cluster.deployments.findIndex((d) => d.name === name && (!namespace || d.namespace === namespace))
  if (idx < 0) return { ok: false, error: `deployments.apps "${name}" not found` }
  const d = cluster.deployments[idx]
  cluster.deployments.splice(idx, 1)
  podsOfDeployment(d).forEach((p) => removePodInternal(p))
  pushEvent('Normal', 'Killing', `deployment/${d.name}`, `Deleting replica set and its pods`)
  cluster.stats.deploymentDeletes += 1
  if (cluster.selection?.kind === 'deployment' && cluster.selection.name === d.name) cluster.selection = null
  return { ok: true }
}

export function scaleDeployment(name: string, namespace: string | undefined, replicas: number): { ok: boolean; error?: string } {
  const d = findDeployment(name, namespace)
  if (!d) return { ok: false, error: `deployments.apps "${name}" not found` }
  d.replicas = Math.max(0, Math.floor(replicas))
  d.lastError = ''
  pushEvent('Normal', 'ScalingReplicaSet', `deployment/${d.name}`, `Scaled ${d.name} to ${d.replicas} replicas`)
  return { ok: true }
}

/* -------------------------------------------------------------------------- */
/* revisions & rollouts                                                       */
/* -------------------------------------------------------------------------- */

export const REVISION_HISTORY_LIMIT = 10

function templateSignature(d: KDeployment): string {
  return JSON.stringify({
    image: d.image,
    cpu: d.req.cpu,
    mem: d.req.memGi,
    gpu: d.req.gpu,
    gpuResource: d.req.gpuResource,
    limits: d.limits,
    pullFails: d.pullFails,
    nodeSelector: d.nodeSelector ?? null,
    tolerations: d.tolerations ?? null,
  })
}

/** Snapshots the current pod template as a new revision. */
export function pushRevision(d: KDeployment, cause: string) {
  const last = d.history[d.history.length - 1]?.revision ?? 0
  d.revision = last + 1
  d.history.push({
    revision: d.revision,
    image: d.image,
    req: { ...d.req },
    limits: d.limits ? { ...d.limits } : null,
    pullFails: d.pullFails,
    cause,
    createdAt: Date.now(),
  })
  while (d.history.length > REVISION_HISTORY_LIMIT) d.history.shift()
  pushEvent(
    'Normal',
    'DeploymentUpdated',
    `deployment/${d.name}`,
    `Deployment ${d.name} updated to revision ${d.revision} (${d.image})`,
  )
}

export function setDeploymentImage(
  name: string,
  namespace: string | undefined,
  image: string,
  cause = 'kubectl set image',
): { ok: boolean; error?: string; changed?: boolean; revision?: number } {
  const d = findDeployment(name, namespace)
  if (!d) return { ok: false, error: `deployments.apps "${name}" not found` }
  if (d.image === image) return { ok: true, changed: false, revision: d.revision }
  d.image = image
  d.pullFails = false
  d.lastError = ''
  pushRevision(d, cause)
  return { ok: true, changed: true, revision: d.revision }
}

export function rolloutUndo(
  name: string,
  namespace: string | undefined,
  toRevision?: number,
): { ok: boolean; error?: string; revision?: number; restoredFrom?: number } {
  const d = findDeployment(name, namespace)
  if (!d) return { ok: false, error: `deployments.apps "${name}" not found` }
  if (d.history.length < 2) return { ok: false, error: `no rollout history found for deployment "${name}"` }
  const previous = d.history.filter((h) => h.revision !== d.revision)
  const target =
    toRevision !== undefined ? d.history.find((h) => h.revision === toRevision) : previous[previous.length - 1]
  if (!target) return { ok: false, error: `unable to find revision ${toRevision} in the rollout history` }
  d.image = target.image
  d.req = { ...target.req }
  d.limits = target.limits ? { ...target.limits } : null
  d.pullFails = target.pullFails
  d.lastError = ''
  // Kubernetes re-activates the old ReplicaSet instead of inventing a new revision.
  d.revision = target.revision
  cluster.stats.rolledBack = true
  pushEvent(
    'Normal',
    'DeploymentRolledBack',
    `deployment/${d.name}`,
    `Deployment ${d.name} rolled back to revision ${target.revision} (${target.image})`,
  )
  return { ok: true, revision: d.revision, restoredFrom: target.revision }
}

export interface RolloutState {
  desired: number
  total: number
  updated: number
  updatedRunning: number
  available: number
  oldPods: number
  complete: boolean
  stalled: boolean
}

export function rolloutState(d: KDeployment): RolloutState {
  const pods = podsOfDeployment(d)
  const updated = pods.filter((p) => p.revision === d.revision)
  const updatedRunning = updated.filter((p) => p.phase === 'Running').length
  const available = pods.filter((p) => p.phase === 'Running').length
  const oldPods = pods.length - updated.length
  const stalled =
    oldPods > 0 &&
    updated.length > 0 &&
    updatedRunning === 0 &&
    updated.every((p) => p.phase === 'ImagePullBackOff' || p.phase === 'Pending')
  return {
    desired: d.replicas,
    total: pods.length,
    updated: updated.length,
    updatedRunning,
    available,
    oldPods,
    complete: oldPods === 0 && updated.length === d.replicas && updatedRunning === d.replicas,
    stalled,
  }
}

/* -------------------------------------------------------------------------- */
/* services / quotas / network policies                                        */
/* -------------------------------------------------------------------------- */

function nextClusterIP(): string {
  ipSeq += 1
  return `10.96.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 10}`
}

export function createService(input: Omit<KService, 'uid' | 'clusterIP' | 'externalIP' | 'createdAt'>): {
  ok: boolean
  service?: KService
  error?: string
} {
  ensureNamespace(input.namespace)
  if (findService(input.name, input.namespace)) {
    return { ok: false, error: `services "${input.name}" already exists` }
  }
  const svc: KService = {
    ...input,
    uid: `svc-${uidSeq++}`,
    clusterIP: nextClusterIP(),
    externalIP: input.type === 'LoadBalancer' ? `47.98.${ipSeq % 200}.${(ipSeq * 7) % 250}` : null,
    createdAt: Date.now(),
  }
  cluster.services.push(svc)
  pushEvent('Normal', 'Created', `service/${svc.name}`, `Service ${svc.namespace}/${svc.name} created (${svc.type})`)
  return { ok: true, service: svc }
}

export function deleteService(name: string, namespace?: string): { ok: boolean; error?: string } {
  const idx = cluster.services.findIndex((s) => s.name === name && (!namespace || s.namespace === namespace))
  if (idx < 0) return { ok: false, error: `services "${name}" not found` }
  const svc = cluster.services[idx]
  cluster.services.splice(idx, 1)
  cluster.serviceObservations.delete(svc.uid)
  rrCursor.delete(svc.uid)
  if (cluster.traffic?.serviceName === name && cluster.traffic.namespace === svc.namespace) cluster.traffic = null
  pushEvent('Normal', 'Killing', `service/${svc.name}`, `Service ${svc.name} deleted`)
  if (cluster.selection?.kind === 'service' && cluster.selection.name === name) cluster.selection = null
  return { ok: true }
}

export function deleteQuota(namespace: string, name: string): { ok: boolean; error?: string } {
  const idx = cluster.quotas.findIndex((q) => q.name === name && q.namespace === namespace)
  if (idx < 0) return { ok: false, error: `resourcequotas "${name}" not found` }
  cluster.quotas.splice(idx, 1)
  return { ok: true }
}

export function deleteIngress(name: string, namespace?: string): { ok: boolean; error?: string } {
  const index = cluster.ingresses.findIndex((i) => i.name === name && (!namespace || i.namespace === namespace))
  if (index < 0) return { ok: false, error: `ingresses.networking.k8s.io "${name}" not found` }
  const [removed] = cluster.ingresses.splice(index, 1)
  pushEvent('Normal', 'IngressDeleted', `ingress/${removed.name}`, `Deleted ingress ${removed.name}`)
  return { ok: true }
}

export function deleteCertificate(name: string, namespace?: string): { ok: boolean; error?: string } {
  const index = cluster.certificates.findIndex((c) => c.name === name && (!namespace || c.namespace === namespace))
  if (index < 0) return { ok: false, error: `certificates.cert-manager.io "${name}" not found` }
  cluster.certificates.splice(index, 1)
  return { ok: true }
}

export function deleteIssuer(name: string, kind: 'Issuer' | 'ClusterIssuer'): { ok: boolean; error?: string } {
  const index = cluster.issuers.findIndex((i) => i.name === name && i.kind === kind)
  if (index < 0) return { ok: false, error: `${kind.toLowerCase()}.cert-manager.io "${name}" not found` }
  cluster.issuers.splice(index, 1)
  return { ok: true }
}

/** Simulator-only affordance: move a certificate close to expiry so renewal can be observed. */
export function simulateCertificateExpiry(name: string, namespace?: string): { ok: boolean; error?: string; notAfter?: number } {
  const cert = findCertificate(name, namespace)
  if (!cert) return { ok: false, error: `certificates.cert-manager.io "${name}" not found` }
  if (cert.phase !== 'Ready') {
    // finish whatever issuance is in flight first, so the demo is deterministic
    cert.phase = 'Ready'
    cert.phaseSinceTick = cluster.tick
    cert.notBefore = Date.now()
    cert.notAfter = Date.now() + CERT_DAYS * DAY_MS
    cert.message = 'Certificate is up to date and has not expired'
    const payload: KTlsSecret = {
      name: cert.secretName,
      namespace: cert.namespace,
      hosts: [...cert.dnsNames],
      notBefore: cert.notBefore,
      notAfter: cert.notAfter,
      createdAt: Date.now(),
    }
    const existing = findTlsSecret(cert.secretName, cert.namespace)
    if (existing) Object.assign(existing, payload)
    else cluster.tlsSecrets.push(payload)
  }
  cert.notAfter = Date.now() + 5 * DAY_MS
  cert.message = 'Certificate expires in 5 days'
  const secret = findTlsSecret(cert.secretName, cert.namespace)
  if (secret) secret.notAfter = cert.notAfter
  pushEvent(
    'Normal',
    'CertificateExpiringSoon',
    `certificate/${cert.name}`,
    `Certificate ${cert.name} now expires in 5 days (simulated)`,
  )
  return { ok: true, notAfter: cert.notAfter }
}

export function deleteNetpol(namespace: string, name: string): { ok: boolean; error?: string } {
  const idx = cluster.netpols.findIndex((p) => p.name === name && p.namespace === namespace)
  if (idx < 0) return { ok: false, error: `networkpolicies.networking.k8s.io "${name}" not found` }
  cluster.netpols.splice(idx, 1)
  return { ok: true }
}

/* -------------------------------------------------------------------------- */
/* node configuration                                                          */
/* -------------------------------------------------------------------------- */

function resetGpuSlots(node: KNode) {
  node.gpuOwner = Array.from({ length: gpuCapacity(node) }, () => null)
}

export function setNodeGpuMode(name: string, mode: GpuMode): { ok: boolean; error?: string } {
  const node = cluster.nodes.find((n) => n.name === name)
  if (!node) return { ok: false, error: `nodes "${name}" not found` }
  if (!node.gpu) return { ok: false, error: `node "${name}" has no GPU to reconfigure` }
  const evicted = cluster.pods.filter((p) => p.node === node.name)
  evicted.forEach((p) => {
    removePodInternal(p)
    pushEvent(
      'Warning',
      'NodeGpuReconfigured',
      `pod/${p.name}`,
      `node ${node.name} GPU configuration changed — pod deleted and will be rescheduled`,
    )
  })
  node.gpuMode = mode
  node.slicesPerCard = mode === 'mig' ? 7 : mode === 'shared' ? 4 : 1
  if (mode === 'mig') node.labels['nvidia.com/mig.config'] = 'all-1g.5gb'
  else delete node.labels['nvidia.com/mig.config']
  if (mode === 'shared') node.labels['nvidia.com/time-slicing.replicas'] = '4'
  else delete node.labels['nvidia.com/time-slicing.replicas']
  resetGpuSlots(node)
  pushEvent(
    'Normal',
    'NodeConfigured',
    `node/${node.name}`,
    `GPU mode set to ${mode}: resource ${gpuResourceOf(node)}, ${gpuCapacity(node)} shareable units`,
  )
  return { ok: true }
}

export function taintNode(name: string, spec: string): { ok: boolean; error?: string; message?: string } {
  const node = cluster.nodes.find((n) => n.name === name)
  if (!node) return { ok: false, error: `nodes "${name}" not found` }
  if (spec.endsWith('-')) {
    const key = spec.slice(0, -1).split('=')[0]
    const before = node.taints.length
    node.taints = node.taints.filter((t) => t.key !== key)
    return { ok: true, message: before === node.taints.length ? `taint "${key}" not found` : `node/${name} untainted` }
  }
  const [keyValue, effectRaw] = spec.split(':')
  const [key, value] = keyValue.split('=')
  const effect = (effectRaw ?? 'NoSchedule') as ApiTaint['effect']
  node.taints = node.taints.filter((t) => t.key !== key)
  node.taints.push({ key, value, effect })
  pushEvent('Normal', 'TaintUpdated', `node/${name}`, `Tainted ${node.name} with ${key}${value ? `=${value}` : ''}:${effect}`)
  return { ok: true, message: `node/${name} tainted` }
}

export function labelNode(name: string, spec: string): { ok: boolean; error?: string; message?: string } {
  const node = cluster.nodes.find((n) => n.name === name)
  if (!node) return { ok: false, error: `nodes "${name}" not found` }
  if (spec.endsWith('-')) {
    const key = spec.slice(0, -1)
    delete node.labels[key]
    return { ok: true, message: `label "${key}" removed from node/${name}` }
  }
  const [key, value = ''] = spec.split('=')
  if (key === 'nvidia.com/mig.config') {
    const mode: GpuMode = value.startsWith('all-') && value !== 'all-disabled' ? 'mig' : 'whole'
    const res = setNodeGpuMode(name, mode)
    return res.ok ? { ok: true, message: `node/${name} labeled` } : res
  }
  if (key === 'nvidia.com/time-slicing.replicas') {
    const res = setNodeGpuMode(name, 'shared')
    return res.ok ? { ok: true, message: `node/${name} labeled` } : res
  }
  node.labels[key] = value
  pushEvent('Normal', 'LabelUpdated', `node/${name}`, `Labeled node ${name} with ${key}=${value}`)
  return { ok: true, message: `node/${name} labeled` }
}

/* -------------------------------------------------------------------------- */
/* connectivity                                                                */
/* -------------------------------------------------------------------------- */

export interface ReachResult {
  allowed: boolean
  reason: string
  policies: KNetworkPolicy[]
}

export function canReachFromNamespace(fromNamespace: string, to: KPod): ReachResult {
  const policies = netpolsIn(to.namespace).filter((p) => matchesLabelSet(to.labels, p.podSelector))
  if (!policies.length) {
    return { allowed: true, reason: 'no NetworkPolicy selects the target pod (default allow)', policies }
  }
  const allowing = policies.filter((p) => p.allowFrom.includes(fromNamespace))
  if (allowing.length) {
    return { allowed: true, reason: `allowed by ${allowing.map((p) => p.name).join(', ')}`, policies }
  }
  return {
    allowed: false,
    reason: `blocked by ${policies.map((p) => p.name).join(', ')} — namespace ${fromNamespace} is not in the allow list`,
    policies,
  }
}

export function canReach(from: KPod, to: KPod): ReachResult {
  return canReachFromNamespace(from.namespace, to)
}

const rrCursor = new Map<string, number>()

const clusterSnapshotKeys = (Object.keys(cluster) as (keyof typeof cluster)[])
  .filter((key) => key !== 'traffic' && key !== 'serviceObservations')
const clusterChangeKeys = clusterSnapshotKeys.filter((key) => key !== 'tick')

export function clusterChanges() {
  return [
    ...clusterChangeKeys.map((key) => cluster[key]),
    cluster.serviceObservations,
  ]
}

export function snapshotCluster() {
  const state = Object.fromEntries(clusterSnapshotKeys.map((key) => [key, cluster[key]]))
  return {
    state,
    sequences: { uidSeq, eventSeq, suffixSeq, ipSeq },
    serviceObservations: [...cluster.serviceObservations],
    roundRobin: [...rrCursor],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isEntryList(values: unknown, validValue: (value: unknown) => boolean): values is [string, unknown][] {
  return Array.isArray(values) && values.every((entry) =>
    Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && validValue(entry[1]))
}

export function restoreCluster(snapshot: unknown): boolean {
  if (!isRecord(snapshot) || !isRecord(snapshot.state) || !isRecord(snapshot.sequences)) return false
  const { state, sequences, serviceObservations, roundRobin } = snapshot
  // Snapshots saved before the Gateway API lab have neither collection.
  const savedState = { gateways: [], httpRoutes: [], ...state } as Record<string, unknown>
  if (!clusterSnapshotKeys.every((key) => {
    const current = cluster[key]
    const value = savedState[key]
    if (Array.isArray(current)) {
      return Array.isArray(value) && value.every(key === 'namespaces' ? (entry) => typeof entry === 'string' : isRecord)
    }
    if (key === 'ingressAddress') return value === null || typeof value === 'string'
    if (key === 'selection') return value === null || isRecord(value)
    if (typeof current === 'number') return isCounter(value)
    if (typeof current === 'boolean') return typeof value === 'boolean'
    return isRecord(value)
  })) return false
  if (!isRecord(state.observations) || !Object.values(state.observations).every((entries) =>
    Array.isArray(entries) && entries.every(isRecord))) return false
  const { uidSeq: uid, eventSeq: event, suffixSeq: suffix, ipSeq: ip } = sequences
  if (!isCounter(uid) || !isCounter(event) || !isCounter(suffix) || !isCounter(ip)) return false
  if (!isEntryList(serviceObservations, (entries) => isRecord(entries) && Object.values(entries).every(isRecord)) ||
      !isEntryList(roundRobin, isCounter)) return false

  Object.assign(cluster, Object.fromEntries(clusterSnapshotKeys.map((key) => [key, savedState[key]])))
  cluster.traffic = null
  cluster.serviceObservations = new Map(serviceObservations as [string, Record<string, ServiceObservations>][])
  rrCursor.clear()
  for (const [key, cursor] of roundRobin as [string, number][]) rrCursor.set(key, cursor)
  uidSeq = uid
  eventSeq = event
  suffixSeq = suffix
  ipSeq = ip
  return true
}

export interface CurlResult {
  ok: boolean
  service?: KService
  targetPod?: KPod
  endpoints: number
  reason: string
  policyOutcome?: 'open' | 'denied' | 'allowed'
  errorLine?: string
}

export function resolveServiceTarget(raw: string, fromNamespace: string): { svc?: KService; label: string } {
  let target = raw.replace(/^https?:\/\//, '')
  target = target.split('/')[0]
  target = target.split(':')[0]
  const label = target
  const parts = target.split('.')
  const [name, ns] = [parts[0], parts[1] ?? fromNamespace]
  return { svc: findService(name, ns), label }
}

export function curlService(from: KPod, target: string, chapter?: string): CurlResult {
  cluster.stats.execCount += 1
  const { svc, label } = resolveServiceTarget(target, from.namespace)
  if (!svc) {
    return { ok: false, endpoints: 0, reason: `could not resolve host: ${label}`, errorLine: `curl: (6) Could not resolve host: ${label}` }
  }
  const endpoints = endpointsOf(svc)
  if (!endpoints.length) {
    observeService(svc, chapter, { sawNoEndpoints: true, requestOk: false })
    cluster.stats.serviceRequests += 1
    cluster.traffic = {
      id: eventSeq++,
      serviceName: svc.name,
      namespace: svc.namespace,
      podName: null,
      ok: false,
      at: Date.now(),
      note: 'no endpoints',
    }
    return {
      ok: false,
      service: svc,
      endpoints: 0,
      reason: `service ${svc.name} has no ready endpoints`,
      errorLine: `curl: (7) Failed to connect to ${label} port ${svc.port}: Connection refused`,
    }
  }
  const cursor = rrCursor.get(svc.uid) ?? 0
  const targetPod = endpoints[cursor % endpoints.length]
  rrCursor.set(svc.uid, cursor + 1)

  const reach = canReach(from, targetPod)
  observeService(svc, chapter, { requestOk: reach.allowed })
  cluster.stats.serviceRequests += 1
  cluster.traffic = {
    id: eventSeq++,
    serviceName: svc.name,
    namespace: svc.namespace,
    podName: targetPod.name,
    ok: reach.allowed,
    at: Date.now(),
    note: reach.reason,
  }
  if (!reach.allowed) {
    cluster.stats.networkBlocked = true
    pushEvent('Warning', 'NetworkBlocked', `pod/${from.name}`, `connection to ${svc.namespace}/${svc.name} blocked: ${reach.reason}`)
    return {
      ok: false,
      service: svc,
      targetPod,
      endpoints: endpoints.length,
      policyOutcome: 'denied',
      reason: reach.reason,
      errorLine: `curl: (7) Failed to connect to ${label} port ${svc.port} after 5001 ms: Couldn't connect to server`,
    }
  }
  cluster.stats.networkAllowed = true
  if (netpolsIn(targetPod.namespace).length) cluster.stats.networkAllowedWithPolicy = true
  return {
    ok: true,
    service: svc,
    targetPod,
    endpoints: endpoints.length,
    policyOutcome: reach.policies.length ? 'allowed' : 'open',
    reason: reach.reason,
  }
}

/* -------------------------------------------------------------------------- */
/* ingress, SLB and certificates                                              */
/* -------------------------------------------------------------------------- */

export const INGRESS_CONTROLLER_NAMESPACE = 'ingress-nginx'
const CERT_DAYS = 90
const RENEW_BEFORE_MS = 30 * 24 * 3600 * 1000
const DAY_MS = 24 * 3600 * 1000

function slbAddressFor(uid: string): string {
  const digits = uid.replace(/\D/g, '')
  const n = Number(digits.slice(-4) || '0')
  return `47.96.${12 + (n % 200)}.${20 + (n % 180)}`
}

export function findIngress(name: string, namespace?: string): KIngress | undefined {
  return cluster.ingresses.find((i) => i.name === name && (!namespace || i.namespace === namespace))
}

export function findIngressClass(name: string): KIngressClass | undefined {
  return cluster.ingressClasses.find((c) => c.name === name)
}

export function findIssuer(name: string, kind: 'Issuer' | 'ClusterIssuer', namespace: string): KIssuer | undefined {
  return cluster.issuers.find(
    (i) => i.name === name && i.kind === kind && (kind === 'ClusterIssuer' || i.namespace === namespace),
  )
}

export function findCertificate(name: string, namespace?: string): KCertificate | undefined {
  return cluster.certificates.find((c) => c.name === name && (!namespace || c.namespace === namespace))
}

export function findTlsSecret(name: string, namespace: string): KTlsSecret | undefined {
  return cluster.tlsSecrets.find((s) => s.name === name && s.namespace === namespace)
}

/** Host patterns: exact, or a leading "*." wildcard — as Kubernetes and certificates allow. */
export function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase()
  const h = host.trim().toLowerCase()
  if (!p) return true
  if (p === h) return true
  if (p.startsWith('*.')) {
    const suffix = p.slice(1)
    if (!h.endsWith(suffix)) return false
    return h.split('.').length === p.split('.').length
  }
  return false
}

export function ingressMatchesHost(ingress: KIngress, host: string): boolean {
  return ingress.rules.some((rule) => hostMatches(rule.host, host))
}

export function ingressesForHost(host: string): KIngress[] {
  return cluster.ingresses.filter((ingress) => ingressMatchesHost(ingress, host))
}

export function ruleForHost(ingress: KIngress, host: string): KIngressRule | undefined {
  return ingress.rules.find((rule) => hostMatches(rule.host, host))
}

/** Longest matching path wins, exactly like nginx-ingress. */
export function matchIngressPath(ingress: KIngress, host: string, path: string): KIngressPath | undefined {
  const rule = ruleForHost(ingress, host)
  if (!rule) return undefined
  const cleanPath = path.split('?')[0] || '/'
  const matches = rule.paths.filter((p) => {
    if (p.pathType === 'Exact') return cleanPath === p.path
    if (p.path === '/' || p.path === '') return true
    return cleanPath === p.path || cleanPath.startsWith(p.path.endsWith('/') ? p.path : `${p.path}/`)
  })
  if (!matches.length) return undefined
  return matches.sort((a, b) => b.path.length - a.path.length)[0]
}

export function reconcileIngresses() {
  // the controller's own Service gets the load balancer; every Ingress shares that one address
  if (!cluster.ingressAddress) {
    const first = cluster.ingresses.find((i) => findIngressClass(i.className))
    if (first && cluster.tick - first.createdTick >= 3) {
      cluster.ingressAddress = slbAddressFor('ingress-nginx')
      pushEvent(
        'Normal',
        'LoadBalancerProvisioned',
        'service/ingress-nginx-controller',
        `Created load balancer for the ingress controller, external address ${cluster.ingressAddress}`,
      )
    }
  }

  for (const ingress of cluster.ingresses) {
    if (ingress.address) continue
    const cls = findIngressClass(ingress.className)
    if (!cls) {
      const message = `no IngressClass "${ingress.className}" — nothing will program this Ingress`
      if (ingress.lastError !== message) {
        ingress.lastError = message
        pushEvent('Warning', 'IngressClassNotFound', `ingress/${ingress.name}`, message)
      }
      continue
    }
    if (!cluster.ingressAddress) continue
    ingress.address = cluster.ingressAddress
    ingress.lastError = ''
    pushEvent(
      'Normal',
      'IngressAdmitted',
      `ingress/${ingress.name}`,
      `Ingress ${ingress.name} is served by the controller at ${ingress.address}`,
    )
  }
}

export function certificateRenewAt(cert: KCertificate): number {
  return cert.notAfter - RENEW_BEFORE_MS
}

export function certificateDnsNamesCover(cert: { dnsNames: string[] }, host: string): boolean {
  return cert.dnsNames.some((pattern) => hostMatches(pattern, host))
}

function issueCertificate(cert: KCertificate) {
  const now = Date.now()
  const renewing = cert.phase === 'Renewing'
  cert.notBefore = now
  cert.notAfter = now + CERT_DAYS * DAY_MS
  cert.phase = 'Ready'
  cert.phaseSinceTick = cluster.tick
  cert.message = 'Certificate is up to date and has not expired'
  if (renewing) cert.renewals += 1

  const payload: KTlsSecret = {
    name: cert.secretName,
    namespace: cert.namespace,
    hosts: [...cert.dnsNames],
    notBefore: cert.notBefore,
    notAfter: cert.notAfter,
    createdAt: now,
  }
  const secret = findTlsSecret(cert.secretName, cert.namespace)
  if (secret) Object.assign(secret, payload)
  else cluster.tlsSecrets.push(payload)

  if (renewing) {
    cluster.stats.certRenewed = true
    pushEvent(
      'Normal',
      'CertificateRenewed',
      `certificate/${cert.name}`,
      `Renewed certificate ${cert.name}, valid for another ${CERT_DAYS} days`,
    )
  } else {
    cluster.stats.certIssued = true
    pushEvent(
      'Normal',
      'CertificateIssued',
      `certificate/${cert.name}`,
      `Issued certificate for ${cert.dnsNames.join(', ')} into secret ${cert.namespace}/${cert.secretName}`,
    )
  }
}

export function reconcileCertificates() {
  const now = Date.now()
  for (const cert of cluster.certificates) {
    const issuer = findIssuer(cert.issuerName, cert.issuerKind, cert.namespace)

    if (cert.phase === 'Failed') {
      if (issuer) {
        cert.phase = 'Issuing'
        cert.phaseSinceTick = cluster.tick
        cert.message = 'Retrying now that the issuer exists'
      }
      continue
    }

    if (cert.phase === 'Ready' && now >= certificateRenewAt(cert)) {
      cert.phase = 'Renewing'
      cert.phaseSinceTick = cluster.tick
      cert.message = 'Certificate is nearing expiry, renewing'
      pushEvent(
        'Normal',
        'CertificateRenewing',
        `certificate/${cert.name}`,
        `Certificate ${cert.name} expires soon, starting renewal`,
      )
      continue
    }

    if (cert.phase !== 'Issuing' && cert.phase !== 'Renewing') continue
    if (cluster.tick - cert.phaseSinceTick < 3) continue

    if (!issuer) {
      cert.phase = 'Failed'
      cert.phaseSinceTick = cluster.tick
      cert.message = `issuer ${cert.issuerKind.toLowerCase()}.cert-manager.io "${cert.issuerName}" not found`
      cluster.stats.sawIssuerMissing = true
      pushEvent('Warning', 'IssuerNotFound', `certificate/${cert.name}`, cert.message)
      continue
    }
    issueCertificate(cert)
  }
}

export interface TlsCheck {
  ok: boolean
  hostMismatch?: boolean
  reason: string
  errorLine?: string
  secret?: KTlsSecret
}

export function checkTls(ingress: KIngress, host: string): TlsCheck {
  if (!ingress.tls) {
    return {
      ok: false,
      reason: `ingress ${ingress.name} has no tls section, so this host only speaks HTTP`,
      errorLine: 'curl: (35) error:0A00010B:SSL routines::wrong version number',
    }
  }
  const secret = findTlsSecret(ingress.tls.secretName, ingress.namespace)
  if (!secret) {
    return {
      ok: false,
      reason: `secret ${ingress.namespace}/${ingress.tls.secretName} does not exist yet`,
      errorLine: 'curl: (60) SSL certificate problem: unable to get local issuer certificate',
    }
  }
  if (secret.notAfter < Date.now()) {
    return {
      ok: false,
      secret,
      reason: `the certificate in secret ${secret.name} has expired`,
      errorLine: 'curl: (60) SSL certificate problem: certificate has expired',
    }
  }
  if (!secret.hosts.some((pattern) => hostMatches(pattern, host))) {
    return {
      ok: false,
      hostMismatch: true,
      secret,
      reason: `the certificate covers ${secret.hosts.join(', ')} but not ${host}`,
      errorLine: `curl: (60) SSL: no alternative certificate subject name matches target host name '${host}'`,
    }
  }
  return {
    ok: true,
    reason: `certificate for ${host} is valid until ${new Date(secret.notAfter).toISOString().slice(0, 10)}`,
    secret,
  }
}

export interface IngressCurlResult {
  ok: boolean
  status: number
  hostMismatch?: boolean
  lines: string[]
  ingress?: KIngress
  service?: KService
  targetPod?: KPod
  endpoints: number
  reason: string
}

export function parseUrl(raw: string): { scheme: 'http' | 'https'; host: string; path: string } {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
  try {
    const url = new URL(withScheme)
    return {
      scheme: url.protocol === 'https:' ? 'https' : 'http',
      host: url.hostname,
      path: url.pathname || '/',
    }
  } catch {
    return { scheme: 'http', host: raw.replace(/^https?:\/\//, '').split('/')[0], path: '/' }
  }
}

export function looksLikeUrl(raw: string): boolean {
  if (/^https?:\/\//i.test(raw)) return true
  const { host } = parseUrl(raw)
  return ingressesForHost(host).length > 0
}

export function curlViaIngress(from: KPod, raw: string): IngressCurlResult {
  cluster.stats.execCount += 1
  const { scheme, host, path } = parseUrl(raw)
  const withPath = ingressesForHost(host).filter((i) => matchIngressPath(i, host, path))
  const ingress = withPath.find((i) => i.address) ?? withPath[0] ?? ingressesForHost(host)[0]

  if (!ingress) {
    return {
      ok: false,
      status: 0,
      endpoints: 0,
      reason: `no Ingress rule for host ${host} — nothing is listening for it`,
      lines: [`curl: (6) Could not resolve host: ${host}`],
    }
  }

  cluster.stats.ingressRequests += 1

  if (scheme === 'https') {
    const tls = checkTls(ingress, host)
    if (!tls.ok) {
      cluster.stats.ingressHttpsRequests += 1
      cluster.stats.sawTlsHandshakeError = true
      const hostMismatch = tls.hostMismatch === true
      if (hostMismatch) cluster.stats.sawCertHostMismatch = true
      cluster.traffic = {
        id: eventSeq++,
        serviceName: ingress.name,
        namespace: ingress.namespace,
        podName: null,
        ok: false,
        at: Date.now(),
        note: 'tls handshake failed',
      }
      return {
        ok: false,
        status: 0,
        hostMismatch,
        endpoints: 0,
        reason: tls.reason,
        ingress,
        lines: [tls.errorLine ?? 'curl: (35) SSL connect error'],
      }
    }
  }

  if (!ingress.address) {
    cluster.stats.sawIngressPending = true
    return {
      ok: false,
      status: 0,
      endpoints: 0,
      ingress,
      reason: `ingress ${ingress.name} has no address yet (${ingress.lastError || 'the load balancer is still being created'})`,
      lines: [
        `curl: (7) Failed to connect to ${host} port ${scheme === 'https' ? 443 : 80}: Connection refused`,
      ],
    }
  }

  const matched = matchIngressPath(ingress, host, path)
  if (!matched) {
    cluster.stats.sawIngress404 = true
    cluster.traffic = {
      id: eventSeq++,
      serviceName: ingress.name,
      namespace: ingress.namespace,
      podName: null,
      ok: false,
      at: Date.now(),
      note: `404 no rule for ${path}`,
    }
    return {
      ok: false,
      status: 404,
      endpoints: 0,
      ingress,
      reason: `the ingress controller has no rule matching ${host}${path}`,
      lines: [
        'HTTP/1.1 404 Not Found',
        'server: nginx',
        'content-type: text/html',
        '',
        '<html><head><title>404 Not Found</title></head><body>',
        '<center><h1>404 Not Found</h1></center>',
        '<hr><center>nginx</center></body></html>',
      ],
    }
  }

  const svc = findService(matched.serviceName, ingress.namespace)
  const endpoints = svc ? endpointsOf(svc) : []
  if (!svc || !endpoints.length) {
    cluster.stats.sawIngress503 = true
    cluster.traffic = {
      id: eventSeq++,
      serviceName: ingress.name,
      namespace: ingress.namespace,
      podName: null,
      ok: false,
      at: Date.now(),
      note: svc ? '503 no endpoints' : '503 service not found',
    }
    return {
      ok: false,
      status: 503,
      endpoints: 0,
      ingress,
      service: svc,
      reason: svc
        ? `service ${svc.namespace}/${svc.name} has no ready endpoints`
        : `service ${ingress.namespace}/${matched.serviceName} does not exist`,
      lines: [
        'HTTP/1.1 503 Service Temporarily Unavailable',
        'server: nginx',
        'content-type: text/html',
        '',
        '<center><h1>503 Service Temporarily Unavailable</h1></center>',
        '<hr><center>nginx</center>',
      ],
    }
  }

  const cursor = rrCursor.get(`ingress:${svc.uid}`) ?? 0
  const targetPod = endpoints[cursor % endpoints.length]
  rrCursor.set(`ingress:${svc.uid}`, cursor + 1)

  const reach = canReachFromNamespace(INGRESS_CONTROLLER_NAMESPACE, targetPod)
  cluster.traffic = {
    id: eventSeq++,
    serviceName: svc.name,
    namespace: svc.namespace,
    podName: targetPod.name,
    ok: reach.allowed,
    at: Date.now(),
    note: `via ingress ${ingress.name}`,
  }

  if (!reach.allowed) {
    cluster.stats.networkBlocked = true
    return {
      ok: false,
      status: 502,
      endpoints: endpoints.length,
      ingress,
      service: svc,
      targetPod,
      reason: `the ingress controller (namespace ${INGRESS_CONTROLLER_NAMESPACE}) cannot reach ${targetPod.namespace}/${targetPod.name}: ${reach.reason}`,
      lines: ['HTTP/1.1 502 Bad Gateway', 'server: nginx', '', '<center><h1>502 Bad Gateway</h1></center>'],
    }
  }

  cluster.stats.networkAllowed = true
  cluster.stats.ingressServed = true
  if (scheme === 'https') {
    cluster.stats.ingressHttpsRequests += 1
    cluster.stats.httpsServed = true
  }
  const tls = scheme === 'https' ? checkTls(ingress, host) : null
  const expires = tls?.secret ? new Date(tls.secret.notAfter).toISOString().slice(0, 10) : null
  return {
    ok: true,
    status: 200,
    ingress,
    service: svc,
    targetPod,
    endpoints: endpoints.length,
    reason: `${host}${path} → ingress ${ingress.name} → ${svc.namespace}/${svc.name} (${endpoints.length} endpoints)${expires ? ` · TLS ok, expires ${expires}` : ''}`,
    lines: [
      'HTTP/1.1 200 OK',
      'server: nginx',
      'content-type: application/json',
      `x-served-by: ${targetPod.name}`,
      `x-forwarded-host: ${host}`,
      '',
      `{"service":"${svc.name}","namespace":"${svc.namespace}","pod":"${targetPod.name}","path":"${path}"}`,
    ],
  }
}

export function curlTarget(
  from: KPod,
  raw: string,
  chapter?: string,
): { kind: 'service'; result: CurlResult } | { kind: 'ingress'; result: IngressCurlResult } {
  if (looksLikeUrl(raw)) return { kind: 'ingress', result: curlViaIngress(from, raw) }
  return { kind: 'service', result: curlService(from, raw, chapter) }
}

/* -------------------------------------------------------------------------- */
/* manifests -> objects                                                        */
/* -------------------------------------------------------------------------- */

export function parseQuantity(v: unknown, base: 'cpu' | 'mem' = 'cpu'): number {
  if (v === null || v === undefined) return 0
  if (typeof v === 'number') return v
  const s = String(v).trim()
  if (!s) return 0
  if (base === 'mem') {
    if (s.endsWith('Gi')) return parseFloat(s)
    if (s.endsWith('Mi')) return Math.round((parseFloat(s) / 1024) * 100) / 100
    if (s.endsWith('G')) return Math.round(parseFloat(s) * 1.073741824 * 100) / 100
    if (s.endsWith('M')) return Math.round((parseFloat(s) / 1e6) * 1.073741824 * 100) / 100
  }
  if (s.endsWith('m') && !s.endsWith('Mi')) return parseFloat(s) / 1000
  return parseFloat(s) || 0
}

interface ParsedPodSpec {
  name: string
  namespace: string
  image: string
  req: ResourceReq
  limits: ResourceLimits | null
  port: number | null
  labels: Record<string, string>
  pullFails: boolean
  nodeSelector?: Record<string, string>
  tolerations?: ApiToleration[]
}

function parseResourceBlock(raw: Record<string, any> | undefined): { req: ResourceReq; limits: ResourceLimits | null } {
  const limitsRaw = raw?.limits ?? {}
  const requestsRaw = raw?.requests ?? {}
  // Kubernetes copies limits into requests when requests are omitted.
  const source = Object.keys(requestsRaw).length ? requestsRaw : limitsRaw
  const gpuKey = Object.keys(source).find((k) => k.includes('/')) ?? Object.keys(limitsRaw).find((k) => k.includes('/'))
  const gpu = Number((gpuKey ? source[gpuKey] : 0) ?? (gpuKey ? limitsRaw[gpuKey] : 0)) || 0
  const wantsLimits = Object.keys(limitsRaw).length > 0
  return {
    req: {
      cpu: parseQuantity(source.cpu, 'cpu'),
      memGi: parseQuantity(source.memory, 'mem'),
      gpu,
      gpuResource: gpu > 0 ? gpuKey ?? 'nvidia.com/gpu' : null,
    },
    limits: wantsLimits
      ? {
          cpu: parseQuantity(limitsRaw.cpu, 'cpu'),
          memGi: parseQuantity(limitsRaw.memory, 'mem'),
          gpu: parseQuantity(limitsRaw[gpuKey ?? 'nvidia.com/gpu'], 'cpu'),
        }
      : null,
  }
}

function parsePodDoc(doc: Record<string, any>): ParsedPodSpec {
  const container = doc?.spec?.containers?.[0] ?? {}
  const { req, limits } = parseResourceBlock(container?.resources)
  return {
    name: doc?.metadata?.name ?? 'unnamed',
    namespace: doc?.metadata?.namespace ?? 'default',
    image: container?.image ?? 'busybox',
    req,
    limits,
    port: container?.ports?.[0]?.containerPort ?? null,
    labels: doc?.metadata?.labels ?? {},
    pullFails: doc?.metadata?.annotations?.['sim.k8slab.io/fail-image-pull'] === 'true',
    nodeSelector: doc?.spec?.nodeSelector,
    tolerations: doc?.spec?.tolerations,
  }
}

function parseDeploymentDoc(doc: Record<string, any>) {
  const template = { metadata: doc?.spec?.template?.metadata, spec: doc?.spec?.template?.spec }
  const parsed = parsePodDoc(template)
  return {
    name: doc?.metadata?.name ?? 'unnamed',
    namespace: doc?.metadata?.namespace ?? 'default',
    replicas: Number(doc?.spec?.replicas ?? 1) || 0,
    image: parsed.image,
    req: parsed.req,
    limits: parsed.limits,
    port: parsed.port,
    labels: template.metadata?.labels ?? {},
    nodeSelector: parsed.nodeSelector,
    tolerations: parsed.tolerations,
    pullFails: parsed.pullFails,
  }
}

export interface ApplyResult {
  ok: boolean
  lines: TermLine[]
  file?: ManifestFile
}

function applyPodDoc(doc: Record<string, any>): ApplyResult {
  const spec = parsePodDoc(doc)
  const res = createPod({
    name: spec.name,
    namespace: spec.namespace,
    image: spec.image,
    req: spec.req,
    limits: spec.limits,
    port: spec.port,
    labels: spec.labels,
    pullFails: spec.pullFails,
    nodeSelector: spec.nodeSelector,
    tolerations: spec.tolerations,
  })
  if (!res.ok) {
    return { ok: false, lines: [{ text: `Error from server (BadRequest): ${res.error}`, kind: 'err' }] }
  }
  return { ok: true, lines: [{ text: `pod/${spec.name} created`, kind: 'ok' }] }
}

function applyDeploymentDoc(doc: Record<string, any>, cause?: string): ApplyResult {
  const spec = parseDeploymentDoc(doc)
  const existing = findDeployment(spec.name, spec.namespace)
  if (existing) {
    const before = templateSignature(existing)
    existing.replicas = spec.replicas
    existing.image = spec.image
    existing.req = spec.req
    existing.limits = spec.limits
    existing.pullFails = spec.pullFails
    existing.nodeSelector = spec.nodeSelector
    existing.tolerations = spec.tolerations
    existing.lastError = ''
    if (templateSignature(existing) !== before) {
      pushRevision(existing, cause ?? 'kubectl apply')
      return {
        ok: true,
        lines: [
          { text: `deployment.apps/${spec.name} configured`, kind: 'ok' },
          { text: `deployment.apps/${spec.name} rolling out revision ${existing.revision} (${existing.image})`, kind: 'muted' },
        ],
      }
    }
    pushEvent('Normal', 'ScalingReplicaSet', `deployment/${spec.name}`, `Scaled ${spec.name} to ${spec.replicas} replicas`)
    return { ok: true, lines: [{ text: `deployment.apps/${spec.name} configured`, kind: 'ok' }] }
  }
  ensureNamespace(spec.namespace)
  const created: KDeployment = {
    name: spec.name,
    namespace: spec.namespace,
    replicas: spec.replicas,
    image: spec.image,
    req: spec.req,
    limits: spec.limits,
    port: spec.port,
    createdAt: Date.now(),
    labels: spec.labels,
    nodeSelector: spec.nodeSelector,
    tolerations: spec.tolerations,
    revision: 1,
    history: [
      {
        revision: 1,
        image: spec.image,
        req: { ...spec.req },
        limits: spec.limits ? { ...spec.limits } : null,
        pullFails: spec.pullFails,
        cause: cause ?? 'kubectl apply',
        createdAt: Date.now(),
      },
    ],
    strategy: { maxSurge: 1, maxUnavailable: 0 },
    pullFails: spec.pullFails,
    lastError: '',
  }
  cluster.deployments.push(created)
  pushEvent('Normal', 'ScalingReplicaSet', `deployment/${spec.name}`, `Created deployment, scaled to ${spec.replicas} replicas`)
  return { ok: true, lines: [{ text: `deployment.apps/${spec.name} created`, kind: 'ok' }] }
}

function parseIngressDoc(doc: Record<string, any>) {
  const meta = doc?.metadata ?? {}
  const spec = doc?.spec ?? {}
  const rules: KIngressRule[] = (spec.rules ?? []).map((rule: Record<string, any>) => ({
    host: String(rule.host ?? ''),
    paths: ((rule.http?.paths ?? []) as Record<string, any>[]).map((entry) => ({
      path: String(entry.path ?? '/'),
      pathType: (entry.pathType ?? 'Prefix') as 'Prefix' | 'Exact',
      serviceName: String(entry.backend?.service?.name ?? entry.backend?.serviceName ?? ''),
      servicePort: Number(entry.backend?.service?.port?.number ?? entry.backend?.servicePort ?? 80),
    })),
  }))
  const tls = Array.isArray(spec.tls) && spec.tls.length
    ? { hosts: (spec.tls[0].hosts ?? []) as string[], secretName: String(spec.tls[0].secretName ?? '') }
    : null
  return {
    name: String(meta.name ?? 'unnamed'),
    namespace: String(meta.namespace ?? 'default'),
    className: String(spec.ingressClassName ?? spec.className ?? 'nginx'),
    rules,
    tls,
  }
}

function applyIngressDoc(doc: Record<string, any>): ApplyResult {
  const spec = parseIngressDoc(doc)
  if (!spec.rules.length) {
    return { ok: false, lines: [{ text: 'The Ingress "x" is invalid: spec.rules: Required value', kind: 'err' }] }
  }
  for (const rule of spec.rules) {
    for (const path of rule.paths) {
      if (!path.serviceName) {
        return {
          ok: false,
          lines: [{ text: `The Ingress "${spec.name}" is invalid: backend.service.name: Required value`, kind: 'err' }],
        }
      }
    }
  }
  ensureNamespace(spec.namespace)
  const existing = findIngress(spec.name, spec.namespace)
  if (existing) {
    existing.rules = spec.rules
    existing.className = spec.className
    existing.tls = spec.tls
    pushEvent('Normal', 'IngressUpdated', `ingress/${spec.name}`, `Updated rules for ingress ${spec.name}`)
    return { ok: true, lines: [{ text: `ingress.networking.k8s.io/${spec.name} configured`, kind: 'ok' }] }
  }
  cluster.ingresses.push({
    uid: `ing-${uidSeq++}`,
    name: spec.name,
    namespace: spec.namespace,
    className: spec.className,
    rules: spec.rules,
    tls: spec.tls,
    address: null,
    createdAt: Date.now(),
    createdTick: cluster.tick,
    lastError: '',
  })
  pushEvent('Normal', 'IngressCreated', `ingress/${spec.name}`, `Created ingress ${spec.name} for ${spec.rules.map((r) => r.host).join(', ')}`)
  return {
    ok: true,
    lines: [
      { text: `ingress.networking.k8s.io/${spec.name} created`, kind: 'ok' },
      { text: 'the controller is creating a load balancer, the ADDRESS may stay empty for a moment', kind: 'muted' },
    ],
  }
}

function applyIssuerDoc(doc: Record<string, any>): ApplyResult {
  const meta = doc?.metadata ?? {}
  const spec = doc?.spec ?? {}
  const kind = doc.kind === 'ClusterIssuer' ? 'ClusterIssuer' : 'Issuer'
  const name = String(meta.name ?? 'unnamed')
  const namespace = String(meta.namespace ?? 'default')
  const acme = spec.acme ?? {}
  const issuer: KIssuer = {
    name,
    kind,
    namespace,
    type: spec.ca ? 'CA' : spec.selfSigned ? 'SelfSigned' : 'ACME',
    server: String(acme.server ?? ''),
    challenge: acme.solvers?.[0]?.http01 ? 'HTTP-01' : 'DNS-01',
    createdAt: Date.now(),
  }
  const existing = cluster.issuers.find((i) => i.name === name && i.kind === kind)
  if (existing) {
    Object.assign(existing, issuer)
    return { ok: true, lines: [{ text: `${kind.toLowerCase()}.cert-manager.io/${name} configured`, kind: 'ok' }] }
  }
  cluster.issuers.push(issuer)
  pushEvent('Normal', 'IssuerReady', `${kind.toLowerCase()}/${name}`, `${kind} ${name} is ready (${issuer.type}, ${issuer.server || 'self-signed'})`)
  return {
    ok: true,
    lines: [{ text: `${kind.toLowerCase()}.cert-manager.io/${name} created`, kind: 'ok' }],
  }
}

function applyCertificateDoc(doc: Record<string, any>): ApplyResult {
  const meta = doc?.metadata ?? {}
  const spec = doc?.spec ?? {}
  const name = String(meta.name ?? 'unnamed')
  const namespace = String(meta.namespace ?? 'default')
  const secretName = String(spec.secretName ?? `${name}-tls`)
  const dnsNames = (spec.dnsNames ?? []).map(String)
  if (!dnsNames.length) {
    return { ok: false, lines: [{ text: 'The Certificate is invalid: spec.dnsNames: Required value', kind: 'err' }] }
  }
  ensureNamespace(namespace)
  const existing = findCertificate(name, namespace)
  const issuerName = String(spec.issuerRef?.name ?? 'letsencrypt')
  const issuerKind = (spec.issuerRef?.kind === 'Issuer' ? 'Issuer' : 'ClusterIssuer') as 'Issuer' | 'ClusterIssuer'
  if (existing) {
    existing.dnsNames = dnsNames
    existing.secretName = secretName
    existing.issuerName = issuerName
    existing.issuerKind = issuerKind
    existing.phase = 'Issuing'
    existing.phaseSinceTick = cluster.tick
    existing.message = 'Requesting a new certificate'
    return { ok: true, lines: [{ text: `certificate.cert-manager.io/${name} configured`, kind: 'ok' }] }
  }
  cluster.certificates.push({
    uid: `cert-${uidSeq++}`,
    name,
    namespace,
    secretName,
    issuerName,
    issuerKind,
    dnsNames,
    phase: 'Issuing',
    message: 'Creating CertificateRequest',
    notBefore: 0,
    notAfter: 0,
    renewals: 0,
    createdAt: Date.now(),
    phaseSinceTick: cluster.tick,
  })
  pushEvent('Normal', 'CertificateRequested', `certificate/${name}`, `Requested certificate for ${dnsNames.join(', ')}`)
  return {
    ok: true,
    lines: [
      { text: `certificate.cert-manager.io/${name} created`, kind: 'ok' },
      { text: 'cert-manager is talking to the ACME server, check `kubectl get certificate` in a moment', kind: 'muted' },
    ],
  }
}

function applyServiceDoc(doc: Record<string, any>): ApplyResult {
  const meta = doc?.metadata ?? {}
  const spec = doc?.spec ?? {}
  const ports = spec.ports?.[0] ?? {}
  const selector = spec.selector ?? {}
  if (!Object.keys(selector).length) {
    return {
      ok: false,
      lines: [{ text: 'The Service "x" is invalid: spec.selector: Required value', kind: 'err' }],
    }
  }
  const name = meta.name ?? 'unnamed'
  const namespace = meta.namespace ?? 'default'
  const type = (spec.type ?? 'ClusterIP') as KService['type']
  const existing = findService(name, namespace)
  if (existing) {
    existing.selector = selector
    existing.port = Number(ports.port ?? existing.port)
    existing.targetPort = Number(ports.targetPort ?? existing.targetPort)
    existing.type = type
    for (const entry of Object.values(cluster.serviceObservations.get(existing.uid) ?? {})) {
      entry.requestOk = undefined
    }
    return { ok: true, lines: [{ text: `service/${name} configured`, kind: 'ok' }] }
  }
  const res = createService({
    name,
    namespace,
    selector,
    port: Number(ports.port ?? 80),
    targetPort: Number(ports.targetPort ?? ports.port ?? 80),
    type,
  })
  if (!res.ok) return { ok: false, lines: [{ text: `Error from server (AlreadyExists): ${res.error}`, kind: 'err' }] }
  return { ok: true, lines: [{ text: `service/${name} created`, kind: 'ok' }] }
}

function applyNetworkPolicyDoc(doc: Record<string, any>): ApplyResult {
  const meta = doc?.metadata ?? {}
  const spec = doc?.spec ?? {}
  const name = meta.name ?? 'unnamed'
  const namespace = meta.namespace ?? 'default'
  const podSelector = spec.podSelector?.matchLabels ?? {}
  const rules = spec.ingress ?? []
  const allowFrom: string[] = []
  for (const rule of rules) {
    for (const from of rule.from ?? []) {
      const ns = from.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name']
      if (ns && !allowFrom.includes(ns)) allowFrom.push(ns)
    }
  }
  ensureNamespace(namespace)
  const existing = cluster.netpols.find((p) => p.name === name && p.namespace === namespace)
  if (existing) {
    existing.podSelector = podSelector
    existing.allowFrom = allowFrom
    pushEvent('Normal', 'PolicyUpdated', `networkpolicy/${name}`, `NetworkPolicy ${namespace}/${name} updated`)
    return { ok: true, lines: [{ text: `networkpolicy.networking.k8s.io/${name} configured`, kind: 'ok' }] }
  }
  cluster.netpols.push({ name, namespace, podSelector, allowFrom, createdAt: Date.now() })
  pushEvent('Normal', 'PolicyCreated', `networkpolicy/${name}`, `NetworkPolicy ${namespace}/${name} created`)
  return { ok: true, lines: [{ text: `networkpolicy.networking.k8s.io/${name} created`, kind: 'ok' }] }
}

function applyQuotaDoc(doc: Record<string, any>): ApplyResult {
  const meta = doc?.metadata ?? {}
  const hardRaw = doc?.spec?.hard ?? {}
  const name = meta.name ?? 'unnamed'
  const namespace = meta.namespace ?? 'default'
  const hard: KQuota['hard'] = {}
  if (hardRaw.cpu !== undefined) hard.cpu = parseQuantity(hardRaw.cpu, 'cpu')
  if (hardRaw.memory !== undefined) hard.memGi = parseQuantity(hardRaw.memory, 'mem')
  if (hardRaw.pods !== undefined) hard.pods = Number(hardRaw.pods)
  const gpuKey = Object.keys(hardRaw).find((k) => k.includes('/'))
  if (gpuKey) hard.gpu = Number(hardRaw[gpuKey])
  ensureNamespace(namespace)
  const existing = findQuota(namespace)
  if (existing) {
    existing.name = name
    existing.hard = hard
    return { ok: true, lines: [{ text: `resourcequota/${name} configured`, kind: 'ok' }] }
  }
  cluster.quotas.push({ name, namespace, hard })
  pushEvent('Normal', 'QuotaCreated', `resourcequota/${name}`, `ResourceQuota ${namespace}/${name} created`)
  return { ok: true, lines: [{ text: `resourcequota/${name} created`, kind: 'ok' }] }
}

function applyNamespaceDoc(doc: Record<string, any>): ApplyResult {
  const name = doc?.metadata?.name ?? 'unnamed'
  ensureNamespace(name)
  return { ok: true, lines: [{ text: `namespace/${name} created`, kind: 'ok' }] }
}

/** Applies a single parsed manifest document. */
export function applyDoc(doc: Record<string, any>, cause?: string): ApplyResult {
  const kind = String(doc?.kind ?? '')
  switch (kind) {
    case 'Pod':
      return applyPodDoc(doc)
    case 'Deployment':
    case 'ReplicaSet':
    case 'StatefulSet':
      return applyDeploymentDoc(doc, cause)
    case 'Service':
      return applyServiceDoc(doc)
    case 'Ingress':
      return applyIngressDoc(doc)
    case 'Gateway':
      return applyGateway(doc)
    case 'HTTPRoute':
      return applyHttpRoute(doc)
    case 'Issuer':
    case 'ClusterIssuer':
      return applyIssuerDoc(doc)
    case 'Certificate':
      return applyCertificateDoc(doc)
    case 'NetworkPolicy':
      return applyNetworkPolicyDoc(doc)
    case 'ResourceQuota':
      return applyQuotaDoc(doc)
    case 'Namespace':
      return applyNamespaceDoc(doc)
    default:
      return {
        ok: false,
        lines: [{ text: `error: no matches for kind "${kind || '(missing)'}" in this lab`, kind: 'err' }],
      }
  }
}

export function applyDocs(docs: Record<string, any>[], cause?: string, chapter?: string): ApplyResult {
  if (!docs.length) {
    return { ok: false, lines: [{ text: 'error: no objects passed to apply', kind: 'err' }] }
  }
  const lines: TermLine[] = []
  let ok = true
  for (const doc of docs) {
    const res = applyDoc(doc, cause)
    lines.push(...res.lines)
    if (!res.ok) ok = false
    else if (chapter) {
      const deployment = ['Deployment', 'ReplicaSet', 'StatefulSet'].includes(doc.kind)
      recordObservation(chapter, {
        kind: 'resource-action', action: 'apply', resource: deployment ? 'Deployment' : doc.kind,
        name: doc.metadata.name, namespace: doc.metadata.namespace ?? 'default',
        value: deployment ? parseDeploymentDoc(doc).image : undefined,
      })
    }
  }
  return { ok, lines }
}

export function applyFile(path: string, chapter?: string): ApplyResult {
  const file = findManifest(path)
  if (!file) {
    return {
      ok: false,
      lines: [
        { text: `error: the path "${path}" does not exist`, kind: 'err' },
        { text: `available files: ${MANIFESTS.map((m) => m.path).join(', ')}, editor.yaml`, kind: 'muted' },
      ],
    }
  }
  const res = applyDocs(file.docs, `kubectl apply -f ${file.path}`, chapter)
  const first = file.docs[0]
  if (res.ok && first) {
    const ns = first?.metadata?.namespace ?? 'default'
    const name = first?.metadata?.name
    if (first.kind === 'Deployment') setSelection({ kind: 'deployment', name, namespace: ns })
    else if (first.kind === 'Service') setSelection({ kind: 'service', name, namespace: ns })
    else if (first.kind === 'Pod') setSelection({ kind: 'pod', name, namespace: ns })
  }
  return { ...res, file }
}

/* -------------------------------------------------------------------------- */
/* control loops                                                              */
/* -------------------------------------------------------------------------- */

function hasToleration(pod: KPod, taint: ApiTaint): boolean {
  const tols = pod.tolerations ?? []
  return tols.some((t) => {
    if (t.effect && t.effect !== taint.effect) return false
    if (t.operator === 'Exists') return t.key === taint.key || t.key === ''
    if (t.value !== undefined) return t.key === taint.key && t.value === taint.value
    return t.key === taint.key
  })
}

function taintsBlock(node: KNode, pod: KPod): ApiTaint | null {
  for (const taint of node.taints) {
    if (taint.effect === 'NoSchedule' && !hasToleration(pod, taint)) return taint
  }
  return null
}

function selectorBlocked(node: KNode, pod: KPod): boolean {
  if (!pod.nodeSelector) return false
  return Object.entries(pod.nodeSelector).some(([k, v]) => node.labels[k] !== v)
}

function gpuResourceBlocked(node: KNode, pod: KPod): boolean {
  if (!pod.req.gpuResource) return false
  if (!node.gpu) return true
  return gpuResourceOf(node) !== pod.req.gpuResource
}

function fits(node: KNode, pod: KPod): boolean {
  if (!node.ready) return false
  if (taintsBlock(node, pod)) return false
  if (selectorBlocked(node, pod)) return false
  if (gpuResourceBlocked(node, pod)) return false
  if (freeCpu(node) < pod.req.cpu) return false
  if (freeMem(node) < pod.req.memGi) return false
  if (pod.req.gpu > 0 && freeGpu(node) < pod.req.gpu) return false
  return true
}

function pickNode(pod: KPod): KNode | null {
  const candidates = cluster.nodes.filter((n) => fits(n, pod))
  if (!candidates.length) return null
  candidates.sort((a, b) => {
    if (pod.req.gpu > 0) {
      const byGpu = nodeUsage(a).gpuUsed - nodeUsage(b).gpuUsed
      if (byGpu !== 0) return byGpu
    }
    const byCpu = nodeUsage(a).cpu - nodeUsage(b).cpu
    if (byCpu !== 0) return byCpu
    return a.name.localeCompare(b.name)
  })
  return candidates[0]
}

export function unschedulableMessage(pod: KPod): string {
  const ready = cluster.nodes.filter((n) => n.ready)
  const counts = new Map<string, number>()
  const bump = (reason: string) => counts.set(reason, (counts.get(reason) ?? 0) + 1)
  for (const node of ready) {
    const taint = taintsBlock(node, pod)
    if (taint) {
      bump(`node(s) had untolerated taint {${taint.key}${taint.value ? `: ${taint.value}` : ''}}`)
      continue
    }
    if (selectorBlocked(node, pod)) {
      bump("node(s) didn't match Pod's node affinity/selector")
      continue
    }
    if (gpuResourceBlocked(node, pod)) {
      bump(`Insufficient ${pod.req.gpuResource}`)
      continue
    }
    if (freeGpu(node) < pod.req.gpu) {
      bump(`Insufficient ${pod.req.gpuResource}`)
      continue
    }
    if (freeCpu(node) < pod.req.cpu) {
      bump('Insufficient cpu')
      continue
    }
    if (freeMem(node) < pod.req.memGi) bump('Insufficient memory')
  }
  if (!counts.size) bump('node(s) had untolerated taint')
  const detail = [...counts.entries()].map(([reason, n]) => `${n} ${reason}`).join(', ')
  return `0/${ready.length} nodes are available: ${detail}. preemption: 0/${ready.length} nodes are available: ${ready.length} No preemption victims found for incoming pod.`
}

function takeGpus(node: KNode, count: number, uid: string): number[] {
  const indices: number[] = []
  for (let i = 0; i < node.gpuOwner.length && indices.length < count; i++) {
    if (!node.gpuOwner[i]) indices.push(i)
  }
  indices.forEach((i) => {
    node.gpuOwner[i] = uid
  })
  return indices
}

function bindPod(pod: KPod, node: KNode) {
  pod.node = node.name
  pod.phase = 'ContainerCreating'
  pod.phaseSince = cluster.tick
  pod.gpuIndices = takeGpus(node, pod.req.gpu, pod.uid)
  pod.message = ''
  pushEvent('Normal', 'Scheduled', `pod/${pod.name}`, `Successfully assigned ${pod.namespace}/${pod.name} to ${node.name}`)
}

function createFromDeployment(d: KDeployment): boolean {
  const name = `${d.name}-${podSuffix()}`
  const res = createPod({
    name,
    namespace: d.namespace,
    image: d.image,
    req: d.req,
    limits: d.limits,
    owner: d.name,
    port: d.port,
    labels: d.labels,
    revision: d.revision,
    pullFails: d.pullFails,
    nodeSelector: d.nodeSelector,
    tolerations: d.tolerations,
  })
  if (!res.ok) {
    const message = res.error ?? 'unknown error'
    if (d.lastError !== message) {
      d.lastError = message
      pushEvent('Warning', 'FailedCreate', `replicaset/${d.name}`, `Error creating: ${message}`)
    }
    return false
  }
  d.lastError = ''
  pushEvent('Normal', 'SuccessfulCreate', `replicaset/${d.name}`, `Created pod: ${name}`)
  return true
}

function pickOldVictim(oldPods: KPod[]): KPod | null {
  if (!oldPods.length) return null
  const notReady = oldPods.filter((p) => p.phase !== 'Running').sort((a, b) => a.createdAt - b.createdAt)
  if (notReady.length) return notReady[0]
  return oldPods.slice().sort((a, b) => a.createdAt - b.createdAt)[0]
}

function reconcileDeployment(d: KDeployment) {
  const pods = podsOfDeployment(d)
  const newPods = pods.filter((p) => p.revision === d.revision)
  const oldPods = pods.filter((p) => p.revision !== d.revision)

  // steady state: nothing to roll out, just honour the replica count
  if (!oldPods.length) {
    if (pods.length < d.replicas) {
      if (cluster.stats.ownedPodDeleted) cluster.stats.sawSelfHeal = true
      const deficit = Math.min(d.replicas - pods.length, 3)
      for (let i = 0; i < deficit; i++) createFromDeployment(d)
    } else if (pods.length > d.replicas) {
      const extra = pods
        .slice()
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, pods.length - d.replicas)
      extra.forEach((p) => {
        removePodInternal(p)
        pushEvent('Normal', 'SuccessfulDelete', `replicaset/${d.name}`, `Deleted pod: ${p.name}`)
      })
    }
    return
  }

  const maxTotal = d.replicas + d.strategy.maxSurge
  const minAvailable = Math.max(0, d.replicas - d.strategy.maxUnavailable)
  const available = pods.filter((p) => p.phase === 'Running').length
  const victim = pickOldVictim(oldPods)
  const victimAvailable = victim?.phase === 'Running'

  if (pods.length > maxTotal && victim) {
    removePodInternal(victim)
    pushEvent(
      'Warning',
      'ScalingReplicaSet',
      `deployment/${d.name}`,
      `Deleted pod ${victim.name}: rollout is above maxSurge (${maxTotal})`,
    )
    return
  }

  const canRemoveOld = victim && (!victimAvailable || available - 1 >= minAvailable)
  if (victim && newPods.length >= 1 && canRemoveOld) {
    const wasLast = oldPods.length === 1
    removePodInternal(victim)
    pushEvent(
      'Normal',
      'SuccessfulDelete',
      `replicaset/${d.name}`,
      `Deleted pod: ${victim.name} (revision ${victim.revision})`,
    )
    if (wasLast) {
      pushEvent(
        'Normal',
        'DeploymentRolledOut',
        `deployment/${d.name}`,
        `Rollout complete: all ${d.replicas} replicas now run revision ${d.revision}`,
      )
    }
    return
  }

  if (newPods.length < d.replicas && pods.length < maxTotal) {
    createFromDeployment(d)
    return
  }

  const stalled =
    newPods.length > 0 &&
    newPods.every((p) => p.phase === 'ImagePullBackOff' || (p.phase === 'Pending' && !!p.message))
  if (stalled) cluster.stats.rolloutStallObserved = true
}

function reconcileDeployments() {
  for (const d of cluster.deployments) reconcileDeployment(d)
}

function schedulePods() {
  for (const pod of cluster.pods) {
    if (pod.phase !== 'Pending') continue
    if (pod.phaseSince === cluster.tick) continue
    const node = pickNode(pod)
    if (!node) {
      const message = unschedulableMessage(pod)
      if (pod.message !== message) {
        pod.message = message
        pushEvent('Warning', 'FailedScheduling', `pod/${pod.name}`, message)
      }
      cluster.stats.sawUnschedulable = true
      if (pod.req.gpuResource) cluster.stats.sawMigMismatch = true
      if (totalGpuCapacity() - totalGpuUsed() === 0) cluster.stats.sawGpuSaturated = true
      continue
    }
    bindPod(pod, node)
  }
}

function podLogs(pod: KPod): string[] {
  const gpus = pod.gpuIndices.length ? pod.gpuIndices.join(',') : 'none'
  const shared = pod.gpuIndices.length ? 'shared' : 'exclusive'
  return [
    `[trainer] starting job ${pod.name} in ${pod.namespace}`,
    `[trainer] CUDA_VISIBLE_DEVICES=${gpus} (${shared})`,
    `[trainer] found ${pod.gpuIndices.length} x GPU unit(s)`,
    `[trainer] loading dataset shard 00001`,
    `[trainer] step 1/1000  loss=0.6931  lr=0.0001`,
    `[trainer] step 2/1000  loss=0.6712  lr=0.0001`,
  ]
}

function advancePods() {
  for (const pod of cluster.pods) {
    if (pod.phase !== 'ContainerCreating') continue
    if (cluster.tick - pod.phaseSince < 2) continue
    if (pod.pullFails) {
      pod.phase = 'ImagePullBackOff'
      pod.phaseSince = cluster.tick
      pod.message = 'Back-off pulling image'
      cluster.stats.sawImagePullError = true
      pushEvent(
        'Warning',
        'Failed',
        `pod/${pod.name}`,
        `Failed to pull image "${pod.image}": rpc error: code = Unknown desc = failed to authorize: 401 Unauthorized (hint: imagePullSecrets missing)`,
      )
    } else {
      pod.phase = 'Running'
      pod.phaseSince = cluster.tick
      pod.message = ''
      pod.logs = podLogs(pod)
      pushEvent('Normal', 'Started', `pod/${pod.name}`, `Started container trainer`)
    }
  }
}

export function tick() {
  if (cluster.paused) return
  cluster.tick += 1
  reconcileDeployments()
  schedulePods()
  advancePods()
  reconcileIngresses()
  reconcileCertificates()
}

let timer: number | null = null

export function startClock() {
  if (timer !== null || typeof window === 'undefined') return
  timer = window.setInterval(tick, TICK_MS)
}

export function stopClock() {
  if (timer !== null) {
    window.clearInterval(timer)
    timer = null
  }
}

export function togglePause() {
  cluster.paused = !cluster.paused
}

export function resetCluster() {
  cluster.nodes = freshNodes()
  cluster.pods.splice(0)
  cluster.deployments.splice(0)
  cluster.services.splice(0)
  cluster.quotas.splice(0)
  cluster.netpols.splice(0)
  cluster.ingresses.splice(0)
  cluster.gateways.splice(0)
  cluster.httpRoutes.splice(0)
  cluster.ingressAddress = null
  cluster.issuers.splice(0)
  cluster.certificates.splice(0)
  cluster.tlsSecrets.splice(0)
  cluster.events.splice(0)
  clearExperimentEvidence()
  cluster.namespaces = ['default', 'tenant-a', 'tenant-b']
  cluster.selection = null
  cluster.traffic = null
  cluster.tick = 0
  cluster.paused = false
  cluster.startedAt = Date.now()
  cluster.stats = freshStats()
  uidSeq = 1
  eventSeq = 1
  suffixSeq = 0
  ipSeq = 10
  rrCursor.clear()
}

export function setSelection(sel: Selection) {
  cluster.selection = sel
}

export function phaseTone(phase: PodPhase): string {
  switch (phase) {
    case 'Running':
      return 'ok'
    case 'Pending':
      return 'wait'
    case 'ContainerCreating':
      return 'info'
    case 'ImagePullBackOff':
    case 'CrashLoopBackOff':
      return 'err'
    default:
      return 'muted'
  }
}

export type { KNetworkPolicy, KQuota, KService }
