/* eslint-disable no-console */
import assert from 'node:assert/strict'
import {
  applyFile,
  cluster,
  curlService,
  deletePod,
  endpointsOf,
  findDeployment,
  findPod,
  findQuota,
  findService,
  gpuCapacity,
  gpuResourceOf,
  labelNode,
  nodeUsage,
  podsOfDeployment,
  quotaUsage,
  resetCluster,
  restoreCluster,
  rolloutState,
  rolloutUndo,
  setDeploymentImage,
  snapshotCluster,
  runningOfDeployment,
  scaleDeployment,
  taintNode,
  tick,
} from '../src/sim/cluster'
import { exec } from '../src/sim/kubectl'
import {
  certificateRenewAt,
  checkTls,
  cluster as clusterState,
  curlViaIngress,
  findCertificate,
  findIngress,
  findIssuer,
  findTlsSecret,
  hostMatches,
  simulateCertificateExpiry,
} from '../src/sim/cluster'
import { highlightYaml, toYaml } from '../src/sim/yaml'
import { parseYaml, parseYamlDocs, YamlParseError, validateDocs } from '../src/sim/yamlParse'
import { MANIFESTS, manifestYaml } from '../src/sim/manifests'
import { applyEditorYaml, editorError, setEditorYaml } from '../src/sim/editorStore'
import { chapters } from '../src/content'
import {
  chapterLocation, learningTarget, markExperiment, markExperimentVisited, markQuizAnswer, markQuizDone,
  markVisited, missedQuestions, progress, quizResult, resetProgress,
} from '../src/composables/useProgress'

function run(cmd: string, chapter?: string) {
  return exec(cmd, chapter).lines.map((l) => l.text)
}

function advance(n = 6) {
  for (let i = 0; i < n; i++) tick()
}

let failures = 0
function check(name: string, fn: () => void) {
  try {
    fn()
    console.log(`  ok   ${name}`)
  } catch (err) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${(err as Error).message}`)
  }
}

/* -------------------------------------------------------------------------- */
console.log('\n[1] yaml parser')

check('parses a multi-document manifest from the sample files', () => {
  const file = MANIFESTS.find((m) => m.path === 'tenant-a-app.yaml')!
  const docs = parseYamlDocs(manifestYaml(file))
  assert.equal(docs.length, 2)
  assert.equal(docs[0].kind, 'Deployment')
  assert.equal(docs[1].kind, 'Service')
  assert.equal(docs[1].spec.selector.app, 'tenant-a-web')
  assert.equal(docs[1].spec.ports[0].targetPort, 8080)
  assert.equal(docs[0].spec.template.spec.containers[0].resources.limits['nvidia.com/gpu'], 1)
})

check('every sample manifest round-trips through the parser', () => {
  for (const file of MANIFESTS) {
    const docs = parseYamlDocs(manifestYaml(file))
    assert.equal(docs.length, file.docs.length, file.path)
    assert.deepEqual(
      docs.map((d) => d.metadata.name),
      file.docs.map((d) => d.metadata.name),
      file.path,
    )
    assert.equal(validateDocs(docs), null, file.path)
  }
})

check('handles block sequences, nesting, quotes and comments', () => {
  const doc = parseYaml(`# leading comment
kind: Pod
metadata:
  name: demo
  labels:
    app: demo   # trailing comment
spec:
  tolerations:
    - key: dedicated
      operator: Equal
      value: "tenant-b"
  containers:
    - name: app
      image: registry.local/x:1.0
`)
  assert.equal(doc.metadata.labels.app, 'demo')
  assert.equal(doc.spec.tolerations[0].value, 'tenant-b')
  assert.equal(doc.spec.containers[0].image, 'registry.local/x:1.0')
})

check('handles flow collections', () => {
  const doc = parseYaml(`kind: NetworkPolicy
metadata:
  name: np
spec:
  podSelector: {matchLabels: {app: web}}
  ingress:
    - from: [{namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: tenant-b}}}]
`)
  assert.equal(doc.spec.podSelector.matchLabels.app, 'web')
  assert.equal(doc.spec.ingress[0].from[0].namespaceSelector.matchLabels['kubernetes.io/metadata.name'], 'tenant-b')
})

check('reports a line number for broken indentation', () => {
  let error: unknown
  try {
    parseYaml(`kind: Pod
metadata:
  name: x
   bad: indent
