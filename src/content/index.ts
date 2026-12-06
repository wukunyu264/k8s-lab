import type { Loc } from '../i18n'
import type { Chapter } from './types'
import { chapterPod } from './ch1'
import { chapterDeployment } from './ch2'
import { chapterService } from './ch3'
import { chapterScheduler } from './ch4'
import { chapterGpu } from './ch5'
import { chapterTenancy } from './ch6'
import { chapterIngress } from './ch7'
import { chapterTls } from './ch8'

export const chapters: Chapter[] = [
  chapterPod,
  chapterDeployment,
  chapterService,
  chapterScheduler,
  chapterGpu,
  chapterTenancy,
  chapterIngress,
  chapterTls,
]

export interface RoadmapItem {
  index: number
  title: Loc
  desc: Loc
  slug?: string
  icon: string
}

export const roadmap: RoadmapItem[] = [
  {
    index: 1,
    icon: '📦',
    slug: 'pod',
    title: { zh: 'Pod', en: 'Pod' },
    desc: {
      zh: '最小调度单位、生命周期、GPU 怎么申请',
      en: 'Smallest unit, lifecycle, how GPUs are requested',
    },
  },
  {
    index: 2,
    icon: '🔁',
    slug: 'deployment',
    title: { zh: 'Deployment', en: 'Deployment' },
    desc: {
      zh: '期望状态、副本数、自愈与容量边界',
      en: 'Desired state, replicas, self-healing and capacity',
    },
  },
  {
    index: 3,
    icon: '🔌',
    slug: 'service',
    title: { zh: 'Service', en: 'Service' },
    desc: {
      zh: '稳定 IP、负载均衡、服务发现',
      en: 'Stable IP, load balancing, service discovery',
    },
  },
  {
    index: 4,
    icon: '🏨',
    slug: 'scheduler',
    title: { zh: '调度器与节点', en: 'Scheduler & nodes' },
    desc: {
      zh: '资源请求、亲和性、为什么 Pod 落在这台机器',
      en: 'Requests, affinity, why a Pod lands where it does',
    },
  },
  {
    index: 5,
    icon: '🎛️',
    slug: 'gpu',
    title: { zh: 'GPU 与卡池', en: 'GPUs & the card pool' },
    desc: {
      zh: 'device plugin、整卡独占、MIG 与时间切片',
      en: 'Device plugin, whole-card allocation, MIG, time slicing',
    },
  },
  {
    index: 6,
    icon: '🏢',
    slug: 'tenancy',
    title: { zh: '多租户隔离', en: 'Multi-tenancy' },
    desc: {
      zh: 'Namespace、ResourceQuota、NetworkPolicy',
      en: 'Namespaces, quotas, network policies',
    },
  },
  {
    index: 7,
    icon: '🚪',
    slug: 'ingress',
    title: { zh: 'Ingress 与 Gateway API', en: 'Ingress & Gateway API' },
    desc: {
      zh: '从旧式 Ingress 到 Gateway 和 HTTPRoute 的入口排障',
      en: 'Troubleshoot traffic from Ingress to Gateway and HTTPRoute',
    },
  },
  {
    index: 8,
    icon: '🔐',
    slug: 'tls',
    title: { zh: 'HTTPS 与 cert-manager', en: 'HTTPS & cert-manager' },
    desc: {
      zh: '证书自动签发与续期',
      en: 'Automatic certificate issuing and renewal',
    },
  },
]

export function chapterBySlug(slug: string | string[] | undefined): Chapter | undefined {
  const key = Array.isArray(slug) ? slug[0] : slug
  return chapters.find((c) => c.slug === key)
}
