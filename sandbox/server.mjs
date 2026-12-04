/**
 * K8s Lab sandbox proxy.
 *
 * A deliberately tiny, dependency-free bridge between the browser and a *real*
 * Kubernetes cluster (a throwaway kind cluster is the intended target).
 *
 * Security model — read this before changing the allow-list:
 *   · binds to 127.0.0.1 only, so only this machine can reach it
 *   · never spawns a shell: kubectl is executed with an argv array
 *   · every command must pass `validateCommand` (verb allow-list, namespace pinning,
 *     no cluster-scoped resources, no file/exec/port-forward access)
 *   · YAML from the editor is validated (allowed kinds, namespace forced, size cap)
 *   · every call is bounded by a timeout and an output cap
 *   · reset only deletes objects inside the sandbox namespace
 *
 * Start it with:  node sandbox/server.mjs --namespace k8slab --port 8787
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/* -------------------------------------------------------------------------- */
/* configuration                                                              */
/* -------------------------------------------------------------------------- */

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

const NAMESPACE = argValue('--namespace', process.env.K8SLAB_NAMESPACE ?? 'k8slab')
const PORT = Number(argValue('--port', process.env.K8SLAB_PORT ?? '8787'))
const KUBECTL = process.env.K8SLAB_KUBECTL ?? 'kubectl'
const CONTEXT = argValue('--context', process.env.K8SLAB_CONTEXT ?? '')
const TIMEOUT_MS = Number(process.env.K8SLAB_TIMEOUT ?? '20000')
const MAX_OUTPUT = 200_000
const MAX_YAML = 60_000

const ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
])

/* -------------------------------------------------------------------------- */
/* command validation                                                         */
/* -------------------------------------------------------------------------- */

const ALLOWED_VERBS = new Set([
  'get',
  'describe',
  'logs',
  'scale',
  'delete',
  'rollout',
  'set',
  'apply',
  'explain',
  'version',
  'top',
])

const ALLOWED_RESOURCES = new Set([
  'pod',
  'pods',
  'po',
  'deployment',
  'deployments',
  'deploy',
  'replicaset',
  'replicasets',
  'rs',
  'service',
  'services',
  'svc',
  'endpoints',
  'ep',
  'event',
  'events',
  'ev',
  'configmap',
  'configmaps',
  'cm',
  'pvc',
  'persistentvolumeclaim',
  'persistentvolumeclaims',
  'job',
  'jobs',
])

const FORBIDDEN_TOKENS = [
  'system:',
  'clusterrole',
  'clusterrolebinding',
  'kube-system',
  'kube-public',
  'kube-node-lease',
  'node',
  'nodes',
  'no',
  'namespace',
  'namespaces',
  'ns',
  'pv',
  'persistentvolume',
  'secret',
  'secrets',
  'exec',
  'port-forward',
  'proxy',
  'cp',
  'auth',
  'config',
  'cordon',
  'uncordon',
  'drain',
  'taint',
  'label',
  'annotate',
  'patch',
  'replace',
  'edit',
  'run',
  'create',
]