`)
  } catch (err) {
    error = err
  }
  assert.ok(error instanceof YamlParseError)
  assert.equal((error as YamlParseError).line, 4)
})

check('rejects a document with no kind', () => {
  const docs = parseYamlDocs('metadata:\n  name: x\n')
  assert.match(validateDocs(docs) ?? '', /missing "kind"/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[2] services and endpoints')

const serviceChapter = chapters.find((chapter) => chapter.slug === 'service')!

check('resume prefers the latest unfinished chapter and its last active experiment', () => {
  resetProgress()
  const podChapter = chapters[0]
  markVisited(podChapter.slug)
  markExperiment(podChapter.slug, podChapter.experiments[0].id)
  progress.chapters[podChapter.slug].lastVisited = 1
  markVisited(serviceChapter.slug)
  markExperimentVisited(serviceChapter.slug, 'repair-service')
  assert.equal(learningTarget(chapters), serviceChapter)
  assert.equal(chapterLocation(serviceChapter).hash, '#experiment-repair-service')
  for (const experiment of serviceChapter.experiments) markExperiment(serviceChapter.slug, experiment.id)
  assert.equal(chapterLocation(serviceChapter).hash, '#quiz')
  markQuizDone(serviceChapter.slug, 1, serviceChapter.quiz.length)
  assert.equal(learningTarget(chapters), podChapter)
  resetProgress()
})

check('a Service inspection only counts when it succeeds for the exercise target', () => {
  resetCluster()
  const experiment = serviceChapter.experiments.find((item) => item.id === 'describe')!
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-a-service-lb.yaml')
  run('kubectl describe svc missing -n tenant-a', 'service')
  run('kubectl describe svc tenant-a-web -n default', 'service')
  run('kubectl describe svc tenant-a-public -n tenant-a', 'service')
  run('kubectl describe svc tenant-a-web -n tenant-a', 'tenancy')
  assert.equal(experiment.check(), false)
  run('kubectl describe service/tenant-a-web --namespace=tenant-a', 'service')
  assert.equal(experiment.check(), true)
  resetCluster()
  applyFile('tenant-a-app.yaml')
  assert.equal(experiment.check(), false)
})

check('node labels and tenant policy listings require matching results in their own chapter', () => {
  resetCluster()
  const nodeLabels = chapters.find((chapter) => chapter.slug === 'scheduler')!.experiments.find((exp) => exp.id === 'labels')!
  const policies = chapters.find((chapter) => chapter.slug === 'tenancy')!.experiments.find((exp) => exp.id === 'inspect')!
  run('kubectl get nodes --show-labels', 'service')
  run('kubectl get pods --show-labels', 'scheduler')
  run('kubectl get nodes nonexistent --show-labels', 'scheduler')
  run('kubectl get nodes --show-labels=false', 'scheduler')
  assert.equal(nodeLabels.check(), false)
  run('kc get no --show-labels=true', 'scheduler')
  assert.equal(nodeLabels.check(), true)

  run('get resourcequota --all-namespaces', 'tenancy')
  run('get networkpolicies -A', 'service')
  run('get networkpolicy -n tenant-a', 'tenancy')
  assert.equal(policies.check(), false)
  run('get networkpolicies -A', 'tenancy')
  assert.equal(policies.check(), true)
})

check('a Service request in another chapter cannot complete the tenancy baseline', () => {
  resetCluster()
  const baseline = chapters.find((chapter) => chapter.slug === 'tenancy')!.experiments.find((exp) => exp.id === 'default-open')!
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-b-app.yaml')
  advance(20)
  const command = 'kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a'
  assert.match(run(command, 'service').join('\n'), /200 OK/)
  run('kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web', 'tenancy')
  assert.equal(baseline.check(), false)
  run(command, 'tenancy')
  assert.equal(baseline.check(), true)
})

check('Service repair requires reproducing the failure and requesting the repaired backend', () => {
  resetCluster()
  const challenge = serviceChapter.experiments.find((item) => item.id === 'repair-service')!
  applyFile('web-demo-pod.yaml')
  applyFile('web-demo-deploy.yaml')
  applyFile('web-demo-service.yaml')
  applyFile('web-repair.yaml')
  advance(20)
  assert.match(run('kubectl get pods --show-labels').join('\n'), /app=web-demo\b/)
  assert.match(run('kubectl exec deploy/web-demo -- curl web-demo').join('\n'), /200 OK/)
  assert.equal(challenge.check(), false)
  const repairFile = MANIFESTS.find((item) => item.path === 'web-repair.yaml')!
  const fixedYaml = manifestYaml(repairFile).replace('web-demo-v2', 'web-demo')
  setEditorYaml(fixedYaml)
  assert.equal(applyEditorYaml().ok, true)
  run('kubectl exec deploy/web-demo -- curl web-repair', 'service')
  assert.equal(challenge.check(), false)
  applyFile('web-repair.yaml')
  assert.match(run('kubectl exec deploy/web-demo -- curl web-repair', 'service').join('\n'), /Connection refused/)
  assert.equal(applyEditorYaml().ok, true)
  assert.equal(challenge.check(), false)
  run('kubectl exec deploy/web-demo -- curl web-repair', 'scheduler')
  assert.equal(challenge.check(), false)

  const saved = JSON.parse(JSON.stringify(snapshotCluster()))
  const endpointIds = endpointsOf(findService('web-repair', 'default')!).map((pod) => pod.uid)
  resetCluster()
  assert.equal(restoreCluster({ ...saved, sequences: {} }), false)
  assert.equal(cluster.pods.length, 0)
  assert.equal(restoreCluster(saved), true)
  assert.deepEqual(endpointsOf(findService('web-repair', 'default')!).map((pod) => pod.uid), endpointIds)
  assert.deepEqual(challenge.steps?.map((step) => step.check()), [true, true, false])
  assert.match(run('kubectl exec deploy/web-demo -- curl web-repair', 'service').join('\n'), /200 OK/)
  assert.equal(challenge.check(), true)
  challenge.restart?.()
  assert.equal(challenge.check(), false)
  assert.equal(endpointsOf(findService('web-repair', 'default')!).length, 0)
  assert.ok(findService('web-demo', 'default'))
})

check('applying one file creates the deployment and the service', () => {
  resetCluster()
  const res = applyFile('tenant-a-app.yaml')
  assert.equal(res.ok, true)
  assert.deepEqual(
    res.lines.map((l) => l.text),
    ['deployment.apps/tenant-a-web created', 'service/tenant-a-web created'],
  )
  advance()
  const svc = findService('tenant-a-web', 'tenant-a')!
  assert.equal(endpointsOf(svc).length, 3)
  assert.equal(runningOfDeployment(findDeployment('tenant-a-web', 'tenant-a')!).length, 3)
})

check('curl inside the cluster round-robins across endpoints', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const from = runningOfDeployment(d)[0]
  const first = curlService(from, 'tenant-a-web')
  const second = curlService(from, 'tenant-a-web')
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.notEqual(first.targetPod?.name, second.targetPod?.name)
  assert.equal(cluster.stats.serviceRequests, 2)
})

check('a wrong selector empties the endpoints and the curl fails', () => {
  applyFile('tenant-a-service-typo.yaml')
  const svc = findService('tenant-a-web', 'tenant-a')!
  assert.equal(endpointsOf(svc).length, 0)
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const res = curlService(runningOfDeployment(d)[0], 'tenant-a-web')
  assert.equal(res.ok, false)
  assert.match(res.errorLine ?? '', /Connection refused/)
})

check('scaling updates endpoints automatically', () => {
  applyFile('tenant-a-app.yaml')
  scaleDeployment('tenant-a-web', 'tenant-a', 5)
  advance(10)
  const svc = findService('tenant-a-web', 'tenant-a')!
  assert.equal(endpointsOf(svc).length, 5)
})

check('a LoadBalancer service gets an external IP', () => {
  applyFile('tenant-a-service-lb.yaml')
  const svc = findService('tenant-a-public', 'tenant-a')!
  assert.equal(svc.type, 'LoadBalancer')
  assert.match(svc.externalIP ?? '', /^\d+\.\d+\.\d+\.\d+$/)
})

check('get svc prints an ENDPOINTS column', () => {
  const out = run('kubectl get svc -A').join('\n')
  assert.match(out, /tenant-a-web/)
  assert.match(out, /ENDPOINTS/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[3] scheduler')

check('nodeSelector pins the pod', () => {
  resetCluster()
  applyFile('tenant-a-pin-node02.yaml')
  advance()
  assert.equal(findPod('pinned-job', 'tenant-a')!.node, 'gpu-node-02')
})

check('an unsatisfiable selector leaves the pod Pending with a reason', () => {
  applyFile('tenant-a-pin-h100.yaml')
  advance()
  const pod = findPod('h100-only', 'tenant-a')!
  assert.equal(pod.phase, 'Pending')
  assert.match(pod.message, /didn't match Pod's node affinity\/selector/)
})

check('requests drive placement: two 24-core replicas land on different nodes', () => {
  resetCluster()
  applyFile('tenant-a-heavy-deploy.yaml')
  advance(10)
  const d = findDeployment('tenant-a-heavy', 'tenant-a')!
  const pods = runningOfDeployment(d)
  assert.equal(pods.length, 2)
  assert.equal(new Set(pods.map((p) => p.node)).size, 2)
})

check('a taint blocks pods without a toleration', () => {
  taintNode('gpu-node-02', 'dedicated=tenant-b:NoSchedule')
  applyFile('tenant-a-taint-test.yaml')
  advance(8)
  const d = findDeployment('tenant-a-taint-test', 'tenant-a')!
  const pod = podsOfDeployment(d)[0]
  assert.equal(pod.phase, 'Pending')
  assert.match(pod.message, /untolerated taint/)
})

check('a toleration lets a pod onto the tainted node', () => {
  applyFile('tenant-b-tolerated-pod.yaml')
  advance(8)
  const pod = findPod('dedicated-job', 'tenant-b')!
  assert.equal(pod.phase, 'Running')
  assert.equal(pod.node, 'gpu-node-02')
})

check('get nodes --show-labels lists labels', () => {
  const out = run('kubectl get nodes --show-labels').join('\n')
  assert.match(out, /LABELS/)
  assert.match(out, /topology.kubernetes.io\/zone=zone-a/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[4] gpu modes')

check('8 whole-card pods fill gpu-node-01', () => {
  resetCluster()
  applyFile('gpu-fill-node01.yaml')
  advance(16)
  const d = findDeployment('gpu-fill', 'tenant-a')!
  const pods = runningOfDeployment(d)
  assert.equal(pods.length, 8)
  assert.ok(pods.every((p) => p.node === 'gpu-node-01'))
  assert.equal(nodeUsage(cluster.nodes[0]).gpuUsed, 8)
})

check('scaling past the cards leaves pods Pending', () => {
  scaleDeployment('gpu-fill', 'tenant-a', 12)
  advance()
  const d = findDeployment('gpu-fill', 'tenant-a')!
  assert.equal(runningOfDeployment(d).length, 8)
  assert.equal(podsOfDeployment(d).filter((p) => p.phase === 'Pending').length, 4)
})

check('switching a node to MIG advertises 56 slices with a new resource name', () => {
  const res = labelNode('gpu-node-02', 'nvidia.com/mig.config=all-1g.5gb')
  assert.equal(res.ok, true)
  const node = cluster.nodes.find((n) => n.name === 'gpu-node-02')!
  assert.equal(node.gpuMode, 'mig')
  assert.equal(gpuCapacity(node), 56)
  assert.equal(gpuResourceOf(node), 'nvidia.com/mig-1g.5gb')
})

check('a MIG pod schedules onto the MIG node', () => {
  applyFile('mig-tenant-pod.yaml')
  advance(8)
  const pod = findPod('mig-job', 'tenant-a')!
  assert.equal(pod.phase, 'Running')
  assert.equal(pod.node, 'gpu-node-02')
  assert.equal(pod.gpuIndices.length, 1)
})

check('a whole-card pod cannot use MIG slices', () => {
  applyFile('whole-card-pod.yaml')
  advance(8)
  const pod = findPod('whole-card-job', 'tenant-b')!
  assert.equal(pod.phase, 'Pending')
  assert.match(pod.message, /nvidia\.com\/gpu/)
})

check('time slicing raises capacity and clears the queue', () => {
  labelNode('gpu-node-01', 'nvidia.com/time-slicing.replicas=4')
  advance(24)
  const node = cluster.nodes.find((n) => n.name === 'gpu-node-01')!
  assert.equal(node.gpuMode, 'shared')
  assert.equal(gpuCapacity(node), 32)
  assert.equal(cluster.pods.filter((p) => p.phase === 'Pending').length, 0)
  assert.ok(nodeUsage(node).pods.filter((p) => p.phase === 'Running').length >= 12)
})

check('describe node shows the slice layout', () => {
  const out = run('kubectl describe node gpu-node-01').join('\n')
  assert.match(out, /GPU cards \(shared, 4 unit\(s\) per card\)/)
  assert.match(out, /card 0/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[5] resource quota')

check('quota blocks the controller beyond the limit', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  advance()
  applyFile('tenant-a-quota.yaml')
  scaleDeployment('tenant-a-web', 'tenant-a', 8)
  advance(16)
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  assert.equal(d.replicas, 8)
  assert.equal(podsOfDeployment(d).length, 6)
  assert.equal(cluster.stats.quotaRejected, true)
  assert.match(d.lastError, /exceeded quota/)
  const quota = findQuota('tenant-a')!
  assert.equal(quota.hard.gpu, 6)
  assert.equal(quotaUsage('tenant-a').gpu, 6)
})

check('describe quota prints used and hard values', () => {
  const out = run('kubectl describe quota tenant-a-quota -n tenant-a').join('\n')
  assert.match(out, /nvidia\.com\/gpu/)
  assert.match(out, /Resource/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[6] network policy')

check('tenant-b can reach tenant-a before any policy exists', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-b-app.yaml')
  advance(10)
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlService(from, 'tenant-a-web.tenant-a')
  assert.equal(res.ok, true)
  assert.equal(cluster.stats.networkAllowed, true)
})

check('a deny-all policy blocks the cross-namespace call', () => {
  applyFile('tenant-a-netpol-deny.yaml')
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlService(from, 'tenant-a-web.tenant-a')
  assert.equal(res.ok, false)
  assert.match(res.errorLine ?? '', /Couldn't connect/)
  assert.equal(cluster.stats.networkBlocked, true)
})

check('allowing tenant-b restores the connection', () => {
  applyFile('tenant-a-netpol-allow-tb.yaml')
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlService(from, 'tenant-a-web.tenant-a')
  assert.equal(res.ok, true)
  assert.equal(cluster.stats.networkAllowedWithPolicy, true)
})

check('the same-pod-tenant is still allowed (policy is additive)', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const from = runningOfDeployment(d)[0]
  const res = curlService(from, 'tenant-a-web')
  assert.equal(res.ok, true)
})

check('exec through the terminal reports the block', () => {
  const out = run('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a').join('\n')
  assert.match(out, /200 OK|Couldn't connect|blocked/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[7] yaml editor')

check('the editor applies a hand-written pod', () => {
  resetCluster()
  setEditorYaml(`apiVersion: v1
