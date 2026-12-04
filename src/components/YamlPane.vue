<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { cluster } from '../sim/cluster'
import { inspectSelection } from '../sim/inspect'
import { MANIFESTS, findManifest, manifestYaml } from '../sim/manifests'
import { highlightYaml } from '../sim/yaml'
import { l, t } from '../i18n'

const picked = ref<string>('__selection__')
const copied = ref(false)

watch(
  () => cluster.selection,
  () => {
    picked.value = '__selection__'
  },
)

const current = computed(() => {
  if (picked.value === '__selection__') return inspectSelection(cluster.selection)
  const file = findManifest(picked.value)
  if (!file) return null
  return { title: file.path, subtitle: file.note, yaml: manifestYaml(file) }
})

const html = computed(() => highlightYaml(current.value?.yaml ?? ''))
const note = computed(() => (current.value ? l(current.value.subtitle) : ''))
const hasSelection = computed(() => !!inspectSelection(cluster.selection))

async function copy() {
  if (!current.value) return
  try {
    await navigator.clipboard.writeText(current.value.yaml)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1400)
  } catch {
    /* clipboard blocked */
  }
}
</script>

<template>
  <div class="yaml-pane">
    <div class="yaml-toolbar">
      <select v-model="picked" class="yaml-select" :aria-label="t('lab.manifest')">
        <option value="__selection__">● {{ t('lab.selectedObject') }}</option>
        <optgroup :label="t('lab.sampleFiles')">
          <option v-for="file in MANIFESTS" :key="file.path" :value="file.path">{{ file.path }}</option>
        </optgroup>
      </select>
      <button class="chip-btn" :disabled="!current" @click="copy">
        {{ copied ? t('common.copied') : t('common.copy') }}
      </button>
    </div>

    <div v-if="current" class="yaml-scroll">
      <div class="yaml-title">{{ current.title }}</div>
      <p v-if="note" class="yaml-note">{{ note }}</p>
      <pre class="yaml-code" v-html="html" />
    </div>
    <div v-else class="yaml-empty">
      <span class="yaml-empty-icon">📄</span>
      <p>{{ t('lab.inspectHint') }}</p>
      <p v-if="!hasSelection" class="yaml-empty-hint">
        {{ t('lab.emptyHint') }}
      </p>
    </div>
  </div>
</template>
