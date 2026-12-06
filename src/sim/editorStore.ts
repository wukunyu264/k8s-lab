import { ref, watch } from 'vue'
import { applyDocs, cluster, setSelection } from './cluster'
import { YamlParseError, parseYamlDocs, validateDocs } from './yamlParse'
import type { TermLine } from './types'

const STORAGE_KEY = 'k8slab.editor.v2'

export const DEFAULT_EDITOR_YAML = `# editor.yaml — 改完按 Ctrl / ⌘ + Enter 应用
# doc: https://kubernetes.io/docs/concepts/
apiVersion: v1
kind: Pod
metadata:
  name: my-job
  namespace: tenant-a
  labels:
    app: my-job
spec:
  containers:
    - name: trainer
      image: registry.local/pytorch:2.4-cuda12
      resources:
        limits:
          cpu: "2"
          memory: 8Gi
          nvidia.com/gpu: 1
`

function load(): string {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY)
    if (saved && saved.trim()) return saved
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_EDITOR_YAML
}

export const editorYaml = ref<string>(load())
export const editorError = ref<{ line: number; message: string } | null>(null)
export const editorDirty = ref(false)
let courseYaml = editorYaml.value
let editingChallenge = false

watch(editorYaml, (value) => {
  editorDirty.value = true
  if (editingChallenge) return
  courseYaml = value
  try {
    sessionStorage.setItem(STORAGE_KEY, value)
  } catch {
    /* ignore */
  }
}, { flush: 'sync' })

export function switchEditorWorkspace(challengeYaml?: string) {
  editingChallenge = challengeYaml !== undefined
  setEditorYaml(challengeYaml ?? courseYaml)
}

export interface EditorApplyResult {
  ok: boolean
  lines: TermLine[]
}

export function applyEditorYaml(chapter?: string): EditorApplyResult {
  let docs: Record<string, any>[]
  try {
    docs = parseYamlDocs(editorYaml.value)
  } catch (err) {
    const message = err instanceof YamlParseError ? err.message : `yaml: ${(err as Error).message}`
    const line = err instanceof YamlParseError ? err.line : 0
    editorError.value = { line, message }
    return { ok: false, lines: [{ text: message, kind: 'err' }] }
  }
  const invalid = validateDocs(docs)
  if (invalid) {
    editorError.value = { line: 0, message: invalid }
    return { ok: false, lines: [{ text: invalid, kind: 'err' }] }
  }
  const res = applyDocs(docs, 'kubectl apply -f editor.yaml', chapter)
  editorError.value = res.ok ? null : { line: 0, message: res.lines[0]?.text ?? 'apply failed' }
  if (res.ok) {
    cluster.stats.editorApplies += 1
    editorDirty.value = false
    const first = docs[0]
    const namespace = first?.metadata?.namespace ?? 'default'
    const name = String(first?.metadata?.name ?? '')
    if (first.kind === 'Deployment') setSelection({ kind: 'deployment', name, namespace })
    else if (first.kind === 'Service') setSelection({ kind: 'service', name, namespace })
    else if (first.kind === 'Pod') setSelection({ kind: 'pod', name, namespace })
  }
  return { ok: res.ok, lines: res.lines }
}

export function setEditorYaml(text: string) {
  editorYaml.value = text
  editorError.value = null
  editorDirty.value = false
}
