/**
 * Tests for the sandbox proxy.
 *
 * The proxy is exercised against a stub `kubectl` binary, so the whole security
 * surface (allow-list, namespace pinning, YAML validation, reset scope) is
 * verified without needing Docker or a real cluster. Only the last mile —
 * talking to an actual API server — requires a real cluster and is covered by
 * `node sandbox/check.mjs`.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const failures = []
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`  ok   ${name}`))
    .catch((err) => {
      failures.push(name)
      console.error(`  FAIL ${name}\n       ${err.message}`)
    })
}

/* -------------------------------------------------------------------------- */
/* stub kubectl                                                               */
/* -------------------------------------------------------------------------- */

const dir = mkdtempSync(join(tmpdir(), 'k8slab-stub-'))
const stubPath = join(dir, 'kubectl')
writeFileSync(
  stubPath,
  `#!/bin/sh
case "$*" in
  *"version --client"*) echo '{"clientVersion":{"gitVersion":"v1.31.0-stub"}}'; exit 0 ;;
  *"--raw /version"*)   echo '{"gitVersion":"v1.31.2-stub"}'; exit 0 ;;
  *"current-context"*)  echo 'kind-k8slab'; exit 0 ;;
  *"get namespace k8slab"*) echo 'k8slab'; exit 0 ;;
  *"fail-me"*)          echo 'simulated failure' >&2; exit 1 ;;
  *"apply -f -"*)       echo 'deployment.apps/web created'; exit 0 ;;
  *) echo "STUB $*"; exit 0 ;;
esac
`,
)
chmodSync(stubPath, 0o755)

process.env.K8SLAB_KUBECTL = stubPath
process.env.K8SLAB_NAMESPACE = 'k8slab'

const { validateCommand, validateManifest, server, NAMESPACE } = await import('../sandbox/server.mjs')

/* -------------------------------------------------------------------------- */
console.log('\n[1] command allow-list')

await check('a read-only command is accepted and pinned to the namespace', () => {
  const res = validateCommand('kubectl get pods')
  assert.equal(res.ok, true)
  assert.equal(res.argv.join(' '), 'kubectl get pods --namespace k8slab')
})

await check('an explicit matching namespace is kept as-is', () => {
  const res = validateCommand('kubectl get pods -n k8slab')
  assert.equal(res.ok, true)
  assert.equal(res.argv.join(' '), 'kubectl get pods -n k8slab')
})

await check('another namespace is rejected', () => {
  const res = validateCommand('kubectl get pods -n default')
  assert.equal(res.ok, false)
  assert.match(res.reason, /k8slab/)
  const system = validateCommand('kubectl get pods -n kube-system')
  assert.equal(system.ok, false)
})

await check('--all-namespaces is rejected', () => {
  assert.equal(validateCommand('kubectl get pods -A').ok, false)
})

await check('non-kubectl commands are rejected', () => {
  assert.equal(validateCommand('rm -rf /').ok, false)
  assert.equal(validateCommand('sh -c "ls"').ok, false)
})

await check('cluster-scoped and dangerous verbs are rejected', () => {
  for (const cmd of [
    'kubectl delete node gpu-node-01',
    'kubectl get nodes',
    'kubectl drain node1',
    'kubectl exec deploy/web -- sh',
    'kubectl port-forward svc/web 8080:80',
    'kubectl create namespace other',
    'kubectl apply -f /etc/passwd',
    'kubectl delete secret db-password',
  ]) {
    const res = validateCommand(cmd)
    assert.equal(res.ok, false, cmd)
  }
})

await check('scaling and rollout are allowed for namespaced workloads', () => {
  for (const cmd of [
    'kubectl scale deploy/web --replicas=2',
    'kubectl rollout undo deploy/web',
    'kubectl describe deploy/web',
    'kubectl get events',
    'kubectl logs deploy/web',
  ]) {
    assert.equal(validateCommand(cmd).ok, true, cmd)
  }
})

/* -------------------------------------------------------------------------- */
console.log('\n[2] manifest validation')

await check('a pod without a namespace gets the sandbox namespace injected', () => {
  const res = validateManifest('apiVersion: v1\nkind: Pod\nmetadata:\n  name: x\nspec:\n  containers:\n    - name: c\n      image: busybox\n')
  assert.equal(res.ok, true)
  assert.match(res.yaml, /namespace: k8slab/)
})

await check('a manifest for another namespace is rejected', () => {
  const res = validateManifest('apiVersion: v1\nkind: Pod\nmetadata:\n  name: x\n  namespace: default\n')
  assert.equal(res.ok, false)
  assert.match(res.reason, /namespace/)
})

await check('cluster-scoped kinds are rejected', () => {
  for (const kind of ['Namespace', 'Node', 'ClusterRole', 'PersistentVolume', 'CustomResourceDefinition']) {
    const res = validateManifest(`apiVersion: v1\nkind: ${kind}\nmetadata:\n  name: x\n`)
    assert.equal(res.ok, false, kind)
  }
})

await check('tabs and oversized payloads are rejected', () => {
  assert.equal(validateManifest('kind: Pod\n\tname: x').ok, false)
  assert.equal(validateManifest('kind: Pod\nmetadata:\n  name: ' + 'x'.repeat(70_000)).ok, false)
})

/* -------------------------------------------------------------------------- */
console.log('\n[3] http surface')

let base = ''
let httpServer
await new Promise((resolve) => {
  httpServer = server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${httpServer.address().port}`
    resolve()
  })
})

const post = async (path, body) => {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}

await check('health reports the cluster through the stub', async () => {
  const res = await fetch(`${base}/api/health`)
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.kubectl, true)
  assert.equal(body.reachable, true)
  assert.equal(body.namespace, NAMESPACE)
  assert.equal(body.serverVersion, 'v1.31.2-stub')
})

await check('an allowed command runs and returns stdout', async () => {
  const res = await post('/api/exec', { command: 'kubectl get pods' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.match(res.body.stdout, /STUB get pods --namespace k8slab/)
})

await check('a blocked command returns 403 with a reason', async () => {
  const res = await post('/api/exec', { command: 'kubectl delete node gpu-node-01' })
  assert.equal(res.status, 403)
  assert.equal(res.body.blocked, true)
  assert.match(res.body.reason, /not allowed/)
})

await check('a failing kubectl call is reported, not thrown', async () => {
  const res = await post('/api/exec', { command: 'kubectl get pods fail-me' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, false)
  assert.match(res.body.stderr, /simulated failure/)
})

await check('apply validates the manifest', async () => {
  const bad = await post('/api/apply', { yaml: 'kind: Namespace\nmetadata:\n  name: x\n' })
  assert.equal(bad.status, 400)
  const good = await post('/api/apply', {
    yaml: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 1\n',
  })
  assert.equal(good.status, 200)
  assert.equal(good.body.ok, true)
})

await check('reset stays inside the sandbox namespace', async () => {
  const res = await post('/api/reset', {})
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.match(res.body.stdout, /delete all,pvc,configmap --all --namespace k8slab/)
})

await check('unknown endpoints return 404', async () => {
  const res = await fetch(`${base}/api/nope`)
  assert.equal(res.status, 404)
})

httpServer.close()
console.log('')
if (failures.length) {
  console.error(`${failures.length} sandbox check(s) failed\n`)
  process.exit(1)
}
console.log('all sandbox checks passed\n')
