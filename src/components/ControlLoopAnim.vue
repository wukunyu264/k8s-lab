<script setup lang="ts">
import { computed } from 'vue'
import AnimFrame from './AnimFrame.vue'
import { useStepper } from '../composables/useStepper'
import { l } from '../i18n'
import type { Loc } from '../i18n'

const title: Loc = { zh: '控制循环：每秒都在数数', en: 'The control loop: counting, forever' }

const captions: Loc[] = [
  {
    zh: '稳定状态：你要求 3 个副本，集群里正好 3 个。控制器每几秒检查一次，什么也不用做。',
    en: 'Steady state: you asked for 3 replicas and there are exactly 3. The controller checks every few seconds and does nothing.',
  },
  {
    zh: '某个 Pod 消失了——可能是进程崩了、节点被摘了，也可能是你手贱删的。',
    en: 'One Pod disappears — a crash, a drained node, or you deleting it yourself.',
  },
  {
    zh: '控制器数了一遍：实际 2 个，期望 3 个。差 1 个。它只关心这个差值，不关心原因。',
    en: 'The controller counts: 2 actual, 3 desired. Short by one. It only cares about the gap, not the cause.',
  },
  {
    zh: '创建 1 个新 Pod。注意名字是新的——Pod 不会被"复活"，只会被替换。',
    en: 'It creates one new Pod. Note the new name — Pods are never resurrected, only replaced.',
  },
  {
    zh: '实际又回到 3，循环回到空闲状态，但永不停止。这就是"自愈"的全部秘密。',
    en: 'Back to 3, the loop returns to idle — but never stops. That is the whole secret of self-healing.',
  },
]

const { step, playing, next, seek, toggle } = useStepper(() => captions.length, 2000)
const caption = computed(() => l(captions[step.value]))

const actual = computed(() => {
  if (step.value === 0) return 3
  if (step.value <= 2) return 2
  return 3
})

function slotState(index: number) {
  if (index !== 3) return 'healthy'
  if (step.value === 1 || step.value === 2) return 'dead'
  if (step.value >= 3) return 'new'
  return 'healthy'
}

const status = computed<Loc>(() => {
  if (step.value === 0) return { zh: '3 = 3 · 无需操作', en: '3 = 3 · nothing to do' }
  if (step.value === 1) return { zh: '发现：少了一个', en: 'detected: one is missing' }
  if (step.value === 2) return { zh: '2 < 3 · 需要创建 1 个', en: '2 < 3 · need to create 1' }
  if (step.value === 3) return { zh: '创建中…', en: 'creating…' }
  return { zh: '3 = 3 · 稳定', en: '3 = 3 · stable' }
})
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
    <div class="cl">
      <div class="cl-pods">
        <div v-for="i in 3" :key="i" class="cl-pod" :class="slotState(i)">
          <span class="cl-pod-icon">{{ slotState(i) === 'dead' ? '✕' : '📦' }}</span>
          <span class="cl-pod-label">{{ slotState(i) === 'new' ? l({ zh: '新 Pod', en: 'new Pod' }) : `pod-${i}` }}</span>
        </div>
      </div>

      <div class="cl-compare">
        <div class="cl-box">
          <span class="cl-box-label">spec.replicas</span>
          <span class="cl-box-value">3</span>
        </div>
        <div class="cl-op" :class="{ warn: actual < 3 }">{{ actual < 3 ? '<' : '=' }}</div>
        <div class="cl-box">
          <span class="cl-box-label">{{ l({ zh: '控制器数到', en: 'controller counts' }) }}</span>
          <span class="cl-box-value" :class="{ warn: actual < 3 }">{{ actual }}</span>
        </div>
        <div class="cl-status" :class="{ warn: actual < 3, ok: actual === 3 }">{{ l(status) }}</div>
      </div>
    </div>
  </AnimFrame>
</template>
