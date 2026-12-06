export type PodPhase =
  | 'Pending'
  | 'ContainerCreating'
  | 'Running'
  | 'ImagePullBackOff'
  | 'CrashLoopBackOff'
  | 'Completed'

/** How a node advertises its cards: one whole card, MIG slices, or time-sliced sharing. */
export type GpuMode = 'whole' | 'mig' | 'shared'

export interface ApiTaint {
  key: string
  value?: string
  effect: 'NoSchedule' | 'NoExecute'
}

export interface ApiToleration {
  key: string
  operator?: 'Equal' | 'Exists'
  value?: string
  effect?: string
}

export interface ResourceReq {
  cpu: number
  memGi: number
  gpu: number
  /** extended resource name, e.g. nvidia.com/gpu or nvidia.com/mig-1g.5gb */
  gpuResource: string | null
}

export interface ResourceLimits {
  cpu: number
  memGi: number
  gpu: number
}

export interface KNode {
  name: string
  /** allocatable CPU cores */
  cpu: number
  /** allocatable memory in Gi */
  memGi: number
  /** number of physical GPU cards */
  gpu: number
  gpuMode: GpuMode
  /** shareable units per physical card: 1 = whole, 7 = MIG 1g.5gb, N = time slicing */
  slicesPerCard: number
  labels: Record<string, string>
  roles: string[]
  ready: boolean
  taints: ApiTaint[]
  /** pod uid occupying each GPU unit (length = gpu * slicesPerCard) */
  gpuOwner: (string | null)[]
}

export interface DeploymentRevision {
  revision: number
  image: string
  req: ResourceReq
  limits: ResourceLimits | null
  pullFails: boolean
  cause: string
  createdAt: number
}

export interface KPod {
  uid: string
  name: string
  namespace: string
  image: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  req: ResourceReq
  limits: ResourceLimits | null
  phase: PodPhase
  node: string | null
  gpuIndices: number[]
  owner: string | null
  createdAt: number
  /** tick index when the current phase started */
  phaseSince: number
  restarts: number
  message: string
  labels: Record<string, string>
  port: number | null
  logs: string[]
  /** simulated: the image cannot be pulled */
  pullFails: boolean
  /** deployment revision this pod was created from (0 for bare pods) */
  revision: number
  nodeSelector?: Record<string, string>
  tolerations?: ApiToleration[]
}

export interface KDeployment {
  name: string
  namespace: string
  replicas: number
  image: string
  req: ResourceReq
  limits: ResourceLimits | null
  port: number | null
  createdAt: number
  labels: Record<string, string>
  nodeSelector?: Record<string, string>
  tolerations?: ApiToleration[]
  /** current desired revision */
  revision: number
  history: DeploymentRevision[]
  strategy: { maxSurge: number; maxUnavailable: number }
  pullFails: boolean
  /** last reason the replica set could not create a pod (e.g. quota) */
  lastError: string
}

export type ServiceType = 'ClusterIP' | 'NodePort' | 'LoadBalancer'

export interface KService {
  uid: string
  name: string
  namespace: string
  selector: Record<string, string>
  port: number
  targetPort: number
  type: ServiceType
  clusterIP: string
  externalIP: string | null
  createdAt: number
}

export interface KIngressClass {
  name: string
  controller: string
}

export interface KGateway {
  name: string
  namespace: string
  className: string
  listener: string
  port: number
}

export interface KHttpRoute {
  name: string
  namespace: string
  parent: string
  sectionName?: string
  hostnames: string[]
  path: string
  exact: boolean
  backend: string
  port: number
  revision: number
}

export interface KIngressPath {
  path: string
  pathType: 'Prefix' | 'Exact'
  serviceName: string
  servicePort: number
}

export interface KIngressRule {
  host: string
  paths: KIngressPath[]
}

export interface KIngress {
  uid: string
  name: string
  namespace: string
  className: string
  rules: KIngressRule[]
  tls: { hosts: string[]; secretName: string } | null
  /** the SLB address handed out by the cloud, null while provisioning */
  address: string | null
  createdAt: number
  /** tick at which the object appeared — provisioning is measured in ticks so it is deterministic */
  createdTick: number
  lastError: string
}

export type CertPhase = 'Issuing' | 'Ready' | 'Renewing' | 'Failed'

