import { reactive, watch } from 'vue'
import { clearExperimentEvidence, clusterChanges, resetCluster, restoreCluster, snapshotCluster, tick } from './cluster'
import { labTab } from './bus'
import { editorYaml, switchEditorWorkspace } from './editorStore'
import { MANIFESTS, manifestYaml } from './manifests'
import type { TermLine } from './types'
import { INITIAL_PROGRESS_GENERATION, progress } from '../composables/useProgress'

const STORAGE_KEY = 'k8slab.session.v1'
const TERMINAL_LINES = 500
const TERMINAL_HISTORY = 100

interface TerminalSession {
  lines: TermLine[]
  history: string[]
}

const terminals = reactive<Record<string, TerminalSession>>({})
const snapshots = new Map<string, string>()
let courseSlugs: string[] = []
let activeChallenge: LabChallenge | undefined

interface LabChallenge {
  key: string
  manifest: string
  setup: () => void
}

export function terminalSession(chapter: string, welcome: () => TermLine[]) {
  terminals[chapter] ??= { lines: welcome(), history: [] }
  return terminals[chapter]
}

export function appendTerminalLines(session: TerminalSession, lines: TermLine[]) {
  session.lines.push(...lines.slice(-TERMINAL_LINES))
  if (session.lines.length > TERMINAL_LINES) session.lines.splice(0, session.lines.length - TERMINAL_LINES)
}

export function rememberTerminalCommand(session: TerminalSession, command: string) {
  const history = session.history
  if (history.at(-1) === command) return
  history.push(command)
  if (history.length > TERMINAL_HISTORY) history.shift()
}

function isTerminalSession(value: unknown): value is TerminalSession {
  const session = value as Partial<TerminalSession> | null
  return !!session && Array.isArray(session.lines) && Array.isArray(session.history) &&
    session.lines.every((line) => line && typeof line.text === 'string') &&
    session.history.every((command) => typeof command === 'string')
}

function storageKey() {
  return activeChallenge ? `${STORAGE_KEY}.${activeChallenge.key}` : STORAGE_KEY
}

function terminalKeys() {
  return activeChallenge ? [activeChallenge.key] : courseSlugs
}

function restoreSession(): boolean {
  try {
    const key = storageKey()
    const raw = snapshots.get(key) ?? sessionStorage.getItem(key) ?? (!activeChallenge ? localStorage.getItem(key) : null)
    if (!raw) return false
    const saved = JSON.parse(raw)
    if (saved?.version !== 1 || !restoreCluster(saved.cluster)) return false
    if (!activeChallenge && (saved.generation ?? INITIAL_PROGRESS_GENERATION) !== progress.generation) {
      clearExperimentEvidence()
    }

    for (const slug of terminalKeys()) {
      const terminal = saved.terminals?.[slug]
      if (!isTerminalSession(terminal)) continue
      terminals[slug] = {
        lines: terminal.lines.slice(-TERMINAL_LINES),
        history: terminal.history.slice(-TERMINAL_HISTORY),
      }
    }
    if (activeChallenge) {
      switchEditorWorkspace(typeof saved.yaml === 'string' ? saved.yaml : initialYaml(activeChallenge))
    }
    return true
  } catch {
    // A missing or invalid save leaves the simulator available.
    return false
  }
}

function saveSession() {
  const key = storageKey()
  const activeTerminals = Object.fromEntries(terminalKeys().map((slug) => [slug, terminals[slug]]))
  const saved = JSON.stringify({
    version: 1,
    generation: activeChallenge ? undefined : progress.generation,
    cluster: snapshotCluster(),
    terminals: activeTerminals,
    yaml: activeChallenge ? editorYaml.value : undefined,
  })
  snapshots.set(key, saved)
  try {
    sessionStorage.setItem(key, saved)
  } catch {
    // The in-memory snapshot can still resume within this visit.
  }
}

function initialYaml(challenge: LabChallenge) {
  const file = MANIFESTS.find((entry) => entry.path === challenge.manifest)
  return file ? manifestYaml(file) : ''
}

export function restartLabChallenge() {
  if (!activeChallenge) return
  resetCluster()
  delete terminals[activeChallenge.key]
  switchEditorWorkspace(initialYaml(activeChallenge))
  activeChallenge.setup()
  // Settle the initial workload before exposing the first command.
  for (let i = 0; i < 4; i++) tick()
  labTab.value = 'terminal'
  saveSession()
}

export function switchLabSession(challenge?: LabChallenge) {
  if (activeChallenge?.key === challenge?.key) return
  saveSession()
  activeChallenge = challenge
  labTab.value = 'terminal'
  if (!challenge) switchEditorWorkspace()
  if (restoreSession()) return
  if (challenge) restartLabChallenge()
  else resetCluster()
}

export function startLabSession(chapterSlugs: string[]) {
  courseSlugs = chapterSlugs
  restoreSession()
  watch(() => progress.generation, () => {
    if (!activeChallenge) clearExperimentEvidence()
  }, { flush: 'sync' })

  watch([clusterChanges, terminals], saveSession, { deep: true, flush: 'post' })
  watch(editorYaml, () => {
    if (activeChallenge) saveSession()
  }, { flush: 'post' })
}
