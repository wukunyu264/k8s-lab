<script setup lang="ts">
import { computed, ref } from 'vue'
import QuizCard from './QuizCard.vue'
import { markQuizDone, quizResult } from '../composables/useProgress'
import { l, t } from '../i18n'
import type { Chapter } from '../content/types'

const props = defineProps<{ chapter: Chapter }>()

const index = ref(0)
const answered = ref(false)
const finished = ref(false)
const results = ref<boolean[]>([])

const total = computed(() => props.chapter.quiz.length)
const score = computed(() => results.value.filter(Boolean).length)
const best = computed(() => quizResult(props.chapter.slug))

function onAnswered(correct: boolean) {
  answered.value = true
  results.value[index.value] = correct
}

function next() {
  if (index.value + 1 >= total.value) {
    finished.value = true
    markQuizDone(props.chapter.slug, score.value, total.value)
    return
  }
  index.value += 1
  answered.value = false
}

function restart() {
  index.value = 0
  results.value = []
  answered.value = false
  finished.value = false
}

const allCorrect = computed(() => score.value === total.value)
</script>

<template>
  <section class="quiz-block">
    <header class="block-head">
      <div>
        <h2 class="block-title">{{ t('quiz.title') }}</h2>
        <p class="block-desc">{{ t('quiz.desc') }}</p>
      </div>
      <span class="quiz-count">{{ Math.min(index + 1, total) }} / {{ total }}</span>
    </header>

    <template v-if="!finished">
      <div class="quiz-dots">
        <span
          v-for="i in total"
          :key="i"
          class="quiz-dot"
          :class="{
            done: results[i - 1] === true,
            bad: results[i - 1] === false,
            current: i - 1 === index,
          }"
        />
      </div>

      <QuizCard
        :key="index"
        :question="chapter.quiz[index]"
        :index="index + 1"
        :total="total"
        @answered="onAnswered"
      />
      <button v-if="answered" class="primary-btn" @click="next">
        {{ index + 1 >= total ? t('quiz.done') : t('quiz.next') }} →
      </button>
    </template>

    <div v-else class="quiz-final">
      <div class="quiz-final-icon">{{ allCorrect ? '🏆' : '🎉' }}</div>
      <h3>{{ t('quiz.complete') }}</h3>
      <p class="quiz-final-score">{{ score }} / {{ total }}</p>
      <p class="quiz-final-note">
        {{ l({ zh: '成绩已记录，可在进度页查看。', en: 'Saved — see the progress page.' }) }}
        <template v-if="best">· {{ l({ zh: '最好成绩', en: 'best' }) }} {{ best.score }}/{{ best.total }}</template>
      </p>
      <div class="final-actions">
        <button class="ghost-btn" @click="restart">{{ l({ zh: '再测一次', en: 'Retry quiz' }) }}</button>
      </div>
    </div>
  </section>
</template>
