<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import TrafficFlow from '../components/TrafficFlow.vue'
import { chapters, roadmap } from '../content'
import { challenges, challengeLocation } from '../content/challenges'
import { chapterLocation, chapterStats, learningTarget, overallStats, quizDraft } from '../composables/useProgress'
import { l, t } from '../i18n'

const overall = computed(() => overallStats(chapters))

function statsFor(slug?: string) {
  const ch = chapters.find((c) => c.slug === slug)
  return ch ? chapterStats(ch) : null
}

function ctaLabel(slug?: string): string {
  const chapter = chapters.find((entry) => entry.slug === slug)
  if (!chapter) return t('home.soon')
  if (quizDraft(chapter)) return t('home.continue')
  const stats = chapterStats(chapter)
  if (stats.finished) return t('home.review')
  if (stats.started) return t('home.continue')
  return t('home.start')
}

const target = computed(() => learningTarget(chapters))

const features = [
  { key: 1, icon: '🧠' },
  { key: 2, icon: '🎬' },
  { key: 3, icon: '🖐️' },
  { key: 4, icon: '💥' },
]

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
</script>

<template>
  <div class="home">
    <section class="hero">
      <div class="hero-ambient" aria-hidden="true">
        <span class="orb orb-a" />
        <span class="orb orb-b" />
        <span class="orb orb-c" />
        <span class="hero-grid" />
      </div>

      <div class="hero-copy">
        <span class="hero-kicker">{{ t('home.hero.kicker') }}</span>
        <h1>{{ t('home.hero.title') }}</h1>
        <p class="hero-desc">{{ t('home.hero.desc') }}</p>
        <div class="hero-actions">
          <RouterLink :to="chapterLocation(target)" class="primary-btn">
            {{ overall.chaptersStarted ? ctaLabel(target.slug) : t('home.hero.cta') }} →
          </RouterLink>
          <RouterLink to="/curriculum" class="ghost-btn">{{ t('home.hero.secondary') }} →</RouterLink>
        </div>
        <div class="hero-progress-row">
          <div class="progress-bar"><i :style="{ width: `${overall.pct}%` }" /></div>
          <span class="progress-text">
            {{ overall.expsDone }} / {{ overall.expsTotal }} {{ t('exp.title') }} ·
            {{ overall.chaptersFinished }} / {{ overall.chaptersTotal }} {{ t('nav.chapters') }}
          </span>
        </div>
        <div class="hero-meta">
          <span>{{ l({ zh: `${chapters.length} 章已上线`, en: `${chapters.length} chapters live` }) }}</span>
          <span class="dot-sep">·</span>
          <span>{{ l({ zh: '中英文双语', en: 'bilingual' }) }}</span>
          <span class="dot-sep">·</span>
          <span>{{ l({ zh: '完全在浏览器里运行', en: 'runs entirely in the browser' }) }}</span>
        </div>
      </div>

      <div class="hero-visual" aria-hidden="true">
        <div class="hv-node">
          <div class="hv-head">
            <span class="hv-dot" />
            <span class="hv-name">gpu-node-01</span>
            <span class="hv-tag">8 × A100</span>
          </div>
          <div class="hv-cards">
            <span v-for="i in 8" :key="i" class="hv-card" :class="{ on: i <= 3 }" :style="{ '--d': `${i * 0.14}s` }" />
          </div>
          <div class="hv-pods">
            <span class="hv-pod">tenant-a-web</span>
            <span class="hv-pod alt">tenant-b-web</span>
            <span class="hv-pod ghost">+1 pending</span>
          </div>
        </div>
        <div class="hv-float"><code>kubectl apply -f tenant-a-app.yaml</code></div>
      </div>
    </section>

    <TrafficFlow />

    <section id="challenges" class="home-challenges">
      <header class="section-head">
        <div>
          <h2>{{ l({ zh: '动手排障', en: 'Troubleshooting challenges' }) }}</h2>
          <p>{{ l({ zh: '直接进入故障现场，用 kubectl 定位问题。', en: 'Open a preconfigured incident and diagnose it with kubectl.' }) }}</p>
        </div>
      </header>
      <div class="challenge-grid">
        <RouterLink v-for="challenge in challenges" :key="challenge.id" :to="challengeLocation(challenge.id)" class="map-card available">
          <h3>{{ l(challenge.title) }}</h3>
          <span class="map-cta">{{ l({ zh: '开始排障', en: 'Start the challenge' }) }} →</span>
        </RouterLink>
      </div>
    </section>

    <section id="map" class="map">
      <header class="section-head">
        <div>
          <h2>{{ t('home.map.title') }}</h2>
          <p>{{ t('home.map.desc') }}</p>
        </div>
        <RouterLink to="/curriculum" class="ghost-btn small">
          {{ l({ zh: '完整课程安排', en: 'Full course outline' }) }} →
        </RouterLink>
      </header>

      <div class="map-grid">
        <component
          :is="item.slug ? RouterLink : 'div'"
          v-for="item in roadmap"
          :key="item.index"
          :to="item.slug ? `/chapter/${item.slug}` : undefined"
          class="map-card"
          :class="{ available: !!item.slug, done: statsFor(item.slug)?.finished }"
        >
          <div class="map-head">
            <span class="map-num">{{ pad(item.index) }}</span>
            <span class="map-icon">{{ item.icon }}</span>
          </div>
          <h3>{{ l(item.title) }}</h3>
          <p class="map-desc">{{ l(item.desc) }}</p>
          <div v-if="item.slug" class="map-progress">
            <div class="progress-bar tiny"><i :style="{ width: `${statsFor(item.slug)?.pct ?? 0}%` }" /></div>
            <span>{{ statsFor(item.slug)?.done }}/{{ statsFor(item.slug)?.total }}</span>
          </div>
          <div class="map-foot">
            <span class="badge" :class="item.slug ? (statsFor(item.slug)?.finished ? 'done' : 'ok') : 'dim'">
              {{ item.slug ? (statsFor(item.slug)?.finished ? '✓ ' + t('home.finished') : t('home.available')) : t('home.soon') }}
            </span>
            <span class="map-cta">{{ ctaLabel(item.slug) }}<template v-if="item.slug"> →</template></span>
          </div>
        </component>
      </div>
    </section>

    <section class="features">
      <header class="section-head">
        <h2>{{ t('home.features.title') }}</h2>
      </header>
      <div class="feature-grid">
        <article v-for="f in features" :key="f.key" class="feature-card">
          <span class="feature-icon">{{ f.icon }}</span>
          <h3>{{ t(`home.feature.${f.key}.title`) }}</h3>
          <p>{{ t(`home.feature.${f.key}.desc`) }}</p>
        </article>
      </div>
    </section>

    <footer class="home-footer">
      <p>
        {{
          l({
            zh: '模拟器在浏览器里运行，不需要真实集群。命令行为与真实 kubectl 尽量一致，但状态、日志和 IP 都是模拟的。',
            en: 'The simulator runs in your browser — no real cluster needed. Command behaviour mirrors kubectl closely, but states, logs and IPs are simulated.',
          })
        }}
      </p>
    </footer>
  </div>
</template>
