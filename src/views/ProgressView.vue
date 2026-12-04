<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { chapters, roadmap } from '../content'
import { chapterStats, overallStats, progress, resetProgress } from '../composables/useProgress'
import { l, t } from '../i18n'

const overall = computed(() => overallStats(chapters))

const rows = computed(() =>
  chapters.map((ch) => {
    const stats = chapterStats(ch)
    const lastVisited = progress.chapters[ch.slug]?.lastVisited
    return {
      chapter: ch,
      stats,
      lastVisited,
      state: stats.finished ? 'finished' : stats.done > 0 || stats.quizDone ? 'progress' : 'new',
    }
  }),
)

const upcoming = roadmap.filter((item) => !item.slug)

function onReset() {
  if (window.confirm(l({ zh: '确定清空全部学习进度？', en: 'Clear all learning progress?' }) as string)) {
    resetProgress()
  }
}

function when(ts?: number): string {
  if (!ts) return '—'
  const diff = Date.now() - ts
  if (diff < 60_000) return l({ zh: '刚刚', en: 'just now' }) as string
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`
  return `${Math.round(diff / 86_400_000)}d`
}
</script>

<template>
  <div class="progress-page">
    <header class="progress-hero">
      <RouterLink to="/" class="back-link">← {{ t('nav.backHome') }}</RouterLink>
      <h1>{{ l({ zh: '学习进度', en: 'Your progress' }) }}</h1>
      <p class="progress-sub">
        {{ l({ zh: '进度存在这台设备的浏览器里，换设备不会同步。', en: 'Stored in this browser only — it does not sync across devices.' }) }}
      </p>

      <div class="progress-summary">
        <div class="summary-ring">
          <svg viewBox="0 0 120 120" class="ring">
            <circle cx="60" cy="60" r="52" class="ring-track" />
            <circle
              v-if="overall.pct > 0"
              cx="60"
              cy="60"
              r="52"
              class="ring-value"
              :style="{ strokeDasharray: `${(overall.pct / 100) * 327} 327` }"
            />
          </svg>
          <div class="ring-label">
            <strong>{{ overall.pct }}%</strong>
            <span>{{ l({ zh: '总进度', en: 'overall' }) }}</span>
          </div>
        </div>
        <div class="summary-stats">
          <div class="summary-item">
            <strong>{{ overall.expsDone }}/{{ overall.expsTotal }}</strong>
            <span>{{ t('exp.title') }}</span>
          </div>
          <div class="summary-item">
            <strong>{{ overall.chaptersFinished }}/{{ overall.chaptersTotal }}</strong>
            <span>{{ l({ zh: '章节完成', en: 'chapters done' }) }}</span>
          </div>
          <div class="summary-item">
            <strong>{{ rows.filter((r) => r.stats.quizDone).length }}</strong>
            <span>{{ l({ zh: '测验已做', en: 'quizzes taken' }) }}</span>
          </div>
        </div>
      </div>
    </header>

    <section class="progress-list">
      <article v-for="row in rows" :key="row.chapter.slug" class="progress-row" :class="row.state">
        <div class="pr-index">{{ String(row.chapter.index).padStart(2, '0') }}</div>
        <div class="pr-main">
          <h3>{{ l(row.chapter.title) }}</h3>
          <div class="pr-bars">
            <div class="pr-bar-row">
              <span class="pr-label">{{ t('exp.title') }}</span>
              <div class="progress-bar tiny"><i :style="{ width: `${row.stats.pct}%` }" /></div>
              <span class="pr-value">{{ row.stats.done }}/{{ row.stats.total }}</span>
            </div>
            <div class="pr-bar-row">
              <span class="pr-label">{{ t('quiz.title') }}</span>
              <div class="progress-bar tiny">
                <i
                  :style="{
                    width: row.stats.quiz ? `${(row.stats.quiz.score / row.stats.quiz.total) * 100}%` : '0%',
                  }"
                />
              </div>
              <span class="pr-value">
                {{ row.stats.quiz ? `${row.stats.quiz.score}/${row.stats.quiz.total}` : '—' }}
              </span>
            </div>
          </div>
        </div>
        <div class="pr-meta">
          <span class="pr-when">{{ when(row.lastVisited) }}</span>
          <span class="badge" :class="row.state === 'finished' ? 'done' : row.state === 'progress' ? 'ok' : 'dim'">
            {{
              row.state === 'finished'
                ? l({ zh: '已完成', en: 'done' })
                : row.state === 'progress'
                  ? l({ zh: '进行中', en: 'in progress' })
                  : l({ zh: '未开始', en: 'not started' })
            }}
          </span>
          <RouterLink :to="`/chapter/${row.chapter.slug}`" class="ghost-btn small">
            {{ row.state === 'finished' ? t('home.review') : row.state === 'progress' ? t('home.continue') : t('home.start') }}
          </RouterLink>
        </div>
      </article>
    </section>

    <section class="upcoming">
      <h2>{{ l({ zh: '接下来', en: 'Up next' }) }}</h2>
      <ul>
        <li v-for="item in upcoming" :key="item.index">
          <span class="up-num">{{ String(item.index).padStart(2, '0') }}</span>
          <span class="up-icon">{{ item.icon }}</span>
          <span class="up-title">{{ l(item.title) }}</span>
          <span class="up-desc">{{ l(item.desc) }}</span>
          <span class="badge dim">{{ t('home.soon') }}</span>
        </li>
      </ul>
    </section>

    <footer class="progress-footer">
      <RouterLink to="/" class="ghost-btn">{{ t('nav.backHome') }}</RouterLink>
      <button class="link-btn danger" @click="onReset">{{ l({ zh: '清空全部进度', en: 'Reset all progress' }) }}</button>
    </footer>
  </div>
</template>
