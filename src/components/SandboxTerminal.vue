<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { runSandboxCommand } from '../sandbox/client'
import { l } from '../i18n'
import type { TermLine } from '../sim/types'

const lines = ref<TermLine[]>([])
const input = ref('')
const history = ref<string[]>([])
const historyIndex = ref(-1)
const busy = ref(false)
const outRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)

function scroll() {
  nextTick(() => {
    if (outRef.value) outRef.value.scrollTop = outRef.value.scrollHeight
  })
}

function push(text: string, kind?: TermLine['kind']) {
  lines.value.push({ text, kind })
}

async function run(rawCommand: string) {
  const raw = rawCommand.trim()
  if (!raw || busy.value) return
  input.value = ''
  push(`$ ${raw}`, 'cmd')
  scroll()
  busy.value = true
  const res = await runSandboxCommand(raw)
  busy.value = false
  if (res.blocked) {
    push(`⛔ ${res.reason ?? 'blocked by the sandbox proxy'}`, 'err')
  } else {
    if (res.stdout.trim()) res.stdout.trimEnd().split('\n').forEach((line) => push(line))
    if (res.stderr.trim()) res.stderr.trimEnd().split('\n').forEach((line) => push(line, 'err'))
    if (!res.stdout.trim() && !res.stderr.trim()) push('(no output)', 'muted')
    push(res.ok ? '✓' : `✗ exit ${res.status ?? 1}`, res.ok ? 'ok' : 'err')
  }
  if (history.value[history.value.length - 1] !== raw) history.value.push(raw)
  historyIndex.value = -1
  scroll()
}

function submit() {
  void run(input.value)
}

function historyUp() {
  if (!history.value.length) return
  historyIndex.value = historyIndex.value === -1 ? history.value.length - 1 : Math.max(0, historyIndex.value - 1)
  input.value = history.value[historyIndex.value] ?? ''
}

function historyDown() {
  if (historyIndex.value === -1) return
  historyIndex.value += 1
  if (historyIndex.value >= history.value.length) {
    historyIndex.value = -1
    input.value = ''
    return
  }
  input.value = history.value[historyIndex.value] ?? ''
}

const quick = ['kubectl get pods', 'kubectl get deploy', 'kubectl get svc', 'kubectl get events', 'kubectl version']

onMounted(() => {
  push(l({ zh: '已连接真实集群。这里执行的是真的 kubectl。', en: 'Connected to a real cluster. These are real kubectl calls.' }) as string, 'heading')
  push(
    l({
      zh: '只能访问沙箱命名空间；delete 真会删掉东西（可以点右下角「重置」恢复）。',
      en: 'Only the sandbox namespace is reachable; delete really deletes (use Reset on the right to start over).',
    }) as string,
    'muted',
  )
  inputRef.value?.focus()
})

defineExpose({ run })
</script>

<template>
  <div class="terminal sandbox-terminal">
    <div class="term-toolbar">
      <span class="term-label">kubectl · LIVE</span>
      <div class="term-quick">
        <button v-for="cmd in quick" :key="cmd" class="chip-btn" @click="run(cmd)">{{ cmd }}</button>
      </div>
      <span v-if="busy" class="sandbox-busy">…</span>
    </div>
    <div ref="outRef" class="term-out">
      <div v-for="(line, i) in lines" :key="i" class="term-line" :class="line.kind">
        {{ line.text || '\u00a0' }}
      </div>
    </div>
    <div class="term-input-row">
      <span class="term-prompt">$</span>
      <input
        ref="inputRef"
        v-model="input"
        class="term-input"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        placeholder="kubectl get pods"
        @keydown.enter.prevent="submit"
        @keydown.up.prevent="historyUp"
        @keydown.down.prevent="historyDown"
      />
    </div>
  </div>
</template>
