<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { l, t } from '../i18n'
import type { QuizQuestion } from '../content/types'

const props = defineProps<{ question: QuizQuestion; index: number; total: number }>()
const emit = defineEmits<{ (e: 'answered', correct: boolean): void }>()

const chosen = ref<number | null>(null)
const selected = ref<number[]>([])
const order = ref<number[]>([])
const revealed = ref(false)

watch(
  () => props.question,
  () => {
    chosen.value = null
    selected.value = []
    order.value = []
    revealed.value = false
  },
  { immediate: true },
)

const isCorrect = computed(() => {
  const q = props.question
  if (q.type === 'choice') return chosen.value === q.answer
  if (q.type === 'multi') {
    return q.answers.length === selected.value.length && q.answers.every((a) => selected.value.includes(a))
  }
  return order.value.length === q.items.length && order.value.every((item, position) => item === position)
})

const typeLabel = computed(() => {
  switch (props.question.type) {
    case 'multi':
      return l({ zh: '多选', en: 'multi-select' })
    case 'order':
      return l({ zh: '排序', en: 'order' })
    default:
      return l({ zh: '单选', en: 'single choice' })
  }
})

/** Deterministic shuffle so the correct order is never the displayed order. */
const shuffled = computed(() => {
  if (props.question.type !== 'order') return []
  const n = props.question.items.length
  return Array.from({ length: n }, (_v, i) => i).sort((a, b) => ((a * 37 + 11) % n) - ((b * 37 + 11) % n))
})

function pickChoice(i: number) {
  if (revealed.value) return
  chosen.value = i
  revealed.value = true
  emit('answered', props.question.type === 'choice' && i === props.question.answer)
}

function toggleMulti(i: number) {
  if (revealed.value) return
  selected.value = selected.value.includes(i) ? selected.value.filter((x) => x !== i) : [...selected.value, i]
}

function pickOrder(itemIndex: number) {
  if (revealed.value) return
  if (order.value.includes(itemIndex)) {
    order.value = order.value.filter((x) => x !== itemIndex)
    return
  }
  order.value = [...order.value, itemIndex]
}

function submit() {
  if (revealed.value) return
  revealed.value = true
  emit('answered', isCorrect.value)
}

const canSubmit = computed(() => {
  if (props.question.type === 'multi') return selected.value.length > 0
  if (props.question.type === 'order') return order.value.length === props.question.items.length
  return false
})

function optionClass(i: number) {
  const q = props.question
  if (!revealed.value) {
    if (q.type === 'multi') return { chosen: selected.value.includes(i) }
    return { chosen: chosen.value === i }
  }
  const correctSet =
    q.type === 'choice' ? [q.answer] : q.type === 'multi' ? q.answers : []
  const picked = q.type === 'multi' ? selected.value : chosen.value !== null ? [chosen.value] : []
  if (correctSet.includes(i)) return { correct: true }
  if (picked.includes(i)) return { wrong: true }
  return { dim: true }
}

function orderPosition(itemIndex: number): number | null {
  const pos = order.value.indexOf(itemIndex)
  return pos >= 0 ? pos + 1 : null
}
</script>

<template>
  <article class="quiz-card">
    <header class="quiz-head">
      <span class="quiz-badge">Q{{ index }} / {{ total }}</span>
      <span class="quiz-type">{{ typeLabel }}</span>
    </header>
    <p class="quiz-question">{{ l(question.q) }}</p>

    <div v-if="question.type === 'choice'" class="quiz-options">
      <button
        v-for="(option, i) in question.options"
        :key="i"
        class="quiz-option"
        :class="optionClass(i)"
        @click="pickChoice(i)"
      >
        <span class="quiz-letter">{{ String.fromCharCode(65 + i) }}</span>
        <span class="quiz-text">{{ l(option) }}</span>
      </button>
    </div>

    <div v-else-if="question.type === 'multi'" class="quiz-options">
      <button
        v-for="(option, i) in question.options"
        :key="i"
        class="quiz-option"
        :class="optionClass(i)"
        @click="toggleMulti(i)"
      >
        <span class="quiz-letter">{{ selected.includes(i) ? '✓' : String.fromCharCode(65 + i) }}</span>
        <span class="quiz-text">{{ l(option) }}</span>
      </button>
      <button v-if="!revealed" class="primary-btn small" :disabled="!canSubmit" @click="submit">
        {{ l({ zh: '核对答案', en: 'Check' }) }}
      </button>
    </div>

    <div v-else class="quiz-order">
      <p class="quiz-order-hint">
        {{ l({ zh: '按正确顺序依次点击（再点一次可取消）', en: 'Click the steps in the right order (click again to undo)' }) }}
      </p>
      <div class="quiz-options">
        <button
          v-for="itemIndex in shuffled"
          :key="itemIndex"
          class="quiz-option order-item"
          :class="[
            !revealed ? { chosen: order.includes(itemIndex) } : order.indexOf(itemIndex) === itemIndex ? { correct: true } : { wrong: true },
          ]"
          @click="pickOrder(itemIndex)"
        >
          <span class="quiz-letter order-badge">{{ orderPosition(itemIndex) ?? '·' }}</span>
          <span class="quiz-text">{{ l(question.items[itemIndex]) }}</span>
        </button>
      </div>
      <button v-if="!revealed" class="primary-btn small" :disabled="!canSubmit" @click="submit">
        {{ l({ zh: '核对答案', en: 'Check' }) }}
      </button>
    </div>

    <div v-if="revealed" class="quiz-explain" :class="isCorrect ? 'ok' : 'warn'">
      <div class="quiz-verdict">{{ isCorrect ? `✓ ${t('quiz.correct')}` : `× ${t('quiz.wrong')}` }}</div>
      <p>{{ l(question.explain) }}</p>
    </div>
  </article>
</template>
