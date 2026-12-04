#!/usr/bin/env node
/**
 * Verifies that a real cluster is reachable and prepares the sandbox namespace.
 *
 *   node sandbox/check.mjs            # uses the current kubectl context
 *   node sandbox/check.mjs --context kind-k8slab
 *
 * It only reads cluster information and creates the sandbox namespace if it is
 * missing — it never touches anything else.
 */
import { spawnSync } from 'node:child_process'

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

const NAMESPACE = argValue('--namespace', process.env.K8SLAB_NAMESPACE ?? 'k8slab')
const CONTEXT = argValue('--context', process.env.K8SLAB_CONTEXT ?? '')

function kubectl(args, input) {
  const full = CONTEXT ? ['--context', CONTEXT, ...args] : args
  const res = spawnSync('kubectl', full, { encoding: 'utf8', input })
  return { ok: res.status === 0, out: (res.stdout ?? '').trim(), err: (res.stderr ?? '').trim() }
}

const lines = []
let failed = false

const version = kubectl(['version', '--client', '--output', 'json'])
if (!version.ok) {
  lines.push('✗ kubectl is not installed (or not on PATH)')
  lines.push('  install it: https://kubernetes.io/docs/tasks/tools/')
  failed = true
} else {
  try {
    const parsed = JSON.parse(version.out)
    lines.push(`✓ kubectl ${parsed.clientVersion?.gitVersion ?? '(unknown version)'}`)
  } catch {
    lines.push('✓ kubectl found')
  }
}

if (!failed) {
  const cluster = kubectl(['get', '--raw', '/version'])
  if (!cluster.ok) {
    lines.push('✗ no cluster reachable from the current context')
    lines.push(`  ${cluster.err.split('\n')[0] ?? ''}`)
    lines.push('  create one with: kind create cluster --name k8slab --config sandbox/kind-cluster.yaml')
    failed = true
  } else {
    try {
      lines.push(`✓ cluster ${JSON.parse(cluster.out).gitVersion ?? '(unknown)'}`)
    } catch {
      lines.push('✓ cluster reachable')
    }
  }
}

if (!failed) {
  const context = kubectl(['config', 'current-context'])
  if (context.ok) lines.push(`✓ context ${context.out}`)

  const nodes = kubectl(['get', 'nodes', '-o', 'name'])
  if (nodes.ok) {
    lines.push(`✓ ${nodes.out.split('\n').filter(Boolean).length} node(s) ready`)
  }

  const ns = kubectl(['get', 'namespace', NAMESPACE])
  if (ns.ok) {
    lines.push(`✓ namespace ${NAMESPACE} exists`)
  } else {
    const created = kubectl(['create', 'namespace', NAMESPACE])
    lines.push(created.ok ? `✓ namespace ${NAMESPACE} created` : `✗ could not create namespace: ${created.err}`)
    if (!created.ok) failed = true
  }
}

console.log(lines.join('\n'))
if (failed) {
  console.log('\nsandbox is NOT ready — fix the ✗ items above and try again')
  process.exit(1)
}
console.log('\nsandbox is ready. Start the proxy with:  node sandbox/server.mjs')
