import assert from 'node:assert/strict'
import { createServer } from 'vite'

const url = new URL(process.env.K8SLAB_SANDBOX_URL ?? 'http://127.0.0.1:8787')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
  throw new Error('K8SLAB_SANDBOX_URL must point at a local sandbox proxy.')
}

async function request(path, body) {
  const response = await fetch(new URL(path, url), {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  })
  return response.json()
}

const health = await request('/api/health').catch((cause) => {
  throw new Error('Start the local sandbox proxy with an explicit kind context before running this check.', { cause })
})
assert.ok(health.reachable && health.namespaceReady && health.context?.startsWith('kind-'),
  'The proxy needs a reachable kind context and a ready sandbox namespace.')

const transport = {
  command: (command) => request('/api/exec', { command }),
  apply: (yaml) => request('/api/apply', { yaml }),
}

const loader = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false } })
try {
  const { prepareServiceLab, updateServiceSelector, probeServiceLab } = await loader.ssrLoadModule('/src/sandbox/serviceLab.ts')
  const initial = await prepareServiceLab(transport)
  assert.equal(initial.readyReplicas, 2)
  assert.equal(initial.endpoints, 0)
  const before = await probeServiceLab(transport)
  assert.equal(before.httpStatus, '000')
  assert.equal(before.connectionFailed, true)
  console.log('Observed 0 ready endpoints and a failed in-cluster connection.')

  const repaired = await updateServiceSelector(transport, initial.podLabel)
  assert.equal(repaired.endpoints, 2)
  const after = await probeServiceLab(transport)
  assert.equal(after.httpStatus, '200')
  console.log('Observed 2 ready endpoints and HTTP 200 after repairing the Service selector.')
} finally {
  await loader.close()
}