export interface KIssuer {
  name: string
  kind: 'Issuer' | 'ClusterIssuer'
  namespace: string
  type: 'ACME' | 'CA' | 'SelfSigned'
  server: string
  challenge: 'HTTP-01' | 'DNS-01'
  createdAt: number
}

export interface KCertificate {
  uid: string
  name: string
  namespace: string
  secretName: string
  issuerName: string
  issuerKind: 'Issuer' | 'ClusterIssuer'
  dnsNames: string[]
  phase: CertPhase
  message: string
  notBefore: number
  notAfter: number
  renewals: number
  createdAt: number
  phaseSinceTick: number
}

export interface KTlsSecret {
  name: string
  namespace: string
  hosts: string[]
  notBefore: number
  notAfter: number
  createdAt: number
}

export interface KQuota {
  name: string
  namespace: string
  hard: {
    cpu?: number
    memGi?: number
    gpu?: number
    pods?: number
  }
}

export interface KNetworkPolicy {
  name: string
  namespace: string
  podSelector: Record<string, string>
  allowFrom: string[]
  createdAt: number
}

export interface KEvent {
  id: number
  tick: number
  at: number
  type: 'Normal' | 'Warning'
  reason: string
  object: string
  message: string
}

export interface ResourceAction {
  action: 'apply' | 'scale' | 'image' | 'label' | 'taint'
  resource: string
  name: string
  namespace: string
  value?: string | number
}

export type ExperimentObservation =
  | ({ kind: 'resource-action' } & ResourceAction)
  | { kind: 'gateway-inspection'; route: string; namespace: string; accepted: boolean; refsResolved: boolean }
  | { kind: 'gateway-request'; route: string; namespace: string; revision: number; host: string; path: string; status: number; backend: string }
  | { kind: 'node-list'; labels: boolean }
  | { kind: 'node-description'; gpuPodUids: string[]; name?: string; gpuResource?: string }
  | { kind: 'pod-description'; name: string; namespace: string; phase: PodPhase; message?: string }
  | { kind: 'pod-deletion'; name: string; namespace: string; owner: string | null; phase: PodPhase }
  | { kind: 'deployment-deletion'; name: string; namespace: string }
  | { kind: 'rollout-undo'; name: string; namespace: string; createdAt: number; revision: number }
  | { kind: 'certificate-expiry'; uid: string; renewals: number }
  | { kind: 'policy-list'; resource: 'quota' | 'netpol' }
  | { kind: 'service-policy'; name: string; namespace: string; from: string; outcome: 'open' | 'denied' | 'allowed' }
  | { kind: 'ingress-request'; scheme: 'http' | 'https'; host: string; path: string; status: number; hostMismatch: boolean }

export interface KStats {
  commandsRun: number
  podDeletes: number
  deploymentDeletes: number
  barePodDeleted: boolean
  ownedPodDeleted: boolean
  sawUnschedulable: boolean
  sawImagePullError: boolean
  sawGpuSaturated: boolean
  sawBarePodVanish: boolean
  sawSelfHeal: boolean
  describedNode: boolean
  quotaRejected: boolean
  execCount: number
  networkBlocked: boolean
  networkAllowed: boolean
  networkAllowedWithPolicy: boolean
  sawMigMismatch: boolean
  editorApplies: number
  serviceRequests: number
  rolledBack: boolean
  rolloutStallObserved: boolean
  ingressRequests: number
  ingressHttpsRequests: number
  ingressServed: boolean
  httpsServed: boolean
  sawIngress404: boolean
  sawIngress503: boolean
  sawIngressPending: boolean
  sawTlsHandshakeError: boolean
  sawCertHostMismatch: boolean
  certIssued: boolean
  certRenewed: boolean
  sawIssuerMissing: boolean
}

export type Selection =
  | { kind: 'pod'; name: string; namespace: string }
  | { kind: 'node'; name: string }
  | { kind: 'deployment'; name: string; namespace: string }
  | { kind: 'service'; name: string; namespace: string }
  | { kind: 'ingress'; name: string; namespace: string }
  | { kind: 'certificate'; name: string; namespace: string }
  | null

export interface TermLine {
  text: string
  kind?: 'out' | 'err' | 'ok' | 'warn' | 'muted' | 'heading'
}