kind: Pod
metadata:
  name: editor-job
  namespace: tenant-a
  labels:
    app: editor
spec:
  containers:
    - name: trainer
      image: registry.local/pytorch:2.4-cuda12
      resources:
        limits:
          cpu: "2"
          memory: 8Gi
          nvidia.com/gpu: 1
`)
  const res = applyEditorYaml()
  assert.equal(res.ok, true)
  advance()
  const pod = findPod('editor-job', 'tenant-a')!
  assert.equal(pod.phase, 'Running')
  assert.equal(pod.req.gpu, 1)
  assert.equal(cluster.stats.editorApplies, 1)
})

check('the editor reports a syntax error with a line number', () => {
  setEditorYaml('kind: Pod\nmetadata:\n  name: x\n   bad: indent\n')
  const res = applyEditorYaml()
  assert.equal(res.ok, false)
  assert.ok(editorError.value)
  assert.equal(editorError.value?.line, 4)
})

check('the editor rejects a manifest without metadata', () => {
  setEditorYaml('kind: Pod\n')
  const res = applyEditorYaml()
  assert.equal(res.ok, false)
  assert.match(res.lines[0].text, /metadata/)
})

check('kubectl apply -f editor.yaml uses the editor buffer', () => {
  setEditorYaml(`apiVersion: v1
