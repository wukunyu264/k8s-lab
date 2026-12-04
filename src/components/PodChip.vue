<script setup lang="ts">
import { computed } from 'vue'
import { nsColor } from '../sim/format'
import { findDeployment, phaseTone } from '../sim/cluster'
import type { KPod } from '../sim/types'

const props = defineProps<{ pod: KPod; compact?: boolean }>()
const emit = defineEmits<{ (e: 'select', pod: KPod): void }>()

const color = computed(() => nsColor(props.pod.namespace))
const isMig = computed(() => (props.pod.req.gpuResource ?? '').includes('mig'))
const revision = computed(() => {
  if (!props.pod.owner) return null
  const deployment = findDeployment(props.pod.owner, props.pod.namespace)
  if (!deployment || deployment.history.length < 2) return null
  return { label: `v${props.pod.revision}`, stale: props.pod.revision !== deployment.revision }
})
const tone = computed(() => phaseTone(props.pod.phase))
</script>

<template>
  <button
    class="pod-chip"
    :class="[`tone-${tone}`, { compact }]"
    :style="{ '--ns': color }"
    :title="`${pod.namespace}/${pod.name} · ${pod.phase}`"
    @click.stop="emit('select', pod)"
  >
    <span class="pod-dot" />
    <span class="pod-name">{{ pod.name }}</span>
    <span v-if="revision" class="pod-rev" :class="{ old: revision.stale }">{{ revision.label }}</span>
    <span v-if="pod.req.gpu" class="pod-gpu" :class="{ mig: isMig }">{{ pod.req.gpu }}{{ isMig ? 'M' : 'G' }}</span>
    <span v-if="!compact" class="pod-phase">{{ pod.phase }}</span>
  </button>
</template>
