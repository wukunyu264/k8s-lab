<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { chapters, roadmap } from '../content'
import { chapterLocation, chapterStats, experimentLocation, quizDraft } from '../composables/useProgress'
import { l, t } from '../i18n'

const phases = [
  {
    key: 'base',
    title: { zh: '阶段一 · 认识基本对象', en: 'Phase 1 · The basic objects' },
    desc: { zh: '跟着同一个普通 Web 应用学习 Pod、Deployment 和 Service。每章的第一项实验是入门任务。', en: 'Use one simple web app to learn Pod, Deployment, and Service. Start with the first lab in each chapter.' },
    from: 1,
    to: 3,
  },
  {
    key: 'sched',
    title: { zh: '阶段二 · 调度与算力', en: 'Phase 2 · Scheduling and compute' },
    desc: { zh: '为什么 Pod 落在这台机器，GPU 卡怎么切、怎么卖。', en: 'Why a Pod lands where it does, and how GPU cards are sliced and sold.' },
    from: 4,
    to: 5,
  },
  {
    key: 'prod',
    title: { zh: '阶段三 · 多租户与上线', en: 'Phase 3 · Multi-tenancy and going live' },
    desc: { zh: '把客户隔离开，再把服务安全地暴露到公网。', en: 'Isolate customers, then expose services to the internet safely.' },
    from: 6,
    to: 8,
  },
]

const groups = computed(() =>
  phases.map((phase) => ({
    ...phase,
    items: roadmap
      .filter((r) => r.index >= phase.from && r.index <= phase.to)
      .map((item) => {
        const chapter = chapters.find((c) => c.slug === item.slug)
        return { item, chapter, stats: chapter ? chapterStats(chapter) : null }
      }),
  })),
)

const totalMinutes = computed(() => chapters.reduce((a, c) => a + c.minutes, 0))
const totalExps = computed(() => chapters.reduce((a, c) => a + c.experiments.length, 0))
const totalQuiz = computed(() => chapters.reduce((a, c) => a + c.quiz.length, 0))

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
</script>

<template>
  <div class="cur-page">
    <header class="cur-hero">
      <RouterLink to="/" class="back-link">← {{ t('nav.backHome') }}</RouterLink>
      <h1>{{ l({ zh: '课程安排', en: 'Course outline' }) }}</h1>
      <p class="cur-sub">
        {{ l({ zh: '八章，从一个 Pod 讲到带证书的公网入口。每章都是：类比 → 动画 → 动手实验 → 小测验。', en: 'Eight chapters, from a single Pod to a public HTTPS entry point. Every chapter: analogy, animation, hands-on lab, quiz.' }) }}
      </p>
      <div class="cur-stats">
        <div><strong>{{ chapters.length }}</strong><span>{{ l({ zh: '章已上线', en: 'chapters live' }) }}</span></div>
        <div><strong>{{ totalExps }}</strong><span>{{ l({ zh: '个动手实验', en: 'labs' }) }}</span></div>
        <div><strong>{{ totalQuiz }}</strong><span>{{ l({ zh: '道测验', en: 'quiz questions' }) }}</span></div>
        <div><strong>~{{ Math.round(totalMinutes / 6) / 10 }}h</strong><span>{{ l({ zh: '预计学完', en: 'estimated' }) }}</span></div>
      </div>
    </header>

    <section v-for="group in groups" :key="group.key" class="cur-phase">
      <div class="cur-phase-head">
        <h2>{{ l(group.title) }}</h2>
        <p>{{ l(group.desc) }}</p>
      </div>

      <ol class="cur-list">
        <li v-for="row in group.items" :key="row.item.index" class="cur-item" :class="{ live: !!row.chapter, done: row.stats?.finished }">
          <div class="cur-rail">
            <span class="cur-dot">{{ pad(row.item.index) }}</span>
          </div>
          <div class="cur-card">
            <div class="cur-card-head">
              <span class="cur-icon">{{ row.item.icon }}</span>
              <h3>{{ row.chapter ? l(row.chapter.title) : l(row.item.title) }}</h3>
              <span v-if="row.chapter" class="cur-min">{{ row.chapter.minutes }} min</span>
              <span v-else class="badge dim">{{ t('home.soon') }}</span>
            </div>
            <p class="cur-desc">{{ row.chapter ? l(row.chapter.subtitle) : l(row.item.desc) }}</p>

            <template v-if="row.chapter">
              <div class="cur-block">
                <span class="cur-label">{{ l({ zh: '你会学到', en: 'You will learn' }) }}</span>
                <div class="cur-chips">
                  <span v-for="s in row.chapter.sections" :key="s.id" class="cur-chip">{{ l(s.heading) }}</span>
                </div>
              </div>
              <div class="cur-block">
                <span class="cur-label">{{ l({ zh: '你会动手做', en: 'You will do' }) }}</span>
                <ul class="cur-labs">
                  <li v-for="e in row.chapter.experiments" :key="e.id">
                    <RouterLink :to="experimentLocation(row.chapter.slug, e.id)">{{ l(e.title) }}</RouterLink>
                  </li>
                </ul>
              </div>
              <div class="cur-foot">
                <div class="cur-progress">
                  <div class="progress-bar tiny"><i :style="{ width: `${row.stats?.pct ?? 0}%` }" /></div>
                  <span>{{ row.stats?.done }}/{{ row.stats?.total }}</span>
                  <span v-if="row.stats?.quiz">· {{ t('quiz.title') }} {{ row.stats.quiz.score }}/{{ row.stats.quiz.total }}</span>
                </div>
                <RouterLink :to="chapterLocation(row.chapter)" class="ghost-btn small">
                  {{ quizDraft(row.chapter) || (row.stats?.started && !row.stats.finished) ? t('home.continue') : row.stats?.finished ? t('home.review') : t('home.start') }} →
                </RouterLink>
              </div>
            </template>
          </div>
        </li>
      </ol>
    </section>

    <footer class="cur-end">
      <RouterLink to="/sandbox" class="ghost-btn">{{ l({ zh: '学完之后：去真实集群沙箱试一次', en: 'After the course: try the real-cluster sandbox' }) }} →</RouterLink>
      <RouterLink to="/" class="ghost-btn">{{ t('nav.backHome') }}</RouterLink>
    </footer>
  </div>
</template>