kind: Service
metadata:
  name: editor-svc
  namespace: tenant-a
spec:
  selector:
    app: editor
  ports:
    - port: 80
      targetPort: 8080
`)
  const out = run('kubectl apply -f editor.yaml').join('\n')
  assert.match(out, /service\/editor-svc created/)
  assert.ok(findService('editor-svc', 'tenant-a'))
})

/* -------------------------------------------------------------------------- */
console.log('\n[8] chapter 1-2 regressions')

check('a bare pod is not recreated', () => {
  resetCluster()
  applyFile('tenant-a-pod.yaml')
  advance()
  assert.equal(findPod('tenant-a-job', 'tenant-a')!.phase, 'Running')
  deletePod('tenant-a-job', 'tenant-a')
  advance(4)
  assert.equal(cluster.pods.length, 0)
  assert.equal(cluster.stats.sawBarePodVanish, true)
})

check('a deployment heals itself', () => {
  resetCluster()
  applyFile('tenant-a-deployment.yaml')
  advance()
  const victim = cluster.pods[0].name
  deletePod(victim, 'tenant-a')
  advance(6)
  const names = cluster.pods.map((p) => p.name)
  assert.equal(names.length, 3)
  assert.ok(!names.includes(victim))
  assert.equal(cluster.stats.sawSelfHeal, true)
})

check('broken images end in ImagePullBackOff', () => {
  applyFile('broken-image-pod.yaml')
  advance(8)
  assert.equal(findPod('broken-job', 'tenant-b')!.phase, 'ImagePullBackOff')
})

/* -------------------------------------------------------------------------- */
console.log('\n[9] rolling update & rollback')

function advanceUntil(predicate: () => boolean, maxTicks = 60): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (predicate()) return true
    tick()
  }
  return predicate()
}

check('a deployment starts at revision 1 with one history entry', () => {
  resetCluster()
  applyFile('tenant-a-deployment.yaml')
  advance(8)
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  assert.equal(d.revision, 1)
  assert.equal(d.history.length, 1)
  assert.match(d.history[0].cause, /kubectl apply -f tenant-a-deployment\.yaml/)
  assert.ok(cluster.pods.every((p) => p.revision === 1))
})

check('set image creates a new revision and rolls out without downtime', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const res = setDeploymentImage('tenant-a-web', 'tenant-a', 'registry.local/pytorch-serve:2.0', 'kubectl set image (test)')
  assert.equal(res.ok, true)
  assert.equal(res.changed, true)
  assert.equal(d.revision, 2)
  assert.equal(d.history.length, 2)

  const totals: number[] = []
  const availables: number[] = []
  const finished = advanceUntil(() => {
    const state = rolloutState(d)
    totals.push(state.total)
    availables.push(state.available)
    return state.complete
  })
  assert.equal(finished, true, 'rollout should finish')
  assert.ok(Math.max(...totals) <= 3 + d.strategy.maxSurge, `never exceed maxSurge, saw ${Math.max(...totals)}`)
  assert.ok(Math.min(...availables) >= 3 - d.strategy.maxUnavailable, `never drop below minAvailable, saw ${Math.min(...availables)}`)
  assert.ok(cluster.pods.every((p) => p.revision === 2 && p.phase === 'Running'))
})

check('rollout status reports waiting and then success', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  assert.match(run('kubectl rollout status deploy/tenant-a-web -n tenant-a').join('\n'), /successfully rolled out/)
  setDeploymentImage('tenant-a-web', 'tenant-a', 'registry.local/pytorch-serve:2.1')
  tick()
  assert.match(run('kubectl rollout status deploy/tenant-a-web -n tenant-a').join('\n'), /Waiting for deployment/)
  advanceUntil(() => rolloutState(d).complete)
})

check('rollout history lists every revision with a cause', () => {
  const out = run('kubectl rollout history deploy/tenant-a-web -n tenant-a').join('\n')
  assert.match(out, /REVISION/)
  assert.match(out, /pytorch-serve:2\.0/)
  assert.match(out, /pytorch-serve:2\.1/)
  assert.match(out, /\(current\)/)
})

check('a broken image stalls the rollout while old pods keep serving', () => {
  applyFile('tenant-a-web-broken.yaml')
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  advance(14)
  const state = rolloutState(d)
  assert.equal(state.stalled, true)
  assert.equal(state.oldPods, 3, 'old pods are still there')
  assert.equal(state.available, 3, 'the service still has 3 available replicas')
  assert.ok(podsOfDeployment(d).some((p) => p.phase === 'ImagePullBackOff'))
  assert.equal(cluster.stats.rolloutStallObserved, true)
  assert.match(run('kubectl rollout status deploy/tenant-a-web -n tenant-a').join('\n'), /cannot continue/)
})

check('rollout undo restores the previous template and rolls back', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const res = rolloutUndo('tenant-a-web', 'tenant-a')
  assert.equal(res.ok, true)
  assert.ok(!d.image.includes('3.0-rc'))
  assert.equal(cluster.stats.rolledBack, true)
  assert.ok(advanceUntil(() => rolloutState(d).complete, 80))
  assert.ok(cluster.pods.every((p) => p.revision === d.revision && p.phase === 'Running'))
})

check('undo with a single revision fails cleanly', () => {
  resetCluster()
  applyFile('tenant-a-deployment.yaml')
  advance(8)
  const res = rolloutUndo('tenant-a-web', 'tenant-a')
  assert.equal(res.ok, false)
  assert.match(res.error ?? '', /no rollout history/)
})

check('setting the same image does not create a revision', () => {
  const d = findDeployment('tenant-a-web', 'tenant-a')!
  const before = d.history.length
  const res = setDeploymentImage('tenant-a-web', 'tenant-a', d.image)
  assert.equal(res.changed, false)
  assert.equal(d.history.length, before)
})

/* -------------------------------------------------------------------------- */
console.log('\n[10] ingress, SLB and certificates')

check('an Ingress gets an SLB address a moment after it is created', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  advance(8)
  applyFile('tenant-a-ingress.yaml')
  const ingress = findIngress('tenant-a-shop', 'tenant-a')!
  assert.equal(ingress.address, null, 'no address before the controller provisions one')
  assert.ok(advanceUntil(() => !!findIngress('tenant-a-shop', 'tenant-a')!.address, 20))
  assert.match(findIngress('tenant-a-shop', 'tenant-a')!.address!, /^47\.96\./)
})

check('a request through the Ingress reaches a pod in the other tenant', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-b-app.yaml')
  applyFile('tenant-a-ingress.yaml')
  advance(20)
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlViaIngress(from, 'http://shop.sim.k8slab.io/shop')
  assert.equal(res.ok, true)
  assert.equal(res.status, 200)
  assert.ok(res.targetPod?.namespace === 'tenant-a')
  assert.ok(cluster.stats.ingressRequests >= 1)
})

check('a wrong path is a 404 from the controller, not from the app', () => {
  applyFile('tenant-a-ingress-wrong-path.yaml')
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlViaIngress(from, 'http://shop.sim.k8slab.io/shop')
  assert.equal(res.status, 404)
  assert.equal(cluster.stats.sawIngress404, true)
  assert.match(res.lines.join('\n'), /nginx/)
})

check('a missing backend Service is a 503, not a 404', () => {
  applyFile('tenant-a-ingress-ghost.yaml')
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlViaIngress(from, 'http://shop.sim.k8slab.io/shop')
  assert.equal(res.status, 503)
  assert.equal(cluster.stats.sawIngress503, true)
})

check('two tenants share one entry point address', () => {
  applyFile('tenant-a-ingress.yaml')
  applyFile('tenant-b-ingress.yaml')
  advance(20)
  const a = findIngress('tenant-a-shop', 'tenant-a')!
  const b = findIngress('tenant-b-shop', 'tenant-b')!
  assert.ok(a.address && b.address)
  assert.equal(a.address, b.address, "one controller, one address")
})

check('an unknown host does not resolve at all', () => {
  const from = runningOfDeployment(findDeployment('tenant-b-worker', 'tenant-b')!)[0]
  const res = curlViaIngress(from, 'http://nope.sim.k8slab.io/shop')
  assert.equal(res.ok, false)
  assert.equal(res.status, 0)
  assert.match(res.lines[0], /Could not resolve host/)
})

check('Gateway API distinguishes a failed backend reference from an unmatched path and requires a new probe after repair', () => {
  resetCluster()
  const exercise = chapters.find((chapter) => chapter.slug === 'ingress')!.experiments.find((entry) => entry.id === 'gateway-route')!
  for (const file of ['web-demo-deploy.yaml', 'web-demo-service.yaml', 'web-gateway.yaml', 'web-httproute-broken.yaml']) {
    assert.match(run(`kubectl apply -f ${file}`, 'ingress').join('\n'), /created/)
  }
  advance()
  const curl = (path: string) => run(`kubectl exec deploy/web-demo -- curl http://shop.gateway.k8slab.test${path}`, 'ingress').join('\n')
  assert.match(curl('/shopping'), /HTTP\/1\.1 404/)
  assert.match(run('kubectl describe httproute web-route', 'ingress').join('\n'), /ResolvedRefs:\s+False \(BackendNotFound\)/)
  assert.match(curl('/shop'), /HTTP\/1\.1 500/)
  assert.deepEqual(exercise.steps!.map((step) => step.check()), [true, true, false])
  const saved = JSON.parse(JSON.stringify(snapshotCluster()))
  resetCluster()
  assert.equal(restoreCluster(saved), true)
  const broken = MANIFESTS.find((entry) => entry.path === 'web-httproute-broken.yaml')!
  setEditorYaml(manifestYaml(broken).replace('web-demo-typo', 'web-demo'))
  assert.equal(applyEditorYaml('ingress').ok, true)
  assert.equal(exercise.check(), false)
  assert.match(curl('/shop'), /HTTP\/1\.1 200 OK/)
  assert.equal(exercise.check(), true)
  assert.equal(applyEditorYaml('ingress').ok, true)
  assert.equal(exercise.check(), false)
})

