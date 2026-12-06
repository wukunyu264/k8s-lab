import { toYaml } from '../sim/yaml'
import type { CommandResult } from './client'

const NAME = 'k8slab-web-repair'
const APP = 'k8slab-web-demo'
const WEB_IMAGE = 'nginx:stable'
const REPLICAS = 2
export const BROKEN_SELECTOR = 'k8slab-web-demoo'

export interface ServiceLabTransport {
  command: (command: string) => Promise<CommandResult>
  apply: (yaml: string) => Promise<CommandResult>
}

function serviceManifest(selector: string) {
  return toYaml({
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: NAME },
    spec: { selector: { app: selector }, ports: [{ port: 80, targetPort: 80 }] },
  })
}

const deploymentManifest = toYaml({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: NAME },
  spec: {
    replicas: REPLICAS,
    selector: { matchLabels: { app: APP } },
    template: {
      metadata: { labels: { app: APP } },
      spec: {
        automountServiceAccountToken: false,
        containers: [{
          name: 'web',
          image: WEB_IMAGE,
          ports: [{ containerPort: 80 }],
          readinessProbe: { httpGet: { path: '/', port: 80 } },
          resources: { requests: { cpu: '25m', memory: '16Mi' }, limits: { cpu: '200m', memory: '64Mi' } },
        }],
      },
    },
  },
})

function probeManifest(name: string) {
  return toYaml({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: 90,
      ttlSecondsAfterFinished: 600,
      template: {
        spec: {
          automountServiceAccountToken: false,
          restartPolicy: 'Never',
          containers: [{
            name: 'curl',
            image: WEB_IMAGE,
            command: ['curl'],
            args: [
              '--silent', '--show-error', '--noproxy', '*', '--connect-timeout', '3', '--max-time', '5',
              '--output', '/dev/null', '--write-out', 'HTTP %{http_code}\n', `http://${NAME}/`,
            ],
            resources: { requests: { cpu: '10m', memory: '8Mi' }, limits: { cpu: '100m', memory: '32Mi' } },
          }],
        },
      },
    },
  })
}

function requireOutput(result: CommandResult): string {
  if (!result.ok) throw new Error(result.reason || result.stderr.trim() || result.stdout.trim() || 'kubectl failed')
  return result.stdout
}

async function readJson<T>(transport: ServiceLabTransport, args: string): Promise<T> {
  return JSON.parse(requireOutput(await transport.command(`kubectl get ${args} -o json`))) as T
}

async function poll<T>(read: () => Promise<T>, ready: (state: T) => boolean, message: string, signal?: AbortSignal): Promise<T> {
  const end = Date.now() + 105_000
  do {
    signal?.throwIfAborted()
    const state = await read()
    if (ready(state)) return state
    await new Promise<void>((resolve) => setTimeout(resolve, 1500))
  } while (Date.now() < end)
  throw new Error(message)
}

interface DeploymentStatus {
  metadata: { generation: number }
  spec: { template: { metadata: { labels: { app: string } } } }
  status?: { observedGeneration?: number; availableReplicas?: number }
}

function deploymentReady(deployment: DeploymentStatus): boolean {
  const { status } = deployment
  return status?.observedGeneration === deployment.metadata.generation && (status.availableReplicas ?? 0) >= REPLICAS
}

export async function inspectServiceLab(transport: ServiceLabTransport) {
  const [deployment, service, slices] = await Promise.all([
    readJson<DeploymentStatus>(transport, `deployment ${NAME}`),
    readJson<{ spec: { selector: { app: string } } }>(transport, `service ${NAME}`),
    readJson<{ items: { endpoints?: { conditions?: { ready?: boolean } }[] }[] }>(
      transport, `endpointslices -l kubernetes.io/service-name=${NAME}`,
    ),
  ])
  return {
    podLabel: deployment.spec.template.metadata.labels.app,
    selector: service.spec.selector.app,
    readyReplicas: deployment.status?.availableReplicas ?? 0,
    available: deploymentReady(deployment),
    endpoints: slices.items.flatMap((slice) => slice.endpoints ?? []).filter((endpoint) => endpoint.conditions?.ready === true).length,
  }
}

export async function prepareServiceLab(transport: ServiceLabTransport, signal?: AbortSignal) {
  requireOutput(await transport.apply(`${deploymentManifest}\n---\n${serviceManifest(BROKEN_SELECTOR)}`))
  return poll(() => inspectServiceLab(transport), (state) => state.available && state.endpoints === 0,
    'The Web replicas did not become available with an empty backend list. Check kubectl get pods and kubectl get events.', signal)
}

export function validAppLabel(value: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,61}[A-Za-z0-9])?$/.test(value)
}

export async function updateServiceSelector(transport: ServiceLabTransport, selector: string, signal?: AbortSignal) {
  if (!validAppLabel(selector)) throw new Error('Enter a valid Kubernetes app label.')
  requireOutput(await transport.apply(serviceManifest(selector)))
  return poll(() => inspectServiceLab(transport), (state) =>
    state.selector === selector && (selector === state.podLabel ? state.endpoints >= REPLICAS : state.endpoints === 0),
  'EndpointSlice has not caught up with the selector. Check the Web replicas and inspect again.', signal)
}

export async function probeServiceLab(transport: ServiceLabTransport, signal?: AbortSignal) {
  const snapshot = await inspectServiceLab(transport)
  if (!snapshot.available) throw new Error('Wait for both Web replicas before running the HTTP probe.')

  const suffix = globalThis.crypto.getRandomValues(new Uint32Array(1))[0].toString(36)
  const name = `${NAME}-probe-${Date.now().toString(36)}-${suffix}`
  signal?.throwIfAborted()
  requireOutput(await transport.apply(probeManifest(name)))
  const job = await poll(
    () => readJson<{ status?: { conditions?: { type: string; status: string; message?: string }[] } }>(transport, `job ${name}`),
    (job) => !!job.status?.conditions?.some((condition) => condition.status === 'True' && ['Complete', 'Failed'].includes(condition.type)),
    `The HTTP probe timed out. Check kubectl describe job ${name}.`, signal,
  )
  const logs = requireOutput(await transport.command(`kubectl logs job/${name}`)).trim()
  const httpStatus = logs.match(/\bHTTP (\d{3})\b/)?.[1]
  if (!httpStatus) {
    const message = job.status?.conditions?.find((condition) => condition.type === 'Failed')?.message
    throw new Error([message, logs, `Inspect the probe with kubectl describe job ${name}.`].filter(Boolean).join('\n'))
  }
  return { ...snapshot, job: name, logs, httpStatus, connectionFailed: /curl: \((?:7|28)\)/.test(logs) }
}
