<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ControlLoopAnim from '../components/ControlLoopAnim.vue'
import IngressPathAnim from '../components/IngressPathAnim.vue'
import ExperimentList from '../components/ExperimentList.vue'
import LabPanel from '../components/LabPanel.vue'
import LifecycleAnim from '../components/LifecycleAnim.vue'
import QuizRunner from '../components/QuizRunner.vue'
import SchedulerAnim from '../components/SchedulerAnim.vue'
import TlsRenewalAnim from '../components/TlsRenewalAnim.vue'
import { chapterBySlug, chapters } from '../content'
import { chapterStats, experimentAnchor, markExperimentVisited, markVisited, progress } from '../composables/useProgress'
import { l, ll, t } from '../i18n'
import { highlightYaml } from '../sim/yaml'

const route = useRoute()
const chapter = computed(() => chapterBySlug(route.params.slug))
const quizReview = computed(() => typeof route.query.review === 'string' ? route.query.review : '')

const stats = computed(() =>
  chapter.value ? chapterStats(chapter.value) : { done: 0, total: 0, pct: 0, complete: false, quiz: undefined, quizDone: false, finished: false },
)

watch([chapter, () => route.hash], ([ch, hash]) => {
  const experiment = ch?.experiments.find((entry) => hash === `#${experimentAnchor(entry.id)}`)
  if (ch && experiment) markExperimentVisited(ch.slug, experiment.id)
}, { immediate: true })

const nextChapter = computed(() => {
  if (!chapter.value) return undefined
  return chapters.find((c) => c.index === chapter.value!.index + 1)
})

const visitedKey = ref('')

watch(
  chapter,
  (ch) => {
    if (!ch) return
    markVisited(ch.slug)
    visitedKey.value = ch.slug
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="chapter" :key="visitedKey" class="chapter">
    <div class="chapter-main">
      <header class="chapter-hero">
        <RouterLink to="/" class="back-link">← {{ t('nav.backHome') }}</RouterLink>
        <div class="chapter-kicker">
          <span class="kicker-num">{{ String(chapter.index).padStart(2, '0') }}</span>
          <span>{{ chapter.minutes }} min</span>
          <span v-if="stats.complete" class="kicker-done">✓ {{ t('exp.title') }} 100%</span>
          <span v-if="stats.quizDone" class="kicker-done">✓ {{ t('quiz.title') }} {{ stats.quiz?.score }}/{{ stats.quiz?.total }}</span>
        </div>
        <h1>{{ l(chapter.title) }}</h1>
        <p class="chapter-sub">{{ l(chapter.subtitle) }}</p>
        <div class="hero-progress">
          <div class="progress-bar"><i :style="{ width: `${stats.pct}%` }" /></div>
          <span class="progress-text">{{ stats.done }} / {{ stats.total }} {{ t('exp.title') }}</span>
        </div>
        <RouterLink :to="{ hash: '#experiments' }" class="ghost-btn small">{{ t('exp.title') }} ↓</RouterLink>
      </header>

      <article class="prose">
        <section v-for="section in chapter.sections" :id="section.id" :key="section.id" class="sec">
          <h2>{{ l(section.heading) }}</h2>
          <p v-for="(paragraph, i) in ll(section.body)" :key="i">{{ paragraph }}</p>

          <div v-if="section.analogy" class="analogy">
            <div class="analogy-title">💡 {{ l(section.analogy.title) }}</div>
            <p>{{ l(section.analogy.text) }}</p>
          </div>

          <div v-if="section.anim" class="anim-slot">
            <LifecycleAnim v-if="section.anim === 'lifecycle'" />
            <SchedulerAnim v-else-if="section.anim === 'scheduler'" />
            <ControlLoopAnim v-else-if="section.anim === 'controlloop'" />
            <IngressPathAnim v-else-if="section.anim === 'ingress'" />
            <TlsRenewalAnim v-else-if="section.anim === 'tls'" />
          </div>

          <div v-if="section.code" class="code-card">
            <div class="code-title">{{ l(section.code.title) }}</div>
            <pre class="yaml-code" v-html="highlightYaml(section.code.yaml)" />
            <p v-if="section.code.caption" class="code-caption">{{ l(section.code.caption) }}</p>
          </div>

          <div v-if="section.table" class="table-card">
            <table>
              <thead>
                <tr>
                  <th v-for="(header, i) in ll(section.table.headers)" :key="i">{{ header }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in section.table.rows" :key="i">
                  <td v-for="(cell, j) in ll(row)" :key="j">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="section.tip" class="tip">
            <span class="tip-icon">🔎</span>
            <span>{{ l(section.tip) }}</span>
          </div>
          <p v-if="section.reference">
            <a :href="section.reference.url">{{ l(section.reference.title) }}</a>
          </p>
        </section>
      </article>
    </div>

    <div class="lab-wrap">
      <LabPanel :chapter-slug="chapter.slug" />
    </div>

    <div class="chapter-tail">
      <ExperimentList :chapter="chapter" />
      <QuizRunner :key="`${quizReview}:${progress.generation}`" :chapter="chapter" :review="quizReview" />

      <nav class="chapter-nav">
        <RouterLink to="/" class="ghost-btn">{{ t('nav.backHome') }}</RouterLink>
        <RouterLink v-if="nextChapter" :to="`/chapter/${nextChapter.slug}`" class="primary-btn">
          {{ l({ zh: '下一章', en: 'Next chapter' }) }}: {{ l(nextChapter.title) }} →
        </RouterLink>
      </nav>
    </div>
  </div>

  <div v-else class="not-found">
    <h1>404</h1>
    <p>{{ l({ zh: '这一章还在制作中。', en: 'This chapter is still being built.' }) }}</p>
    <RouterLink to="/" class="primary-btn">{{ t('nav.backHome') }}</RouterLink>
  </div>
</template>
