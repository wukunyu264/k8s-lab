import { reactive } from 'vue'
import type { Chapter } from '../content/types'

const KEY = 'k8slab.progress.v4'
const PREVIOUS_KEY = 'k8slab.progress.v3'
const LEGACY_KEY = 'k8slab.progress.v2'
export const INITIAL_PROGRESS_GENERATION = 'initial'

export interface QuizResult {
  score: number
  total: number
  at: number
}

interface QuestionResult {
  correct: boolean
  attempts: number
  at: number
}

export interface QuizDraft {
  questionIds: string[]
  index: number
  responses: number[][]
  results: (boolean | null)[]
}

interface ChapterProgress {
  experiments: Record<string, boolean>
  quiz?: QuizResult
  answers?: Record<string, QuestionResult>
  quizDraft?: QuizDraft
  lastVisited?: number
  lastExperiment?: string
}

interface ProgressState {
  generation: string
  chapters: Record<string, ChapterProgress>
}

function emptyState(): ProgressState {
  return { generation: INITIAL_PROGRESS_GENERATION, chapters: {} }
}

function readStorage(includeLegacy = false): ProgressState | undefined {
  try {
    const raw = localStorage.getItem(KEY) ?? (includeLegacy ? localStorage.getItem(PREVIOUS_KEY) : null)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProgressState> | null
      if (parsed?.chapters && typeof parsed.chapters === 'object' && !Array.isArray(parsed.chapters)) {
        return { generation: typeof parsed.generation === 'string' ? parsed.generation : INITIAL_PROGRESS_GENERATION, chapters: parsed.chapters }
      }
    }
    if (!includeLegacy) return
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy) {
      const old = JSON.parse(legacy) as { experiments?: Record<string, Record<string, boolean>>; quiz?: Record<string, boolean> }
      const migrated: ProgressState = emptyState()
      for (const [slug, experiments] of Object.entries(old.experiments ?? {})) {
        migrated.chapters[slug] = { experiments: { ...experiments } }
      }
      return migrated
    }
  } catch {
    /* storage unavailable or corrupt */
  }
}

export const progress = reactive<ProgressState>(readStorage(true) ?? emptyState())

function changeProgress(change: (state: ProgressState) => void) {
  const generation = progress.generation
  const commit = () => {
    const latest = readStorage() ?? progress
    if (latest.generation === generation) change(latest)
    try {
      localStorage.setItem(KEY, JSON.stringify(latest))
    } catch {
      // Progress remains available in this tab if storage is disabled.
    }
    Object.assign(progress, latest)
  }
  try {
    if (typeof window !== 'undefined' && navigator.locks) {
      let entered = false
      void navigator.locks.request(KEY, () => {
        entered = true
        commit()
      }).catch(() => { if (!entered) commit() })
      return
    }
  } catch {
    // Use the synchronous read-modify-write path when locks are unavailable.
  }
  commit()
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY && event.key !== null) return
    Object.assign(progress, readStorage() ?? emptyState())
  })
}

function chapterEntry(state: ProgressState, slug: string): ChapterProgress {
  state.chapters[slug] ??= { experiments: {} }
  return state.chapters[slug]
}

export function isExperimentDone(slug: string, id: string): boolean {
  return progress.chapters[slug]?.experiments?.[id] === true
}

export function markExperiment(slug: string, id: string) {
  changeProgress((state) => { chapterEntry(state, slug).experiments[id] = true })
}

export function resetExperiment(slug: string, id: string) {
  changeProgress((state) => {
    const chapter = chapterEntry(state, slug)
    delete chapter.experiments[id]
    chapter.lastExperiment = id
  })
}

export function markQuizDone(slug: string, score: number, total: number) {
  changeProgress((state) => {
    const entry = chapterEntry(state, slug)
    entry.quiz = { score: Math.max(entry.quiz?.score ?? 0, score), total, at: Date.now() }
    delete entry.quizDraft
  })
}

export function quizResult(slug: string): QuizResult | undefined {
  return progress.chapters[slug]?.quiz
}

export function markQuizAnswer(slug: string, questionId: string, correct: boolean) {
  changeProgress((state) => {
    const answers = chapterEntry(state, slug).answers ??= {}
    answers[questionId] = { correct, attempts: (answers[questionId]?.attempts ?? 0) + 1, at: Date.now() }
  })
}