check('a Certificate is issued into a Secret', () => {
  resetCluster()
  applyFile('letsencrypt-issuer.yaml')
  applyFile('shop-cert.yaml')
  assert.ok(findIssuer('letsencrypt', 'ClusterIssuer', 'tenant-a'))
  const cert = findCertificate('shop-cert', 'tenant-a')!
  assert.equal(cert.phase, 'Issuing')
  assert.ok(advanceUntil(() => findCertificate('shop-cert', 'tenant-a')!.phase === 'Ready', 20))
  const issued = findCertificate('shop-cert', 'tenant-a')!
  assert.ok(issued.notAfter > Date.now())
  assert.ok(findTlsSecret('shop-tls', 'tenant-a'))
  assert.equal(cluster.stats.certIssued, true)
})

check('a Certificate with a missing issuer fails with a reason', () => {
  applyFile('shop-cert-bad-issuer.yaml')
  assert.ok(advanceUntil(() => findCertificate('shop-cert-broken', 'tenant-a')!.phase === 'Failed', 20))
  const cert = findCertificate('shop-cert-broken', 'tenant-a')!
  assert.match(cert.message, /not found/)
  assert.equal(cluster.stats.sawIssuerMissing, true)
})

check('https works once the Ingress references the issued Secret', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  applyFile('letsencrypt-issuer.yaml')
  applyFile('shop-cert.yaml')
  applyFile('tenant-a-ingress-tls.yaml')
  advance(30)
  const ingress = findIngress('tenant-a-shop', 'tenant-a')!
  assert.ok(ingress.address, 'slb provisioned')
  assert.equal(findCertificate('shop-cert', 'tenant-a')!.phase, 'Ready')
  const from = runningOfDeployment(findDeployment('tenant-a-web', 'tenant-a')!)[0]
  const res = curlViaIngress(from, 'https://shop.sim.k8slab.io/shop')
  assert.equal(res.ok, true, res.reason)
  assert.equal(res.status, 200)
  assert.ok(cluster.stats.ingressHttpsRequests >= 1)
})

