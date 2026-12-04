<script setup lang="ts">
import { computed } from 'vue'
import AnimFrame from './AnimFrame.vue'
import { useStepper } from '../composables/useStepper'
import { l } from '../i18n'
import type { Loc } from '../i18n'

interface Stage {
  name: string
  sub: Loc
  desc: Loc
}

const title: Loc = { zh: '一个 Pod 的一生', en: 'The life of a Pod' }

const stages: Stage[] = [
  {
    name: 'Pending',
    sub: { zh: '还在排队', en: 'still queued' },
    desc: {
      zh: '调度器还没找到装得下的机器。CPU、内存、GPU 任何一项不够，它就停在这里不动——不是报错，是排队。',
      en: 'The scheduler has not found a machine that fits. If CPU, memory or GPU is short, the Pod just waits — that is a queue, not an error.',
    },
  },
  {
    name: 'ContainerCreating',
    sub: { zh: '拉镜像 / 启动', en: 'pulling image' },
    desc: {
      zh: '它已经有家了：被分配到某台机器，正在拉镜像、挂载卷、启动容器。这一步慢通常是镜像太大或网络慢。',
      en: 'It has a home now: assigned to a machine, pulling the image, mounting volumes, starting the container. Slow here usually means a big image or a slow network.',
    },
  },
  {
    name: 'Running',
    sub: { zh: '容器在干活', en: 'container is up' },
    desc: {
      zh: '容器跑起来了。这时它占用的 GPU 卡在节点上是"被占用"状态——别的 Pod 拿不到。',
      en: 'The container is up. The GPU cards it holds are marked as taken on the node — no other Pod can get them.',
    },
  },
  {
    name: 'Terminated',
    sub: { zh: '被删除', en: 'deleted' },
    desc: {
      zh: 'Pod 对象被删除，卡立刻释放。裸 Pod 到此为止；如果是 Deployment 管的，控制器会再建一个新的。',
      en: 'The Pod object is deleted and the cards are released immediately. A bare Pod ends here; if a Deployment owns it, the controller creates a new one.',
    },
  },
]

const { step, playing, next, seek, toggle } = useStepper(() => stages.length, 2100)
const caption = computed(() => l(stages[step.value].desc))
</script>

<template>
  <AnimFrame
    :title="l(title)"
    :caption="caption"
    :playing="playing"
    :step="step"
    :steps="stages.length"
    @toggle="toggle"
    @next="next"
    @seek="seek"
  >
    <div class="lc-track">
      <div class="lc-rail" />
      <div class="lc-token" :style="{ left: `calc(${step} * 25% + 12.5%)` }">
        <span class="lc-token-box">📦</span>
        <span class="lc-token-label">Pod</span>
      </div>
      <div
        v-for="(stage, i) in stages"
        :key="stage.name"
        class="lc-stage"
        :class="{ active: i === step, past: i < step }"
      >
        <div class="lc-badge">{{ i + 1 }}</div>
        <div class="lc-name">{{ stage.name }}</div>
        <div class="lc-sub">{{ l(stage.sub) }}</div>
      </div>
    </div>
  </AnimFrame>
</template>