export function quizDraft(chapter: Chapter): QuizDraft | undefined {
  const draft = progress.chapters[chapter.slug]?.quizDraft
  if (Array.isArray(draft?.questionIds) && draft.questionIds.length === chapter.quiz.length &&
      draft.questionIds.every((id, index) => id === chapter.quiz[index].id) &&
      Number.isInteger(draft.index) && draft.index >= 0 && draft.index < chapter.quiz.length &&
      Array.isArray(draft.responses) && Array.isArray(draft.results)) return draft
}

export function saveQuizDraft(slug: string, draft?: QuizDraft) {
  const saved = draft && JSON.parse(JSON.stringify(draft)) as QuizDraft
  changeProgress((state) => {
    const entry = chapterEntry(state, slug)
    if (saved) entry.quizDraft = saved
    else delete entry.quizDraft
  })
}

export function missedQuestions(chapter: Chapter) {
  const answers = progress.chapters[chapter.slug]?.answers
  return chapter.quiz.filter((question) => answers?.[question.id]?.correct === false)
}

export function markVisited(slug: string) {
  changeProgress((state) => { chapterEntry(state, slug).lastVisited = Date.now() })
}

export function experimentAnchor(id: string): string {
  return `experiment-${id}`
}

export function markExperimentVisited(slug: string, id: string) {
  if (progress.chapters[slug]?.lastExperiment === id) return
  changeProgress((state) => { chapterEntry(state, slug).lastExperiment = id })
}

export function experimentLocation(slug: string, id: string) {
  return { name: 'chapter', params: { slug }, hash: `#${experimentAnchor(id)}` }
}

export function learningTarget(chapters: Chapter[]) {
  const recent = chapters
    .filter((chapter) => chapterStats(chapter).started)
    .sort((a, b) => (progress.chapters[b.slug]?.lastVisited ?? 0) - (progress.chapters[a.slug]?.lastVisited ?? 0))
  return recent.find((chapter) => quizDraft(chapter) || !chapterStats(chapter).finished) ??
    chapters.find((chapter) => !chapterStats(chapter).finished) ??
    recent[0] ?? chapters[0]
}

export function chapterLocation(chapter: Chapter) {
  const stats = chapterStats(chapter)
  const last = progress.chapters[chapter.slug]?.lastExperiment
  let hash = quizDraft(chapter) ? '#quiz' : ''
  if (!hash && !stats.finished) {
    const unfinished = chapter.experiments.filter((exp) => !isExperimentDone(chapter.slug, exp.id))
    const target = unfinished.find((exp) => exp.id === last) ?? (stats.done || last ? unfinished[0] : undefined)
    if (target) hash = `#${experimentAnchor(target.id)}`
    else if (stats.complete) hash = '#quiz'
  }
  return { name: 'chapter', params: { slug: chapter.slug }, hash }
}

export function chapterStats(ch: Chapter) {
  const total = ch.experiments.length
  const done = ch.experiments.filter((e) => isExperimentDone(ch.slug, e.id)).length
  const quiz = quizResult(ch.slug)
  const started = done > 0 || !!quiz || !!progress.chapters[ch.slug]?.lastVisited
  return {
    done,
    total,
    pct: total ? Math.round((done / total) * 100) : 0,
    complete: done === total && total > 0,
    quiz,
    quizDone: !!quiz,
    started,
    finished: done === total && total > 0 && !!quiz,
  }
}

export function overallStats(chapters: Chapter[]) {
  let expsDone = 0
  let expsTotal = 0
  let chaptersStarted = 0
  let chaptersFinished = 0
  for (const ch of chapters) {
    const stats = chapterStats(ch)
    expsDone += stats.done
    expsTotal += stats.total
    if (stats.started) chaptersStarted += 1
    if (stats.finished) chaptersFinished += 1
  }
  return {
    expsDone,
    expsTotal,
    chaptersStarted,
    chaptersFinished,
    chaptersTotal: chapters.length,
    pct: expsTotal ? Math.round((expsDone / expsTotal) * 100) : 0,
  }
}

export function resetProgress() {
  changeProgress((state) => {
    state.chapters = {}
    state.generation = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
  })
}

export function resetChapter(slug: string) {
  changeProgress((state) => { delete state.chapters[slug] })
}