check('https fails when the certificate covers the wrong host', () => {
  applyFile('shop-cert-wrong-host.yaml')
  advance(30)
  const ingress = findIngress('tenant-a-shop', 'tenant-a')!
  const tls = checkTls(ingress, 'shop.sim.k8slab.io')
  assert.equal(tls.ok, false)
  assert.match(tls.errorLine ?? '', /no alternative certificate subject name/)
  const from = runningOfDeployment(findDeployment('tenant-a-web', 'tenant-a')!)[0]
  const res = curlViaIngress(from, 'https://shop.sim.k8slab.io/shop')
  assert.equal(res.ok, false)
  assert.equal(cluster.stats.sawCertHostMismatch, true)
})

check('https fails when the Ingress has no tls section at all', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-a-ingress.yaml')
  advance(20)
  const from = runningOfDeployment(findDeployment('tenant-a-web', 'tenant-a')!)[0]
  const res = curlViaIngress(from, 'https://shop.sim.k8slab.io/shop')
  assert.equal(res.ok, false)
  assert.match(res.lines[0], /SSL routines/)
  assert.equal(cluster.stats.sawTlsHandshakeError, true)
})

check('an expiring certificate is renewed automatically', () => {
  resetCluster()
  applyFile('letsencrypt-issuer.yaml')
  applyFile('shop-cert.yaml')
  advanceUntil(() => findCertificate('shop-cert', 'tenant-a')!.phase === 'Ready', 20)
  const before = findCertificate('shop-cert', 'tenant-a')!.notAfter
  const res = simulateCertificateExpiry('shop-cert', 'tenant-a')
  assert.equal(res.ok, true)
  assert.ok(findCertificate('shop-cert', 'tenant-a')!.notAfter < before)
  assert.ok(advanceUntil(() => findCertificate('shop-cert', 'tenant-a')!.renewals > 0, 30))
  const renewed = findCertificate('shop-cert', 'tenant-a')!
  assert.equal(renewed.phase, 'Ready')
  assert.ok(renewed.notAfter > Date.now() + 80 * 86400000)
  assert.equal(cluster.stats.certRenewed, true)
  assert.ok(certificateRenewAt(renewed) < renewed.notAfter)
})

