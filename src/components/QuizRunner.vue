<script setup lang="ts">
import { computed, ref } from 'vue'
import QuizCard from './QuizCard.vue'
import { markQuizAnswer, markQuizDone, missedQuestions, quizResult } from '../composables/useProgress'
import { l, t } from '../i18n'
import type { Chapter } from '../content/types'

const props = defineProps<{ chapter: Chapter; review: string }>()

function selectedQuestions() {
  if (!props.review) return props.chapter.quiz
  if (props.review === 'missed') return missedQuestions(props.chapter)
  return missedQuestions(props.chapter).filter((question) => question.id === props.review)
}

const questions = ref(selectedQuestions())
const index = ref(0)
const answered = ref(false)
const finished = ref(false)
const results = ref<boolean[]>([])

const total = computed(() => questions.value.length)
const score = computed(() => results.value.filter(Boolean).length)
const best = computed(() => quizResult(props.chapter.slug))

function onAnswered(correct: boolean) {
  answered.value = true
  results.value[index.value] = correct
  markQuizAnswer(props.chapter.slug, questions.value[index.value].id, correct)
}

function next() {
  if (index.value + 1 >= total.value) {
    finished.value = true
    if (!props.review) markQuizDone(props.chapter.slug, score.value, total.value)
    return
  }
  index.value += 1
  answered.value = false
}

function restart() {
  questions.value = selectedQuestions()
  index.value = 0
  results.value = []
  answered.value = false
  finished.value = false
}

const allCorrect = computed(() => score.value === total.value)
</script>

<template>
  <section id="quiz" class="quiz-block">
    <header class="block-head">
      <div>
        <h2 class="block-title">{{ review ? l({ zh: '错题重练', en: 'Retry missed questions' }) : t('quiz.title') }}</h2>
        <p v-if="!review" class="block-desc">{{ t('quiz.desc') }}</p>
      </div>
      <span v-if="total" class="quiz-count">{{ Math.min(index + 1, total) }} / {{ total }}</span>
    </header>

    <div v-if="!total" class="quiz-final">
      <p>{{ l({ zh: '这次没有待复习的题目。', en: 'There are no questions left to review here.' }) }}</p>
      <RouterLink :to="{ name: 'progress', hash: '#quiz-review' }" class="ghost-btn">
        {{ l({ zh: '返回错题本', en: 'Back to missed questions' }) }}
      </RouterLink>
    </div>
    <template v-else-if="!finished">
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
        :question="questions[index]"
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
        {{ review ? l({ zh: '答对的题目已移出错题本。', en: 'Correctly answered questions have been removed from your review list.' }) : l({ zh: '成绩已记录，可在进度页查看。', en: 'Your score is saved on the progress page.' }) }}
        <template v-if="!review && best">· {{ l({ zh: '最好成绩', en: 'best' }) }} {{ best.score }}/{{ best.total }}</template>
      </p>
      <div class="final-actions">
        <button v-if="!review || !allCorrect" class="ghost-btn" @click="restart">{{ l({ zh: '再测一次', en: 'Retry quiz' }) }}</button>
        <RouterLink v-if="review || !allCorrect" :to="{ name: 'progress', hash: '#quiz-review' }" class="ghost-btn">
          {{ l({ zh: '查看错题本', en: 'View missed questions' }) }}
        </RouterLink>
      </div>
    </div>
  </section>
</template>
