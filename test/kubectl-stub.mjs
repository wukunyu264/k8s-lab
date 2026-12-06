import childProcess from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'

const stub = fileURLToPath(import.meta.url)

if (process.argv[1] === stub) {
  const args = process.argv.slice(2)
  if (args[0] === '--context') args.splice(0, 2)
  const command = args.join(' ')
  const statePath = process.env.K8SLAB_TEST_SERVICE_STATE
  const state = statePath && existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8'))
    : { selector: '', probes: {} }
  const workload = 'k8slab-web-repair'
  const label = 'k8slab-web-demo'
  const available = state.selector === label
  if (command.startsWith('version --client')) {
    console.log(JSON.stringify({ clientVersion: { gitVersion: 'v1.31.0-stub' } }))
  } else if (command === 'get --raw /version') {
    console.log(JSON.stringify({ gitVersion: 'v1.31.2-stub' }))
  } else if (command === 'get namespace k8slab') {
    console.log('k8slab')
  } else if (args.includes('fail-me')) {
    console.error('simulated failure')
    process.exitCode = 1
  } else if (command.startsWith('apply -f -')) {
    let yaml = ''
    for await (const chunk of process.stdin) yaml += chunk
    if (statePath && yaml.includes(`name: ${workload}`)) {
      const probe = yaml.match(/kind: Job\s+metadata:\s+namespace: k8slab\s+name: (\S+)/)?.[1]
      if (probe) {
        state.probes[probe] = available
      } else {
        const app = yaml.match(/kind: Service[\s\S]*?selector:\s+app: (\S+)/)?.[1]
        if (app) state.selector = app
      }
      writeFileSync(statePath, JSON.stringify(state))
    }
    console.log('deployment.apps/web created')
  } else if (statePath && command.startsWith(`get deployment ${workload} `)) {
    console.log(JSON.stringify({
      metadata: { generation: 1 },
      spec: { template: { metadata: { labels: { app: label } } } },
      status: { observedGeneration: 1, availableReplicas: 2 },
    }))
  } else if (statePath && command.startsWith(`get service ${workload} `)) {
    console.log(JSON.stringify({ spec: { selector: { app: state.selector } } }))
  } else if (statePath && command.startsWith(`get endpointslices -l kubernetes.io/service-name=${workload} `)) {
    const endpoints = available ? [{ conditions: { ready: true } }, { conditions: { ready: true } }] : []
    console.log(JSON.stringify({ items: [{ endpoints }] }))
  } else if (statePath && command.startsWith(`get job ${workload}-probe-`)) {
    const type = state.probes[args[2]] ? 'Complete' : 'Failed'
    console.log(JSON.stringify({ status: { conditions: [{ type, status: 'True' }] } }))
  } else if (statePath && command.startsWith(`logs job/${workload}-probe-`)) {
    console.log(state.probes[args[1].slice(4)] ? 'HTTP 200' : 'curl: (7) Failed to connect\nHTTP 000')
  } else {
    console.log('STUB', command)
  }
} else {
  // Only the proxy tests preload this module. All other child processes use normal spawn.
  const spawn = childProcess.spawn
  process.env.K8SLAB_KUBECTL = stub
  childProcess.spawn = (file, args, options) => file === stub
    ? spawn(process.execPath, [stub, ...args], options)
    : spawn(file, args, options)
  syncBuiltinESMExports()
}