check('wildcard hosts match exactly one label', () => {
  assert.equal(hostMatches('*.sim.k8slab.io', 'shop.sim.k8slab.io'), true)
  assert.equal(hostMatches('*.sim.k8slab.io', 'a.b.sim.k8slab.io'), false)
  assert.equal(hostMatches('shop.sim.k8slab.io', 'shop.sim.k8slab.io'), true)
})

check('the kubectl surface exposes ingress and certificates', () => {
  resetCluster()
  applyFile('tenant-a-app.yaml')
  applyFile('tenant-a-ingress.yaml')
  advance(20)
  assert.match(run('kubectl get ingress -n tenant-a').join('\n'), /shop\.sim\.k8slab\.io/)
  assert.match(run('kubectl describe ingress tenant-a-shop -n tenant-a').join('\n'), /Rules:/)
  applyFile('letsencrypt-issuer.yaml')
  applyFile('shop-cert.yaml')
  advance(20)
  assert.match(run('kubectl get certificate -n tenant-a').join('\n'), /True/)
  assert.match(run('kubectl describe certificate shop-cert -n tenant-a').join('\n'), /Not After/)
  assert.match(run('kubectl get secret -n tenant-a').join('\n'), /kubernetes\.io\/tls/)
  assert.match(run('kubectl get issuer').join('\n'), /letsencrypt/)
})

