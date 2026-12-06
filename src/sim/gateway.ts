import type { ApplyResult } from './cluster'
import { cluster, curlService, findService, recordObservation } from './cluster'
import { GATEWAY_CLASS, GATEWAY_HOST } from './manifests'
import type { KGateway, KHttpRoute, KPod } from './types'

function validPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535
}

function applyResult(text: string, ok: boolean): ApplyResult {
  return { ok, lines: [{ text, kind: ok ? 'ok' : 'err' }] }
}

export function findGateway(name: string, namespace = 'default') {
  return cluster.gateways.find((gateway) => gateway.name === name && gateway.namespace === namespace)
}

export function findHttpRoute(name: string, namespace = 'default') {
  return cluster.httpRoutes.find((route) => route.name === name && route.namespace === namespace)
}

export function applyGateway(doc: Record<string, any>): ApplyResult {
  const { name, namespace = 'default' } = doc.metadata ?? {}
  const className = doc.spec?.gatewayClassName
  const listener = doc.spec?.listeners?.[0]
  if (typeof name !== 'string' || typeof className !== 'string' || doc.spec?.listeners?.length !== 1 ||
      listener?.protocol !== 'HTTP' || typeof listener.name !== 'string' || !validPort(listener.port) ||
      listener.hostname || (listener.allowedRoutes?.namespaces?.from ?? 'Same') !== 'Same') {
    return applyResult('error: the simulator supports one HTTP listener for routes in the same namespace', false)
  }
  const gateway: KGateway = { name, namespace, className, listener: listener.name, port: listener.port }
  const existing = findGateway(name, namespace)
  if (existing) Object.assign(existing, gateway)
  else cluster.gateways.push(gateway)
  return applyResult(`gateway.gateway.networking.k8s.io/${name} ${existing ? 'configured' : 'created'}`, true)
}

export function applyHttpRoute(doc: Record<string, any>): ApplyResult {
  const { name, namespace = 'default' } = doc.metadata ?? {}
  const { parentRefs, rules, hostnames = [] } = doc.spec ?? {}
  const parent = parentRefs?.[0]
  const rule = rules?.[0]
  const match = rule?.matches?.[0]
  const backend = rule?.backendRefs?.[0]
  const path = match?.path?.value ?? '/'
  const pathType = match?.path?.type ?? 'PathPrefix'
  if (typeof name !== 'string' || parentRefs?.length !== 1 || typeof parent?.name !== 'string' || parent.port !== undefined ||
      (parent.namespace ?? namespace) !== namespace || (parent.kind ?? 'Gateway') !== 'Gateway' ||
      (parent.group ?? 'gateway.networking.k8s.io') !== 'gateway.networking.k8s.io' ||
      rules?.length !== 1 || (rule.matches?.length ?? 0) > 1 || rule.backendRefs?.length !== 1 ||
      rule.filters?.length || match?.headers?.length || match?.queryParams?.length || match?.method ||
      typeof path !== 'string' || !path.startsWith('/') || !['Exact', 'PathPrefix'].includes(pathType) ||
      typeof backend?.name !== 'string' || !validPort(backend.port) || (backend.weight !== undefined && backend.weight !== 1) ||
      (backend.namespace ?? namespace) !== namespace || (backend.kind ?? 'Service') !== 'Service' || (backend.group ?? '') !== '' ||
      !Array.isArray(hostnames) || hostnames.some((host) => typeof host !== 'string' || host.includes('*'))) {
    return applyResult('error: the simulator supports one Gateway parent, path match and Service backend in the same namespace', false)
  }
  const existing = findHttpRoute(name, namespace)
  const route: KHttpRoute = {
    name, namespace, parent: parent.name, sectionName: parent.sectionName,
    hostnames: hostnames.map((host: string) => host.toLowerCase()), path, exact: pathType === 'Exact',
    backend: backend.name, port: backend.port, revision: (existing?.revision ?? 0) + 1,
  }
  if (existing) Object.assign(existing, route)
  else cluster.httpRoutes.push(route)
  return applyResult(`httproute.gateway.networking.k8s.io/${name} ${existing ? 'configured' : 'created'}`, true)
}

export function httpRouteStatus(route: KHttpRoute) {
  const gateway = findGateway(route.parent, route.namespace)
  const service = findService(route.backend, route.namespace)
  return {
    accepted: !!gateway && gateway.className === GATEWAY_CLASS && (!route.sectionName || route.sectionName === gateway.listener),
    refsResolved: !!service && service.port === route.port,
  }
}

function matchPath(route: KHttpRoute, path: string) {
  if (route.exact) return route.path === path
  const prefix = route.path.replace(/\/+$/, '')
  return path === prefix || path.startsWith(`${prefix}/`)
}

export function curlGateway(from: KPod, url: URL, chapter?: string) {
  const host = url.hostname
  const path = url.pathname
  const candidates = cluster.httpRoutes.filter((route) => route.hostnames.includes(host))
  if (host !== GATEWAY_HOST && !candidates.length) return undefined
  const port = Number(url.port || 80)
  const route = [...candidates, ...cluster.httpRoutes.filter((entry) => !entry.hostnames.length)]
    .filter((entry) => httpRouteStatus(entry).accepted && findGateway(entry.parent, entry.namespace)?.port === port && matchPath(entry, path))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.path.length - a.path.length)[0]
  if (!route) return { status: 404, reason: 'no attached HTTPRoute matches the host and path' }
  const status = httpRouteStatus(route)
  let response: { status: number; reason: string; pod?: string }
  if (!status.refsResolved) {
    response = { status: 500, reason: `ResolvedRefs=False: Service ${route.namespace}/${route.backend}:${route.port} was not found` }
  } else {
    const backend = curlService(from, `${route.backend}.${route.namespace}`)
    response = backend.ok
      ? { status: 200, reason: `${host}${path} → Gateway ${route.parent} → HTTPRoute ${route.name} → Service ${route.backend}`, pod: backend.targetPod?.name }
      : { status: 503, reason: backend.reason }
  }
  recordObservation(chapter, {
    kind: 'gateway-request', route: route.name, namespace: route.namespace, revision: route.revision,
    host, path, status: response.status, backend: route.backend,
  })
  return response
}
