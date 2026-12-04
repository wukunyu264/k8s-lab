import { ref } from 'vue'

export type Locale = 'zh' | 'en'
export type Loc = { zh: string; en: string }
export type LocList = { zh: string[]; en: string[] }

const STORAGE_KEY = 'k8slab.locale'

function readInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'zh' || saved === 'en') return saved
    const nav = navigator.language || 'zh'
    return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en'
  } catch {
    return 'zh'
  }
}

export const locale = ref<Locale>(readInitialLocale())

export function setLocale(next: Locale) {
  locale.value = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
    document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en'
  } catch {
    /* ignore */
  }
}

export function toggleLocale() {
  setLocale(locale.value === 'zh' ? 'en' : 'zh')
}

export function l(value: Loc | undefined): string {
  if (!value) return ''
  return value[locale.value]
}

export function ll(value: LocList | undefined): string[] {
  if (!value) return []
  return value[locale.value]
}

type Dict = Record<string, Loc>

export const messages: Dict = {
  'app.name': { zh: 'K8s Lab', en: 'K8s Lab' },
  'app.tagline': {
    zh: '在浏览器里动手学 Kubernetes',
    en: 'Learn Kubernetes by doing, right in your browser',
  },
  'nav.home': { zh: '首页', en: 'Home' },
  'nav.chapters': { zh: '章节', en: 'Chapters' },
  'nav.lab': { zh: '实验场', en: 'Lab' },
  'nav.language': { zh: 'EN', en: '中文' },
  'nav.backHome': { zh: '返回学习地图', en: 'Back to map' },

  'home.hero.kicker': { zh: '零安装 · 零成本 · 不会把集群玩坏', en: 'Zero install · Zero cost · Nothing to break' },
  'home.hero.title': { zh: '用动手实验学会 Kubernetes', en: 'Learn Kubernetes by doing' },
  'home.hero.desc': {
    zh: '每个概念都配一个动画、一个能亲手操作的模拟集群。你会敲真实的 kubectl 命令，看着 Pod 在画布上被调度、被重建、被卡在 Pending —— 不用装 Docker，也不用开云服务器。',
    en: 'Every concept ships with an animation and a simulated cluster you can poke. You type real kubectl commands and watch Pods get scheduled, recreated and stuck in Pending — no Docker install, no cloud bill.',
  },
  'home.hero.cta': { zh: '从第 1 章开始', en: 'Start chapter 1' },
  'home.hero.secondary': { zh: '看看课程怎么安排', en: 'See the curriculum' },
  'home.map.title': { zh: '学习地图', en: 'Learning map' },
  'home.map.desc': {
    zh: '八章全部上线，按顺序走最稳。',
    en: 'All eight chapters are live. Following the order works best.',
  },
  'home.available': { zh: '已上线', en: 'Available' },
  'home.soon': { zh: '制作中', en: 'Coming soon' },
  'home.start': { zh: '开始学习', en: 'Start' },
  'home.continue': { zh: '继续学习', en: 'Continue' },
  'home.review': { zh: '复习', en: 'Review' },
  'home.progress': { zh: '完成度', en: 'Progress' },
  'home.finished': { zh: '已完成', en: 'Done' },
  'home.features.title': { zh: '这套课的设计原则', en: 'How these lessons work' },
  'home.feature.1.title': { zh: '类比先行', en: 'Analogy first' },
  'home.feature.1.desc': {
    zh: '先用集装箱、连锁店这类日常概念建立直觉，再回到技术细节。',
    en: 'We build intuition with everyday ideas such as shipping containers and chain stores before touching technical detail.',
  },
  'home.feature.2.title': { zh: '动画看得见状态变化', en: 'Animation you can follow' },
  'home.feature.2.desc': {
    zh: 'Pending 和 Running 差在哪？动画把状态流转画出来，比背文档快得多。',
    en: 'What really separates Pending from Running? Animations draw the state transitions so you see them instead of memorising docs.',
  },
  'home.feature.3.title': { zh: '实验驱动', en: 'Driven by experiments' },
  'home.feature.3.desc': {
    zh: '每个实验都有明确目标，做完自动打勾。实验情景来自真实的 GPU 算力租赁业务。',
    en: 'Every experiment has a goal and ticks itself off when you finish. Scenarios come from real GPU rental operations.',
  },
  'home.feature.4.title': { zh: '允许犯错', en: 'Safe to fail' },
  'home.feature.4.desc': {
    zh: '资源申请过多、镜像写错、把 Pod 删掉——这些坑都值得踩一次，因为报错信息才是最好的老师。',
    en: 'Over-requesting GPUs, mistyping an image, deleting a Pod — these mistakes are worth making once, because the error message is the real teacher.',
  },

  'ch.pod.title': { zh: 'Pod：最小的调度单位', en: 'Pods: the smallest scheduling unit' },
  'ch.pod.subtitle': { zh: '一个容器跑起来之前，K8s 到底做了什么', en: 'What Kubernetes actually does before your container runs' },
  'ch.deploy.title': { zh: 'Deployment：让服务自己站起来', en: 'Deployments: self-healing services' },
  'ch.deploy.subtitle': { zh: '期望状态、副本数与自愈', en: 'Desired state, replicas and self-healing' },

  'lab.cluster': { zh: '模拟集群', en: 'Simulated cluster' },
  'lab.live': { zh: '实时', en: 'LIVE' },
  'lab.paused': { zh: '已暂停', en: 'PAUSED' },
  'lab.pause': { zh: '暂停', en: 'Pause' },
  'lab.resume': { zh: '继续', en: 'Resume' },
  'lab.reset': { zh: '重置集群', en: 'Reset cluster' },
  'lab.resetConfirm': { zh: '重置会清空所有 Pod、Deployment 和实验记录，确定吗？', en: 'Reset clears every Pod, Deployment and lab record. Continue?' },
  'lab.terminal': { zh: '终端', en: 'Terminal' },
  'lab.manifest': { zh: 'YAML', en: 'YAML' },
  'lab.object': { zh: '对象', en: 'Object' },
  'lab.editor': { zh: '编辑器', en: 'Editor' },
  'lab.nodes': { zh: '节点', en: 'Nodes' },
  'lab.pendingQueue': { zh: '待调度队列', en: 'Pending queue' },
  'lab.noPending': { zh: '队列是空的', en: 'Queue is empty' },
  'lab.emptyHint': { zh: '终端里 apply 一个资源试试', en: 'Apply a resource in the terminal to begin' },
  'lab.noPods': { zh: '没有 Pod', en: 'no pods' },
  'lab.noGpuNode': { zh: '没有 GPU，训练任务不会调度到这里', en: 'no GPU — training pods never land here' },
  'lab.gpus': { zh: 'GPU', en: 'GPU' },
  'lab.cpu': { zh: 'CPU', en: 'CPU' },
  'lab.mem': { zh: '内存', en: 'Memory' },
  'lab.free': { zh: '空闲', en: 'free' },
  'lab.legend.tenantA': { zh: 'tenant-a 租户', en: 'tenant-a' },
  'lab.legend.tenantB': { zh: 'tenant-b 租户', en: 'tenant-b' },
  'lab.legend.free': { zh: '空闲卡', en: 'free card' },
  'lab.events': { zh: '事件', en: 'Events' },
  'lab.noEvents': { zh: '还没有事件', en: 'No events yet' },
  'lab.inspectHint': { zh: '点击节点或 Pod 查看 YAML', en: 'Click a node or Pod to inspect its YAML' },
  'lab.selectedObject': { zh: '当前选中的对象', en: 'selected object' },
  'lab.sampleFiles': { zh: '示例文件', en: 'sample files' },
  'lab.termPlaceholder': { zh: '输入 kubectl 命令，Tab 可补全', en: 'type a kubectl command, Tab completes' },
  'lab.clickToRun': { zh: '点击直接执行', en: 'Click to run' },
  'lab.quick': { zh: '常用命令', en: 'Quick commands' },
  'lab.clearTerminal': { zh: '清屏', en: 'Clear' },

  'exp.title': { zh: '动手实验', en: 'Hands-on experiments' },
  'exp.desc': { zh: '在右侧终端完成，做完自动打勾。', en: 'Run them in the terminal on the right — each one ticks itself off.' },
  'exp.goal': { zh: '目标', en: 'Goal' },
  'exp.hint': { zh: '提示', en: 'Hint' },
  'exp.showHint': { zh: '看提示', en: 'Show hint' },
  'exp.hideHint': { zh: '收起提示', en: 'Hide hint' },
  'exp.done': { zh: '已完成', en: 'Done' },
  'exp.runThis': { zh: '运行这条', en: 'Run this' },
  'exp.allDone': { zh: '本章实验全部完成，可以去做小测验了。', en: 'All experiments done — time for the quiz.' },

  'quiz.title': { zh: '小测验', en: 'Quick check' },
  'quiz.desc': { zh: '答错不要紧，解释比答案重要。', en: 'Getting it wrong is fine. The explanation matters more than the answer.' },
  'quiz.correct': { zh: '答对了', en: 'Correct' },
  'quiz.wrong': { zh: '再想想', en: 'Not quite' },
  'quiz.next': { zh: '下一题', en: 'Next question' },
  'quiz.retry': { zh: '再试一次', en: 'Try again' },
  'quiz.done': { zh: '完成本章', en: 'Finish chapter' },
  'quiz.complete': { zh: '本章完成 🎉', en: 'Chapter complete 🎉' },

  'common.copy': { zh: '复制', en: 'Copy' },
  'common.copied': { zh: '已复制', en: 'Copied' },
  'common.close': { zh: '关闭', en: 'Close' },
  'common.loading': { zh: '加载中…', en: 'Loading…' },
  'common.of': { zh: '/', en: 'of' },
  'common.reset': { zh: '重置', en: 'Reset' },
}

export function t(key: keyof typeof messages | string): string {
  const entry = messages[key as string]
  if (!entry) return key as string
  return entry[locale.value]
}