/* -------------------------------------------------------------------------- */
console.log('\n[11] content integrity')

check('every chapter experiment exposes commands and a boolean check', () => {
  resetCluster()
  for (const chapter of chapters) {
    for (const exp of chapter.experiments) {
      assert.ok(Array.isArray(exp.commands) && exp.commands.length > 0, `${chapter.slug}/${exp.id}`)
      assert.equal(typeof exp.check(), 'boolean')
    }
  }
})

check('quiz answers are well formed for all three question types', () => {
  for (const chapter of chapters) {
    assert.equal(new Set(chapter.quiz.map((question) => question.id)).size, chapter.quiz.length, chapter.slug)
    for (const question of chapter.quiz) {
      assert.ok(question.id, chapter.slug)
      assert.ok(chapter.experiments.some((experiment) => experiment.id === question.experimentId), question.id)
    }
  }
  for (const chapter of chapters) {
    for (const q of chapter.quiz) {
      if (q.type === 'choice') assert.ok(q.answer >= 0 && q.answer < q.options.length, chapter.slug)
      else if (q.type === 'multi') {
        assert.ok(q.answers.length > 0, chapter.slug)
        q.answers.forEach((a) => assert.ok(a >= 0 && a < q.options.length, chapter.slug))
      } else {
        assert.ok(q.items.length >= 2, chapter.slug)
      }
    }
  }
})

check('missed questions are resolved independently of chapter quiz scores', () => {
  resetProgress()
  markQuizDone('service', 2, 3)
  markQuizAnswer('service', 'selector-mismatch', false)
  markQuizAnswer('service', 'request-path', false)
  assert.deepEqual(missedQuestions(serviceChapter).map((question) => question.id), ['selector-mismatch', 'request-path'])
  markQuizAnswer('service', 'selector-mismatch', true)
  assert.deepEqual(missedQuestions(serviceChapter).map((question) => question.id), ['request-path'])
  assert.equal(progress.chapters.service.answers?.['selector-mismatch'].attempts, 2)
  assert.equal(quizResult('service')?.score, 2)
  resetProgress()
  assert.equal(missedQuestions(serviceChapter).length, 0)
})

check('every experiment command runs without throwing', () => {
  resetCluster()
  for (const chapter of chapters) {
    for (const exp of chapter.experiments) {
      const res = exec(exp.commands[0])
      assert.ok(Array.isArray(res.lines), `${chapter.slug}/${exp.id}`)
    }
  }
})

check('yaml highlighter survives every manifest', () => {
  for (const file of MANIFESTS) {
    const html = highlightYaml(manifestYaml(file))
    assert.match(html, /y-key/)
  }
})

check('toYaml emits multi-doc friendly output', () => {
  const yaml = toYaml({ a: 1, b: { c: ['x', { d: true }] } })
  assert.equal(yaml, 'a: 1\nb:\n  c:\n    - x\n    - d: true')
})

/* -------------------------------------------------------------------------- */
console.log('')
if (failures) {
  console.error(`${failures} check(s) failed\n`)
  process.exit(1)
}
console.log('all simulation checks passed\n')
