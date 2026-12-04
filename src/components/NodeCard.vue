<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import PodChip from './PodChip.vue'
import { gpuOwnerPod, nodeUsage, setSelection } from '../sim/cluster'
import { cpuText, memText, nsColor, pct } from '../sim/format'
import { l, t } from '../i18n'
import type { KNode, KPod } from '../sim/types'

const props = defineProps<{ node: KNode }>()

const usage = computed(() => nodeUsage(props.node))
const isCpuOnly = computed(() => props.node.gpu === 0)
const flash = ref(false)
let flashTimer: number | undefined

watch(
  () => `${usage.value.pods.length}:${usage.value.gpuUsed}`,
  () => {
    flash.value = true
    window.clearTimeout(flashTimer)
    flashTimer = window.setTimeout(() => (flash.value = false), 900)
  },
)

interface CardView {
  index: number
  used: boolean
  freeUnits: number
  title: string
  pods: KPod[]
  units: { index: number; pod: KPod | null; color: string }[]
}

const cards = computed<CardView[]>(() => {
  const list: CardView[] = []
  const size = props.node.slicesPerCard
  for (let card = 0; card < props.node.gpu; card++) {
    const units: CardView['units'] = []
    const pods: KPod[] = []
    for (let s = 0; s < size; s++) {
      const index = card * size + s
      const pod = gpuOwnerPod(props.node, index)
      if (pod && !pods.find((p) => p.uid === pod.uid)) pods.push(pod)
      units.push({ index, pod, color: pod ? nsColor(pod.namespace) : '' })
    }
    const freeUnits = units.filter((u) => !u.pod).length
    const title =
      `${props.node.name} · GPU ${card} · ${freeUnits}/${size} ` +
      (l({ zh: '份空闲', en: 'units free' }) as string) +
      (pods.length ? ` — ${pods.map((p) => `${p.namespace}/${p.name}`).join(', ')}` : '')
    list.push({ index: card, used: pods.length > 0, freeUnits, title, pods, units })
  }
  return list
})

const modeBadge = computed(() => {
  if (props.node.gpuMode === 'mig') return 'MIG 1g.5gb'
  if (props.node.gpuMode === 'shared') return l({ zh: '时间切片 ×4', en: 'time-sliced ×4' }) as string
  return null
})

function onCard(card: CardView) {
  if (card.pods.length) setSelection({ kind: 'pod', name: card.pods[0].name, namespace: card.pods[0].namespace })
  else setSelection({ kind: 'node', name: props.node.name })
}
</script>

<template>
  <article class="node-card" :class="{ 'is-flash': flash, compact: isCpuOnly }">
    <header class="node-head" @click="setSelection({ kind: 'node', name: node.name })">
      <span class="node-status" :class="node.ready ? 'ok' : 'err'" />
      <span class="node-name">{{ node.name }}</span>
      <span class="node-roles">{{ node.roles.join(' · ') }}</span>
      <span v-if="modeBadge" class="node-mode">{{ modeBadge }}</span>
      <span v-if="node.taints.length" class="node-taint" :title="node.taints.map((x) => `${x.key}=${x.value}:${x.effect}`).join(',')">
        ⛔ taint
      </span>
      <span v-if="node.gpu" class="node-gpu-total">
        {{ usage.gpuUsed }}/{{ usage.gpuCapacity }}
        <template v-if="node.slicesPerCard > 1">{{ l({ zh: '份', en: 'units' }) }}</template>
        <template v-else>{{ t('lab.gpus') }}</template>
      </span>
      <span v-else class="node-gpu-total muted">{{ t('lab.noGpuNode') }}</span>
    </header>

    <template v-if="isCpuOnly">
      <div class="node-inline">
        <span>CPU {{ cpuText(usage.cpu) }}/{{ node.cpu }}</span>
        <span class="node-inline-sep">·</span>
        <span>{{ t('lab.mem') }} {{ memText(usage.memGi) }}/{{ node.memGi }}Gi</span>
        <div class="bar inline"><i :style="{ width: pct(Math.max(usage.cpuFrac, usage.memFrac)) }" /></div>
      </div>
    </template>

    <template v-else>
      <div class="meters">
        <div class="meter">
          <span class="meter-label">CPU</span>
          <div class="bar"><i :style="{ width: pct(usage.cpuFrac) }" /></div>
          <span class="meter-value">{{ cpuText(usage.cpu) }}/{{ node.cpu }}</span>
        </div>
        <div class="meter">
          <span class="meter-label">{{ t('lab.mem') }}</span>
          <div class="bar"><i :style="{ width: pct(usage.memFrac) }" /></div>
          <span class="meter-value">{{ memText(usage.memGi) }}/{{ node.memGi }}Gi</span>
        </div>
      </div>

      <div class="gpu-grid" :style="{ '--cols': node.gpu }">
        <button
          v-for="card in cards"
          :key="card.index"
          class="gpu-card"
          :class="{ used: card.used, sliced: node.slicesPerCard > 1 }"
          :title="card.title"
          @click="onCard(card)"
        >
          <span class="gpu-slices">
            <i
              v-for="unit in card.units"
              :key="unit.index"
              class="gpu-slice"
              :class="{ used: !!unit.pod }"
              :style="{ '--ns': unit.color || undefined }"
            />
          </span>
          <span class="gpu-index">{{ card.index }}</span>
        </button>
      </div>
    </template>

    <div class="node-pods">
      <PodChip
        v-for="pod in usage.pods"
        :key="pod.uid"
        :pod="pod"
        compact
        @select="setSelection({ kind: 'pod', name: $event.name, namespace: $event.namespace })"
      />
      <span v-if="!usage.pods.length" class="node-empty">{{ t('lab.noPods') }}</span>
    </div>
  </article>
</template>
