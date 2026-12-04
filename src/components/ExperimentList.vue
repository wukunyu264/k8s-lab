<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { chapterStats, isExperimentDone, markExperiment } from '../composables/useProgress'
import { runInTerminal } from '../sim/bus'
import { l, t } from '../i18n'
import type { Chapter } from '../content/types'

const props = defineProps<{ chapter: Chapter }>()

const stats = computed(() => chapterStats(props.chapter))
const hints = reactive<Record<string, boolean>>({})
const justDone = ref<string | null>(null)

let timer: number | undefined

function evaluate() {
  for (const exp of props.chapter.experiments) {
    if (isExperimentDone(props.chapter.slug, exp.id)) continue
    let ok = false
    try {
      ok = exp.check()
    } catch {
      ok = false
    }
    if (ok) {
      markExperiment(props.chapter.slug, exp.id)
      justDone.value = exp.id
      const id = exp.id
      window.setTimeout(() => {
        if (justDone.value === id) justDone.value = null
      }, 3200)
    }
  }
}

onMounted(() => {
  evaluate()
  timer = window.setInterval(evaluate, 400)
})

onUnmounted(() => window.clearInterval(timer))

function done(expId: string) {
  return isExperimentDone(props.chapter.slug, expId)
}
</script>

<template>
  <section class="experiments" id="experiments">
    <header class="block-head">
      <div>
        <h2 class="block-title">{{ t('exp.title') }}</h2>
        <p class="block-desc">{{ t('exp.desc') }}</p>
      </div>
      <div class="block-progress">
        <div class="progress-bar"><i :style="{ width: `${stats.pct}%` }" /></div>
        <span class="progress-text">{{ stats.done }} / {{ stats.total }}</span>
      </div>
    </header>

    <div v-if="stats.complete" class="all-done">🎉 {{ t('exp.allDone') }}</div>

    <TransitionGroup name="exp-pop" tag="ol" class="exp-list">
      <li
        v-for="(exp, i) in chapter.experiments"
        :key="exp.id"
        class="exp-item"
        :class="{ done: done(exp.id), flash: justDone === exp.id }"
      >
        <div class="exp-check">
          <span v-if="done(exp.id)">✓</span>
          <span v-else>{{ i + 1 }}</span>
        </div>
        <div class="exp-main">
          <h3 class="exp-title">
            {{ l(exp.title) }}
            <span v-if="done(exp.id)" class="exp-done-tag">{{ t('exp.done') }}</span>
          </h3>
          <p class="exp-goal"><span class="exp-label">{{ t('exp.goal') }}</span>{{ l(exp.goal) }}</p>
          <div v-for="(cmd, ci) in exp.commands" :key="ci" class="exp-cmd">
            <code>{{ cmd }}</code>
            <button class="run-btn" @click="runInTerminal(cmd)">{{ t('exp.runThis') }} ▷</button>
          </div>
          <button class="link-btn" @click="hints[exp.id] = !hints[exp.id]">
            {{ hints[exp.id] ? t('exp.hideHint') : t('exp.showHint') }}
          </button>
          <p v-if="hints[exp.id]" class="exp-hint">{{ l(exp.hint) }}</p>
        </div>
      </li>
    </TransitionGroup>
  </section>
</template>