export function tokenize(command) {
  return String(command ?? '')
    .match(/"[^"]*"|'[^']*'|[^\s]+/g)
    ?.map((token) => token.replace(/^['"]|['"]$/g, '')) ?? []
}

/**
 * Returns { ok: true, argv } with the namespace pinned, or { ok: false, reason }.
 */
export function validateCommand(command, namespace = NAMESPACE) {
  const argv = tokenize(command)
  if (!argv.length) return { ok: false, reason: 'empty command' }
  if (argv[0] !== 'kubectl') {
    return { ok: false, reason: 'the sandbox terminal only runs kubectl commands' }
  }
  const verb = argv[1]
  if (!verb || !ALLOWED_VERBS.has(verb)) {
    return { ok: false, reason: `"kubectl ${verb ?? ''}" is not allowed in the sandbox` }
  }

  const lowered = argv.map((token) => token.toLowerCase())
  for (const token of lowered.slice(2)) {
    if (FORBIDDEN_TOKENS.includes(token)) {
      return { ok: false, reason: `"${token}" is not allowed in the sandbox` }
    }
  }

  if (verb === 'apply' || verb === 'set' || verb === 'rollout' || verb === 'scale') {
    // these are allowed, but the resource must be a namespaced one we know about
    const resources = argv.slice(2).filter((token) => !token.startsWith('-') && token.includes('/'))
    if (verb === 'set' || verb === 'rollout') {
      const kind = (argv[3] ?? '').split('/')[0]?.toLowerCase()
      if (kind && !ALLOWED_RESOURCES.has(kind)) {
        return { ok: false, reason: `"${kind}" is not a sandbox resource` }
      }
    }
    if (verb === 'scale' && !resources.length) {
      return { ok: false, reason: 'scale needs a resource like deploy/<name>' }
    }
  }

  // namespace pinning: an explicit other namespace, or -A, is rejected
  const nsIndex = argv.findIndex((token) => token === '-n' || token === '--namespace')
  if (nsIndex >= 0) {
    const value = argv[nsIndex + 1]
    if (value !== namespace) {
      return { ok: false, reason: `the sandbox can only touch namespace "${namespace}"` }
    }
  }
  if (argv.some((token) => token === '-A' || token === '--all-namespaces')) {
    return { ok: false, reason: 'the sandbox never lists across all namespaces' }
  }

  // kubectl apply -f <file> would read files off disk; YAML goes through /api/apply
  if (verb === 'apply' && argv.includes('-f') && argv[argv.indexOf('-f') + 1] !== '-') {
    return { ok: false, reason: 'use the editor panel to apply YAML in the sandbox' }
  }

  const finalArgv = [...argv]
  if (nsIndex < 0 && verb !== 'version' && verb !== 'explain') {
    finalArgv.push('--namespace', namespace)
  }
  return { ok: true, argv: finalArgv }
}

/* -------------------------------------------------------------------------- */
/* manifest validation                                                        */
/* -------------------------------------------------------------------------- */

const ALLOWED_KINDS = new Set(['Pod', 'Deployment', 'ReplicaSet', 'Service', 'ConfigMap', 'Job'])

export function validateManifest(yaml, namespace = NAMESPACE) {
  if (typeof yaml !== 'string' || !yaml.trim()) return { ok: false, reason: 'empty manifest' }
  if (yaml.length > MAX_YAML) return { ok: false, reason: 'manifest is too large' }
  if (yaml.includes('\t')) return { ok: false, reason: 'tabs are not valid YAML indentation' }

  const docs = yaml.split(/^---\s*$/m).filter((doc) => doc.trim())
  if (!docs.length) return { ok: false, reason: 'no documents found' }
  if (docs.length > 10) return { ok: false, reason: 'at most 10 documents per apply' }

  const patched = []
  for (const doc of docs) {
    const kind = doc.match(/^kind:\s*(\S+)/m)?.[1]
    if (!kind) return { ok: false, reason: 'every document needs a kind' }
    if (!ALLOWED_KINDS.has(kind)) {
      return { ok: false, reason: `kind ${kind} is not allowed in the sandbox` }
    }
    const declared = doc.match(/^\s+namespace:\s*(\S+)/m)?.[1]
    if (declared && declared !== namespace) {
      return { ok: false, reason: `documents must live in namespace "${namespace}"` }
    }
    if (/^\s*namespace:/m.test(doc) === false) {
      // inject the namespace right after metadata:
      patched.push(doc.replace(/^metadata:\s*$/m, `metadata:\n  namespace: ${namespace}`))
    } else {
      patched.push(doc)
    }
  }
  return { ok: true, yaml: patched.join('\n---\n') }
}

/* -------------------------------------------------------------------------- */
/* kubectl runner                                                             */
/* -------------------------------------------------------------------------- */

function runKubectl(argv, { input } = {}) {
  return new Promise((resolve) => {
    const args = CONTEXT ? ['--context', CONTEXT, ...argv] : argv
    let child
    try {
      child = spawn(KUBECTL, args, { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      resolve({ ok: false, status: 127, stdout: '', stderr: `cannot start kubectl: ${err.message}` })
      return
    }
    let stdout = ''
    let stderr = ''
    let killed = false
    const timer = setTimeout(() => {
      killed = true
      child.kill('SIGKILL')
    }, TIMEOUT_MS)

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString()
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, status: 127, stdout, stderr: `cannot start kubectl: ${err.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (killed) {
        resolve({ ok: false, status: 124, stdout, stderr: `${stderr}\ncommand timed out after ${TIMEOUT_MS}ms` })
        return
      }
      resolve({ ok: code === 0, status: code ?? 1, stdout, stderr })
    })
    if (input !== undefined) {
      child.stdin.write(input)
      child.stdin.end()
    } else {
      child.stdin.end()
    }
  })
}

/* -------------------------------------------------------------------------- */
/* http plumbing                                                              */
/* -------------------------------------------------------------------------- */

function corsHeaders(origin) {
  const allowed = origin && ALLOWED_ORIGINS.has(origin) ? origin : [...ALLOWED_ORIGINS][0]
  return {
    'access-control-allow-origin': allowed,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'origin',
  }
}

function send(res, status, body, origin) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...corsHeaders(origin),
  })
  res.end(payload)
}

function readBody(req, limit = MAX_YAML * 2) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function handleHealth() {
  const version = await runKubectl(['version', '--client', '--output', 'json'])
  const cluster = await runKubectl(['get', '--raw', '/version'])
  let namespaceReady = false
  let serverVersion = null
  if (cluster.ok) {
    try {
      serverVersion = JSON.parse(cluster.stdout).gitVersion ?? null
    } catch {
      serverVersion = null
    }
    const probe = await runKubectl(['get', 'namespace', NAMESPACE])
    namespaceReady = probe.ok
  }
  return {
    ok: true,
    kubectl: version.ok,
    reachable: cluster.ok,
    namespace: NAMESPACE,
    namespaceReady,
    serverVersion,
    context: CONTEXT || null,
    error: cluster.ok ? null : (cluster.stderr || version.stderr || '').trim().slice(0, 400),
  }
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin))
    res.end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  try {
    if (url.pathname === '/api/health' && req.method === 'GET') {
      send(res, 200, await handleHealth(), origin)
      return
    }

    if (url.pathname === '/api/exec' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req))
      const verdict = validateCommand(body.command, NAMESPACE)
      if (!verdict.ok) {
        send(res, 403, { ok: false, blocked: true, reason: verdict.reason, stdout: '', stderr: '' }, origin)
        return
      }
      const result = await runKubectl(verdict.argv.slice(1))
      send(res, 200, { ...result, command: verdict.argv.join(' ') }, origin)
      return
    }

    if (url.pathname === '/api/apply' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req))
      const verdict = validateManifest(body.yaml, NAMESPACE)
      if (!verdict.ok) {
        send(res, 400, { ok: false, blocked: true, reason: verdict.reason, stdout: '', stderr: '' }, origin)
        return
      }
      const result = await runKubectl(['apply', '-f', '-'], { input: verdict.yaml })
      send(res, 200, result, origin)
      return
    }

    if (url.pathname === '/api/reset' && req.method === 'POST') {
      const result = await runKubectl([
        'delete',
        'all,pvc,configmap',
        '--all',
        '--namespace',
        NAMESPACE,
        '--ignore-not-found=true',
      ])
      send(res, 200, result, origin)
      return
    }

    send(res, 404, { ok: false, reason: 'unknown endpoint' }, origin)
  } catch (err) {
    send(res, 500, { ok: false, reason: err.message }, origin)
  }
})

const isMain = !!process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`K8s Lab sandbox proxy listening on http://127.0.0.1:${PORT}`)
    console.log(`namespace: ${NAMESPACE}   kubectl: ${KUBECTL}${CONTEXT ? `   context: ${CONTEXT}` : ''}`)
    console.log('run `node sandbox/check.mjs` to verify the cluster connection')
  })
}

export { server, NAMESPACE }
