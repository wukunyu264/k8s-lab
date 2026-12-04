import { onMounted, onUnmounted, ref } from 'vue'

export function useStepper(count: () => number, ms = 1700) {
  const step = ref(0)
  const playing = ref(true)
  let timer: number | undefined

  function next() {
    step.value = (step.value + 1) % count()
  }

  function prev() {
    step.value = (step.value - 1 + count()) % count()
  }

  function seek(i: number) {
    step.value = i
    playing.value = false
  }

  function toggle() {
    playing.value = !playing.value
  }

  onMounted(() => {
    timer = window.setInterval(() => {
      if (playing.value) next()
    }, ms)
  })

  onUnmounted(() => window.clearInterval(timer))

  return { step, playing, next, prev, seek, toggle }
}
