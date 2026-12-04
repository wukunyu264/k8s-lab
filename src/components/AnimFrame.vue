<script setup lang="ts">
import { t } from '../i18n'

const props = defineProps<{
  title: string
  caption: string
  playing: boolean
  step: number
  steps: number
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'next'): void
  (e: 'seek', index: number): void
}>()
</script>

<template>
  <div class="anim">
    <div class="anim-bar">
      <span class="anim-title">{{ title }}</span>
      <div class="anim-controls">
        <div class="anim-dots">
          <button
            v-for="i in props.steps"
            :key="i"
            class="anim-dot"
            :class="{ on: i - 1 === props.step }"
            :aria-label="`${t('exp.title')} ${i}`"
            @click="emit('seek', i - 1)"
          />
        </div>
        <button class="anim-btn" :title="t('lab.pause')" @click="emit('toggle')">
          {{ props.playing ? '❚❚' : '▶' }}
        </button>
        <button class="anim-btn" :title="t('quiz.next')" @click="emit('next')">→</button>
      </div>
    </div>
    <div class="anim-body">
      <slot />
    </div>
    <p class="anim-caption">{{ props.caption }}</p>
  </div>
</template>
