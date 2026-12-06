<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { chapterStats, experimentAnchor, isExperimentDone, markExperiment, markExperimentVisited, resetExperiment } from '../composables/useProgress'
import { runInTerminal } from '../sim/bus'
import { l, t } from '../i18n'
import { challenges, challengeLocation } from '../content/challenges'
import type { Chapter, Experiment } from '../content/types'

const props = defineProps<{ chapter: Chapter }>()

const stats = computed(() => chapterStats(props.chapter))
const featured = computed(() => challenges.find((challenge) => challenge.chapter === props.chapter.slug))
const stepStatus = computed(() => Object.fromEntries(
  props.chapter.experiments.map((exp) => [exp.id, exp.steps?.map((step) => ({ label: step.label, done: step.check() }))]),
))
const hints = reactive<Record<string, number>>({})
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

function restart(exp: Experiment) {
  if (!exp.restart || !window.confirm(String(l({
    zh: '重新布置当前挑战的故障场景，并清除此题的完成记录？',
    en: 'Restore the initial fault and clear this challenge’s completion record?',
  })))) return
  exp.restart()
  hints[exp.id] = 0
  resetExperiment(props.chapter.slug, exp.id)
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
        :id="experimentAnchor(exp.id)"
        :key="exp.id"
        class="exp-item"
        :class="{ done: done(exp.id), flash: justDone === exp.id }"
        @focusin="markExperimentVisited(chapter.slug, exp.id)"
        @click="markExperimentVisited(chapter.slug, exp.id)"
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
          <ul v-if="exp.steps" class="exp-steps" aria-live="polite">
            <li v-for="(step, index) in stepStatus[exp.id]" :key="index" :class="{ checked: step.done }">
              <span aria-hidden="true">{{ step.done ? '✓' : '○' }}</span>
              <strong>{{ l(step.label) }}</strong>
              <span>{{ step.done ? l({ zh: '已完成', en: 'Done' }) : l({ zh: '待完成', en: 'Pending' }) }}</span>
            </li>
          </ul>
          <div v-for="(cmd, ci) in exp.commands" :key="ci" class="exp-cmd">
            <code>{{ cmd }}</code>
            <button class="run-btn" @click="runInTerminal(cmd)">{{ t('exp.runThis') }} ▷</button>
          </div>
          <button
            class="link-btn"
            :aria-expanded="!!hints[exp.id]"
            @click="hints[exp.id] = hints[exp.id] ? 0 : 1"
          >
            {{ hints[exp.id] ? t('exp.hideHint') : t('exp.showHint') }}
          </button>
          <p v-if="hints[exp.id]" class="exp-hint">{{ l(exp.hint) }}</p>
          <template v-if="hints[exp.id] && exp.moreHints">
            <p v-for="(hint, index) in exp.moreHints.slice(0, hints[exp.id] - 1)" :key="index" class="exp-hint">
              {{ l(hint) }}
            </p>
            <button v-if="hints[exp.id] <= exp.moreHints.length" class="link-btn" @click="hints[exp.id]++">
              {{ l({ zh: '下一条提示', en: 'Next hint' }) }}
            </button>
          </template>
          <button v-if="exp.restart" class="link-btn exp-restart" @click="restart(exp)">
            {{ l({ zh: '重做本题', en: 'Restart challenge' }) }}
          </button>
          <RouterLink v-if="featured && featured.experiment === exp.id" :to="challengeLocation(featured.id)" class="ghost-btn small">
            {{ l({ zh: '打开独立排障挑战', en: 'Open the standalone challenge' }) }}
          </RouterLink>
          <RouterLink v-if="exp.sandboxLab" :to="{ name: 'sandbox', hash: `#${exp.sandboxLab}` }" class="ghost-btn small">
            {{ l({ zh: '去真实 kind 集群练习', en: 'Practice in a real kind cluster' }) }}
          </RouterLink>
        </div>
      </li>
    </TransitionGroup>
  </section>
</template>
