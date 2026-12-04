<script setup lang="ts">
import { computed } from 'vue'
import AnimFrame from './AnimFrame.vue'
import { useStepper } from '../composables/useStepper'
import { l } from '../i18n'
import type { Loc } from '../i18n'

const title: Loc = { zh: '调度器怎么挑机器', en: 'How the scheduler picks a machine' }

const nodes = [
  { name: 'gpu-node-01', gpu: 8, used: 1 },
  { name: 'gpu-node-02', gpu: 8, used: 0 },
  { name: 'cpu-node-01', gpu: 0, used: 0 },
]

const captions: Loc[] = [
  {
    zh: 'tenant-a-job 想要 1 张 GPU，先进入待调度队列。此时它还没有落在任何一台机器上。',
    en: 'tenant-a-job asks for 1 GPU and enters the pending queue. It is not on any machine yet.',
  },
  {
    zh: '第一步是过滤：cpu-node-01 一张卡都没有，直接被排除。它连候选都算不上。',
    en: 'Step one is filtering: cpu-node-01 has no cards at all, so it is ruled out. Not even a candidate.',
  },
  {
    zh: '第二步是打分：gpu-node-02 的空闲卡更多（8 张全空），所以它胜出。',
    en: 'Step two is scoring: gpu-node-02 has more free cards (all 8 free), so it wins.',
  },
  {
    zh: '绑定：Pod 被分配到 gpu-node-02，并具体拿到 0 号卡。这一步之后，那张卡别人就用不了了。',
    en: 'Binding: the Pod is assigned to gpu-node-02 and specifically takes card 0. After this, nobody else can use that card.',
  },
  {
    zh: '容器启动，开始训练。整个过程你只在 YAML 里写了「要 1 张卡」，挑机器和挑卡都不是你决定的。',
    en: 'The container starts and training begins. All you wrote in the YAML was "1 card" — picking the machine and the card was not your decision.',
  },
]

const { step, playing, next, seek, toggle } = useStepper(() => captions.length, 2000)
const caption = computed(() => l(captions[step.value]))
const chosen = computed(() => (step.value >= 2 ? 'gpu-node-02' : null))

function nodeClass(node: { name: string; gpu: number }) {
  return {
    out: step.value >= 1 && node.gpu === 0,
    chosen: chosen.value === node.name,
    bound: chosen.value === node.name && step.value >= 3,
  }
}

function cardFilled(node: { name: string }, index: number) {
  if (node.name === 'gpu-node-01') return index === 0
  if (chosen.value === node.name && step.value >= 3) return index === 0
  return false
}
</script>

<template>
  <AnimFrame
    :title="l(title)"
    :caption="caption"
    :playing="playing"
    :step="step"
    :steps="captions.length"
    @toggle="toggle"
    @next="next"
    @seek="seek"
  >
    <div class="sched">
      <div class="sched-pod" :class="{ gone: step >= 3 }">
        <div class="sched-pod-name">tenant-a-job</div>
        <div class="sched-pod-req">nvidia.com/gpu: 1</div>
        <div class="sched-pod-phase">{{ step >= 4 ? 'Running' : step >= 3 ? 'ContainerCreating' : 'Pending' }}</div>
      </div>

      <div class="sched-arrow" :class="{ active: step >= 2 }">
        <span>→</span>
      </div>

      <div class="sched-nodes">
        <div v-for="node in nodes" :key="node.name" class="sched-node" :class="nodeClass(node)">
          <div class="sched-node-head">
            <span class="sched-node-name">{{ node.name }}</span>
            <span v-if="node.gpu === 0" class="sched-node-tag">no GPU</span>
            <span v-else class="sched-node-tag">{{ node.gpu }} {{ l({ zh: '张卡', en: 'cards' }) }}</span>
          </div>
          <div v-if="node.gpu" class="sched-cards">
            <span
              v-for="i in node.gpu"
              :key="i"
              class="sched-card"
              :class="{ filled: cardFilled(node, i - 1) }"
            />
          </div>
          <div v-else class="sched-cards empty-only">—</div>
          <div v-if="chosen === node.name && step >= 3" class="sched-bound-label">tenant-a-job · GPU 0</div>
        </div>
      </div>
    </div>
  </AnimFrame>
</template>
