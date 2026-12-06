import type { Loc } from '../i18n'
import { applyFile, findPod, labelNode, MIG_RESOURCE, observed, tick } from '../sim/cluster'
import { serviceRepairSteps } from './ch3'

export interface Challenge {
  id: string
  chapter: string
  experiment: string
  title: Loc
  situation: Loc
  manifest: string
  setup: () => void
  commands: { label: Loc; command: string }[]
  steps: { label: Loc; check: () => boolean }[]
  hints: Loc[]
  debrief: { symptom: Loc; evidence: Loc; result: Loc }
}

export const challengeLocation = (id: string) => ({ name: 'challenge', params: { id } })
export const challengeSessionKey = (id: string) => `challenge-${id}`

const gpuSession = challengeSessionKey('gpu-mig')
const describeJob = 'kubectl describe pod whole-card-job -n tenant-b'

export const challenges: Challenge[] = [
  {
    id: 'service-selector',
    chapter: 'service',
    experiment: 'repair-service',
    title: {
      zh: '两个 Pod 都在运行，为什么 Service 访问失败？',
      en: 'Both Pods are running. Why is the Service unreachable?',
    },
    situation: {
      zh: 'web-demo 有两个运行中的副本。复现访问 web-repair 的故障，找出它为何没有可用后端，修复后再请求一次。',
      en: 'web-demo has two running replicas. Reproduce the failed request to web-repair, find out why it has no usable backends, then retry after the fix.',
    },
    manifest: 'web-repair.yaml',
    setup: () => {
      applyFile('web-demo-deploy.yaml')
      applyFile('web-repair.yaml')
    },
    commands: [
      { label: { zh: '请求 Service', en: 'Request the Service' }, command: 'kubectl exec deploy/web-demo -- curl web-repair' },
      { label: { zh: '查看 Service 的 selector 和后端', en: 'Check the Service selector and backends' }, command: 'kubectl describe service web-repair' },
      { label: { zh: '查看 Pod 标签', en: 'Check Pod labels' }, command: 'kubectl get pods --show-labels' },
    ],
    steps: serviceRepairSteps(challengeSessionKey('service-selector')),
    hints: [
      { zh: '后端为空时，对照 Service 的 spec.selector 和 Pod 的实际标签。', en: 'When there are no backends, compare the Service spec.selector with the Pod labels.' },
      { zh: '把 Service 的 spec.selector.app 改为 web-demo，应用 YAML 后再次请求。', en: 'Set the Service spec.selector.app to web-demo, apply the YAML, and retry the request.' },
    ],
    debrief: {
      symptom: { zh: '两个 Web Pod 都在运行，但对 ClusterIP Service 的请求被拒绝。', en: 'Both web Pods were running, but the request through the ClusterIP Service was refused.' },
      evidence: { zh: '后端列表为空，Service 的 selector 与 Pod 的 app 标签不匹配。', en: 'The backend list was empty because the Service selector did not match the Pods’ app label.' },
      result: { zh: '修正 selector 后，Web 副本加入后端，集群内请求返回 HTTP 200。', en: 'After fixing the selector, the web replicas became backends and the in-cluster request returned HTTP 200.' },
    },
  },
  {
    id: 'gpu-mig',
    chapter: 'gpu',
    experiment: 'mismatch',
    title: {
      zh: '还有空闲 MIG 切片，为什么 GPU Pod 一直 Pending？',
      en: 'MIG slices are free. Why is the GPU Pod still Pending?',
    },
    situation: {
      zh: 'gpu-node-01 的整卡已用满，gpu-node-02 还有空闲 MIG 切片。这个示例作业能在一份切片上运行。查看调度事件，修改资源声明，把作业调度到 gpu-node-02。',
      en: 'All full GPUs on gpu-node-01 are in use, while gpu-node-02 has free MIG slices. This sample job fits on one slice. Read the scheduling event, then update its resource request to run on gpu-node-02.',
    },
    manifest: 'whole-card-pod.yaml',
    setup: () => {
      labelNode('gpu-node-02', 'nvidia.com/mig.config=all-1g.5gb')
      applyFile('gpu-fill-node01.yaml')
      // The controller creates at most three replicas per tick. Bind all eight first.
      for (let i = 0; i < 4; i++) tick()
      applyFile('whole-card-pod.yaml')
    },
    commands: [
      { label: { zh: '查看作业的调度事件', en: 'Check the job’s scheduling event' }, command: describeJob },
      { label: { zh: '查看 MIG 节点的可分配资源', en: 'Check allocatable resources on the MIG node' }, command: 'kubectl describe node gpu-node-02' },
    ],
    steps: [
      {
        label: { zh: '看到 GPU 作业的整卡调度失败', en: 'Observe the whole-GPU scheduling failure' },
        check: () => observed(gpuSession, (entry) => entry.kind === 'pod-description' && entry.name === 'whole-card-job' &&
          entry.namespace === 'tenant-b' && entry.phase === 'Pending' && !!entry.message?.includes('Insufficient nvidia.com/gpu')),
      },
      {
        label: { zh: '检查 MIG 节点公布的 GPU 资源名', en: 'Inspect the GPU resource advertised by the MIG node' },
        check: () => observed(gpuSession, (entry) => entry.kind === 'node-description' && entry.name === 'gpu-node-02' && entry.gpuResource === MIG_RESOURCE),
      },
      {
        label: { zh: '在 gpu-node-02 上使用一份切片运行原作业', en: 'Run the job on gpu-node-02 using one slice' },
        check: () => {
          const pod = findPod('whole-card-job', 'tenant-b')
          return !!pod && pod.phase === 'Running' && pod.node === 'gpu-node-02' && pod.req.gpuResource === MIG_RESOURCE && pod.gpuIndices.length === 1
        },
      },
    ],
    hints: [
      { zh: '对照 Pod 的 Requests 和节点的 Allocatable，调度器按完整资源名匹配。', en: 'Compare the Pod’s Requests with the node’s Allocatable resources. The scheduler matches the exact resource name.' },
      { zh: '将 YAML 的 limits.nvidia.com/gpu 改为 nvidia.com/mig-1g.5gb，数量保留 1。删除旧的裸 Pod 后应用 YAML。', en: 'Replace limits.nvidia.com/gpu with nvidia.com/mig-1g.5gb and keep the quantity at 1. Delete the old standalone Pod before applying the YAML.' },
      { zh: '删除旧作业的命令是 kubectl delete pod whole-card-job -n tenant-b。', en: 'To remove the old Pod, run kubectl delete pod whole-card-job -n tenant-b.' },
    ],
    debrief: {
      symptom: { zh: '整卡已用满，仍有空闲 MIG 切片，作业保持 Pending。', en: 'The full GPUs were occupied and MIG slices were free, while the job stayed Pending.' },
      evidence: { zh: '调度事件提示 Insufficient nvidia.com/gpu，MIG 节点公布的是 nvidia.com/mig-1g.5gb。', en: 'The event reported Insufficient nvidia.com/gpu, while the MIG node advertised nvidia.com/mig-1g.5gb.' },
      result: { zh: '作业改为申请一份 MIG 切片，重新创建后在 gpu-node-02 上进入 Running。', en: 'With a request for one MIG slice, the recreated job reached Running on gpu-node-02.' },
    },
  },
]

export function challengeById(id: unknown) {
  return challenges.find((challenge) => challenge.id === id)
}
