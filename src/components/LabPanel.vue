<script setup lang="ts">
import { computed } from 'vue'
import ClusterCanvas from './ClusterCanvas.vue'
import EditorPane from './EditorPane.vue'
import TerminalPane from './TerminalPane.vue'
import YamlPane from './YamlPane.vue'
import { cluster, pendingPods, resetCluster, togglePause, totalGpu, totalGpuUsed } from '../sim/cluster'
import { labTab } from '../sim/bus'
import { t } from '../i18n'

const props = defineProps<{ chapterSlug: string; resetChallenge?: () => void }>()

const usedGpu = computed(() => totalGpuUsed())
const total = computed(() => totalGpu())
const podCount = computed(() => cluster.pods.length)
const pendingCount = computed(() => pendingPods().length)

function onReset() {
  if (props.resetChallenge) {
    props.resetChallenge()
    return
  }
  if (window.confirm(t('lab.resetConfirm'))) {
    resetCluster()
    labTab.value = 'terminal'
  }
}
</script>

<template>
  <section class="lab">
    <div class="lab-bar">
      <span class="live-dot" :class="{ paused: cluster.paused }" />
      <span class="lab-live">{{ cluster.paused ? t('lab.paused') : t('lab.live') }}</span>
      <div class="lab-stats">
        <span class="lab-stat"><b>{{ usedGpu }}</b>/{{ total }} GPU</span>
        <span class="lab-stat"><b>{{ podCount }}</b> Pods</span>
        <span v-if="pendingCount" class="lab-stat warn"><b>{{ pendingCount }}</b> Pending</span>
      </div>
      <div class="lab-actions">
        <button class="icon-btn" :title="cluster.paused ? t('lab.resume') : t('lab.pause')" @click="togglePause">
          {{ cluster.paused ? '▶' : '❚❚' }}
        </button>
        <button class="icon-btn" :title="t('lab.reset')" @click="onReset">⟲</button>
      </div>
    </div>

    <ClusterCanvas class="lab-canvas" />

    <div class="lab-tabs">
      <button class="lab-tab" :class="{ on: labTab === 'terminal' }" @click="labTab = 'terminal'">
        {{ t('lab.terminal') }}
      </button>
      <button class="lab-tab" :class="{ on: labTab === 'yaml' }" @click="labTab = 'yaml'">
        {{ t('lab.object') }}
      </button>
      <button class="lab-tab" :class="{ on: labTab === 'editor' }" @click="labTab = 'editor'">
        {{ t('lab.editor') }}
      </button>
      <span class="lab-tabs-hint">{{ t('lab.inspectHint') }}</span>
    </div>

    <div class="lab-pane">
      <TerminalPane v-show="labTab === 'terminal'" :chapter-slug="chapterSlug" />
      <YamlPane v-show="labTab === 'yaml'" />
      <EditorPane v-show="labTab === 'editor'" :chapter-slug="chapterSlug" />
    </div>
  </section>
</template>
