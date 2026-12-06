<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LabPanel from '../components/LabPanel.vue'
import { experimentAnchor } from '../composables/useProgress'
import { challengeById, challengeLocation, challengeSessionKey } from '../content/challenges'
import { l, t } from '../i18n'
import { labTab, runInTerminal, scrollLabIntoView } from '../sim/bus'
import { restartLabChallenge } from '../sim/session'

const route = useRoute()
const router = useRouter()
const challenge = computed(() => challengeById(route.params.id))
const steps = computed(() => challenge.value?.steps.map((step) => ({ label: step.label, done: step.check() })) ?? [])
const complete = computed(() => steps.value.length > 0 && steps.value.every((step) => step.done))
const hints = ref(0)
const runNumber = ref(0)
const shareState = ref<'idle' | 'copied' | 'manual'>('idle')
const shareInput = ref<HTMLInputElement | null>(null)
const shareUrl = computed(() => challenge.value
  ? new URL(router.resolve(challengeLocation(challenge.value.id)).href, window.location.href).href
  : '')
const localUrl = computed(() => shareUrl.value && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(shareUrl.value).hostname))

watch(challenge, () => {
  hints.value = 0
  shareState.value = 'idle'
})

async function copyLink() {
  const url = shareUrl.value
  if (!url) return
  try {
    await navigator.clipboard.writeText(url)
    if (shareUrl.value === url) shareState.value = 'copied'
  } catch {
    if (shareUrl.value !== url) return
    shareState.value = 'manual'
    await nextTick()
    shareInput.value?.select()
  }
}

function openEditor() {
  labTab.value = 'editor'
  scrollLabIntoView()
}

function restart() {
  if (!window.confirm(l({ zh: '重置当前挑战并重新布置故障？', en: 'Reset this challenge to its initial fault?' }))) return
  restartLabChallenge()
  hints.value = 0
  runNumber.value++
}
</script>

<template>
  <div v-if="challenge" :key="challenge.id" class="chapter challenge" data-testid="challenge">
    <div class="chapter-main challenge-brief">
      <header class="chapter-hero">
        <RouterLink :to="{ name: 'home', hash: '#challenges' }" class="back-link">← {{ l({ zh: '全部挑战', en: 'All challenges' }) }}</RouterLink>
        <h1>{{ l(challenge.title) }}</h1>
        <p class="chapter-sub">{{ l(challenge.situation) }}</p>
        <div class="challenge-actions">
          <button type="button" class="primary-btn small" @click="openEditor">{{ l({ zh: '打开修复 YAML', en: 'Open the YAML editor' }) }}</button>
          <button type="button" class="ghost-btn small" data-testid="challenge-share" @click="copyLink">
            {{ l({ zh: '复制挑战链接', en: 'Copy challenge link' }) }}
          </button>
          <button type="button" class="link-btn" @click="restart">{{ l({ zh: '重做挑战', en: 'Restart challenge' }) }}</button>
        </div>
        <div v-if="shareState !== 'idle'" class="challenge-share" role="status">
          <p v-if="shareState === 'copied'">{{ l({ zh: '已复制挑战链接。接收方会打开初始故障。', en: 'Link copied. Recipients open the initial fault.' }) }}</p>
          <input v-else ref="shareInput" class="challenge-url" :value="shareUrl" readonly
            :aria-label="l({ zh: '挑战链接', en: 'Challenge link' })" @focus="shareInput?.select()" />
          <p v-if="localUrl">{{ l({ zh: '当前是本机地址。发给同事时，请使用部署后的网站链接。', en: 'This link uses your local address. Share the hosted link with colleagues after deployment.' }) }}</p>
        </div>
      </header>

      <h2 class="block-title">{{ l({ zh: '通关条件', en: 'Completion checks' }) }}</h2>
      <ul class="exp-steps" aria-live="polite">
        <li v-for="(step, index) in steps" :key="index" :class="{ checked: step.done }">
          <span aria-hidden="true">{{ step.done ? '✓' : '○' }}</span>
          <strong>{{ l(step.label) }}</strong>
          <span>{{ step.done ? l({ zh: '已完成', en: 'Done' }) : l({ zh: '待完成', en: 'Pending' }) }}</span>
        </li>
      </ul>

      <div v-for="probe in challenge.commands" :key="probe.command" class="exp-cmd challenge-command">
        <code>{{ probe.command }}</code>
        <button type="button" class="run-btn" :aria-label="l(probe.label)" @click="runInTerminal(probe.command)">{{ t('exp.runThis') }} ▷</button>
      </div>

      <div class="challenge-hints">
        <button v-if="hints < challenge.hints.length" type="button" class="link-btn" @click="hints++">
          {{ hints ? l({ zh: '下一条提示', en: 'Next hint' }) : t('exp.showHint') }}
        </button>
        <ol v-if="hints" class="challenge-hint-list">
          <li v-for="(hint, index) in challenge.hints.slice(0, hints)" :key="index">{{ l(hint) }}</li>
        </ol>
      </div>

      <section v-if="complete" class="challenge-debrief" aria-live="polite">
        <h2>{{ l({ zh: '通关复盘', en: 'Challenge debrief' }) }}</h2>
        <dl>
          <dt>{{ l({ zh: '故障现象', en: 'Symptom' }) }}</dt>
          <dd>{{ l(challenge.debrief.symptom) }}</dd>
          <dt>{{ l({ zh: '定位证据', en: 'Evidence' }) }}</dt>
          <dd>{{ l(challenge.debrief.evidence) }}</dd>
          <dt>{{ l({ zh: '修复结果', en: 'Result' }) }}</dt>
          <dd>{{ l(challenge.debrief.result) }}</dd>
        </dl>
      </section>

      <RouterLink :to="{ name: 'chapter', params: { slug: challenge.chapter }, hash: `#${experimentAnchor(challenge.experiment)}` }" class="back-link">
        {{ l({ zh: '查看对应课程实验', en: 'Open the related course experiment' }) }} →
      </RouterLink>
    </div>

    <div class="lab-wrap">
      <LabPanel :key="`${challenge.id}-${runNumber}`" :chapter-slug="challengeSessionKey(challenge.id)" :reset-challenge="restart" />
    </div>
  </div>

  <div v-else class="not-found">
    <h1>{{ l({ zh: '找不到这个挑战', en: 'Challenge not found' }) }}</h1>
    <RouterLink :to="{ name: 'home', hash: '#challenges' }" class="primary-btn">{{ l({ zh: '查看全部挑战', en: 'Browse challenges' }) }}</RouterLink>
  </div>
</template>
