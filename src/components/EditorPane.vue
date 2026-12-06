<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { MANIFESTS, manifestYaml } from '../sim/manifests'
import { applyEditorYaml, editorError, editorYaml, setEditorYaml } from '../sim/editorStore'
import { selectionDoc } from '../sim/inspect'
import { cluster } from '../sim/cluster'
import { writeTerminal } from '../sim/bus'
import { highlightYaml, toYaml } from '../sim/yaml'
import { l } from '../i18n'
import type { TermLine } from '../sim/types'

const props = defineProps<{ chapterSlug: string }>()

const highlightEl = ref<HTMLElement | null>(null)
const gutterEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
const result = ref<TermLine[] | null>(null)
const loadPick = ref('')

const html = computed(() => highlightYaml(editorYaml.value))
const lineCount = computed(() => editorYaml.value.split('\n').length)
const lines = computed(() => Array.from({ length: lineCount.value }, (_v, i) => i + 1))

function syncScroll() {
  if (!inputEl.value) return
  if (highlightEl.value) {
    highlightEl.value.scrollTop = inputEl.value.scrollTop
    highlightEl.value.scrollLeft = inputEl.value.scrollLeft
  }
  if (gutterEl.value) gutterEl.value.scrollTop = inputEl.value.scrollTop
}

function insertTab() {
  const el = inputEl.value
  if (!el) return
  const start = el.selectionStart
  const end = el.selectionEnd
  const next = `${editorYaml.value.slice(0, start)}  ${editorYaml.value.slice(end)}`
  editorYaml.value = next
  nextTick(() => {
    el.selectionStart = el.selectionEnd = start + 2
  })
}

function apply() {
  const res = applyEditorYaml(props.chapterSlug)
  result.value = res.lines
  writeTerminal([
    { text: '$ kubectl apply -f editor.yaml', kind: 'cmd' },
    ...res.lines,
  ])
}

function loadSelection() {
  const doc = selectionDoc(cluster.selection)
  if (!doc) return
  setEditorYaml(toYaml(doc.doc))
  result.value = null
}

function loadManifest(path: string) {
  const file = MANIFESTS.find((m) => m.path === path)
  if (!file) return
  setEditorYaml(manifestYaml(file))
  result.value = null
}

function onLoadPick() {
  if (loadPick.value === '__selection__') loadSelection()
  else if (loadPick.value) loadManifest(loadPick.value)
  loadPick.value = ''
}

const hasSelection = computed(() => !!selectionDoc(cluster.selection))

onMounted(() => {
  syncScroll()
})
</script>

<template>
  <div class="editor-pane">
    <div class="editor-toolbar">
      <span class="editor-file">editor.yaml</span>
      <select v-model="loadPick" class="editor-select" @change="onLoadPick">
        <option value="">{{ l({ zh: '载入…', en: 'Load…' }) }}</option>
        <option value="__selection__" :disabled="!hasSelection">
          {{ l({ zh: '选中的对象', en: 'selected object' }) }}
        </option>
        <optgroup :label="l({ zh: '示例文件', en: 'sample files' })">
          <option v-for="file in MANIFESTS" :key="file.path" :value="file.path">{{ file.path }}</option>
        </optgroup>
      </select>
      <button class="apply-btn" @click="apply">{{ l({ zh: '应用', en: 'Apply' }) }} ⌘↵</button>
    </div>

    <div class="editor-body">
      <div ref="gutterEl" class="editor-gutter">
        <span v-for="n in lines" :key="n">{{ n }}</span>
      </div>
      <div class="editor-area">
        <pre ref="highlightEl" class="editor-highlight" v-html="html + '\n'" />
        <textarea
          ref="inputEl"
          v-model="editorYaml"
          class="editor-input"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          wrap="off"
          @scroll="syncScroll"
          @keydown.tab.prevent="insertTab"
          @keydown.ctrl.enter.prevent="apply"
          @keydown.meta.enter.prevent="apply"
        />
      </div>
    </div>

    <div class="editor-footer">
      <p v-if="editorError" class="editor-error">✗ {{ editorError.message }}</p>
      <template v-else-if="result">
        <p v-for="(line, i) in result" :key="i" class="editor-out" :class="line.kind">{{ line.text }}</p>
      </template>
      <p v-else class="editor-hint">
        {{ l({ zh: '改 YAML，按 ⌘/Ctrl + Enter 应用。也可以 `kubectl apply -f editor.yaml`。', en: 'Edit the YAML, then ⌘/Ctrl + Enter. `kubectl apply -f editor.yaml` works too.' }) }}
      </p>
    </div>
  </div>
</template>
