<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, toRefs } from 'vue'
import { completionsFor, exec } from '../sim/kubectl'
import { terminalFocus, terminalRunner, terminalWriter } from '../sim/bus'
import { locale, t } from '../i18n'
import { appendTerminalLines, rememberTerminalCommand, terminalSession } from '../sim/session'
import type { TermLine } from '../sim/types'

const props = defineProps<{ chapterSlug: string }>()
const session = terminalSession(props.chapterSlug, welcome)
const { lines, history } = toRefs(session)
const input = ref('')
const histIndex = ref(-1)
const scroller = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)

const quick = [
  'kubectl get nodes -o wide',
  'kubectl get pods -A -o wide',
  'kubectl get deploy -A',
  'ls',
]

function welcome(): TermLine[] {
  const zh = locale.value === 'zh'
  return [
    { text: 'Kubernetes Lab — simulated cluster (control plane v1.31.2)', kind: 'heading' },
    {
      text: zh
        ? '这不是真实集群：命令由浏览器里的模拟器执行，随便折腾，不会产生账单。'
        : 'This is not a real cluster: commands run in a browser simulator, so nothing breaks and nothing bills.',
      kind: 'muted',
    },
    {
      text: zh ? '输入 help 看支持的命令，或点下面的常用命令。' : 'Type help to see the supported commands, or pick a quick command below.',
      kind: 'muted',
    },
    { text: '', kind: 'muted' },
  ]
}

function scroll() {
  nextTick(() => {
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
  })
}

function execute(raw: string) {
  const res = exec(raw, props.chapterSlug)
  if (res.clear) lines.value = []
  else appendTerminalLines(session, res.lines)
  rememberTerminalCommand(session, raw)
  histIndex.value = -1
  scroll()
}

function submit() {
  const raw = input.value.trim()
  input.value = ''
  if (!raw) return
  appendTerminalLines(session, [{ text: `$ ${raw}`, kind: 'cmd' }])
  execute(raw)
}

function run(cmd: string) {
  input.value = ''
  appendTerminalLines(session, [{ text: `$ ${cmd}`, kind: 'cmd' }])
  execute(cmd)
}

function historyUp() {
  if (!history.value.length) return
  if (histIndex.value === -1) histIndex.value = history.value.length - 1
  else histIndex.value = Math.max(0, histIndex.value - 1)
  input.value = history.value[histIndex.value] ?? ''
}

function historyDown() {
  if (histIndex.value === -1) return
  histIndex.value += 1
  if (histIndex.value >= history.value.length) {
    histIndex.value = -1
    input.value = ''
    return
  }
  input.value = history.value[histIndex.value] ?? ''
}

function complete() {
  const matches = completionsFor(input.value)
  if (!matches.length) return
  if (matches.length === 1) {
    input.value = matches[0]
    return
  }
  let prefix = matches[0]
  for (const m of matches) {
    while (!m.startsWith(prefix)) prefix = prefix.slice(0, -1)
  }
  input.value = prefix
  appendTerminalLines(session, [{ text: matches.join('    '), kind: 'muted' }])
  scroll()
}

function focus() {
  inputEl.value?.focus()
}

function clear() {
  lines.value = []
}

onMounted(() => {
  terminalRunner.value = run
  terminalFocus.value = focus
  terminalWriter.value = (newLines) => {
    appendTerminalLines(session, newLines)
    scroll()
  }
  if (window.innerWidth > 900) focus()
  scroll()
})

onUnmounted(() => {
  terminalRunner.value = null
  terminalFocus.value = null
  terminalWriter.value = null
})
</script>

<template>
  <div class="terminal" @click="focus">
    <div class="term-toolbar">
      <span class="term-label">{{ t('lab.terminal') }}</span>
      <div class="term-quick">
        <button
          v-for="cmd in quick"
          :key="cmd"
          class="chip-btn"
          :title="t('lab.clickToRun')"
          @click.stop="run(cmd)"
        >
          {{ cmd }}
        </button>
      </div>
      <button class="term-clear" :title="t('lab.clearTerminal')" @click.stop="clear">⌫</button>
    </div>

    <div ref="scroller" class="term-out">
      <div v-for="(line, i) in lines" :key="i" class="term-line" :class="line.kind">
        {{ line.text || '\u00a0' }}
      </div>
    </div>

    <div class="term-input-row">
      <span class="term-prompt">$</span>
      <input
        ref="inputEl"
        v-model="input"
        class="term-input"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        :placeholder="t('lab.termPlaceholder')"
        @keydown.enter.prevent="submit"
        @keydown.up.prevent="historyUp"
        @keydown.down.prevent="historyDown"
        @keydown.tab.prevent="complete"
      />
    </div>
  </div>
</template>
