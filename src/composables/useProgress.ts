import { reactive } from 'vue'
import type { Chapter } from '../content/types'

const KEY = 'k8slab.progress.v3'
const LEGACY_KEY = 'k8slab.progress.v2'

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

interface ChapterProgress {
  experiments: Record<string, boolean>
  quiz?: QuizResult
  answers?: Record<string, QuestionResult>
  lastVisited?: number
  lastExperiment?: string
}

interface ProgressState {
  chapters: Record<string, ChapterProgress>
}

function emptyState(): ProgressState {
  return { chapters: {} }
}

function load(): ProgressState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ProgressState
      return { chapters: parsed.chapters ?? {} }
    }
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
  return emptyState()
}

export const progress = reactive<ProgressState>(load())

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress))
  } catch {
    /* ignore */
  }
}

function chapterEntry(slug: string): ChapterProgress {
  if (!progress.chapters[slug]) progress.chapters[slug] = { experiments: {} }
  return progress.chapters[slug]
}

export function isExperimentDone(slug: string, id: string): boolean {
  return progress.chapters[slug]?.experiments?.[id] === true
}

export function markExperiment(slug: string, id: string) {
  chapterEntry(slug).experiments[id] = true
  persist()
}

export function resetExperiment(slug: string, id: string) {
  const chapter = chapterEntry(slug)
  delete chapter.experiments[id]
  chapter.lastExperiment = id
  persist()
}

export function markQuizDone(slug: string, score: number, total: number) {
  const entry = chapterEntry(slug)
  const previous = entry.quiz
  entry.quiz = {
    score: previous ? Math.max(previous.score, score) : score,
    total,
    at: Date.now(),
  }
  persist()
}

export function quizResult(slug: string): QuizResult | undefined {
  return progress.chapters[slug]?.quiz
}

export function markQuizAnswer(slug: string, questionId: string, correct: boolean) {
  const entry = chapterEntry(slug)
  const answers = entry.answers ??= {}
  answers[questionId] = { correct, attempts: (answers[questionId]?.attempts ?? 0) + 1, at: Date.now() }
  persist()
}

export function missedQuestions(chapter: Chapter) {
  const answers = progress.chapters[chapter.slug]?.answers
  return chapter.quiz.filter((question) => answers?.[question.id]?.correct === false)
}

export function markVisited(slug: string) {
  chapterEntry(slug).lastVisited = Date.now()
  persist()
}

export function experimentAnchor(id: string): string {
  return `experiment-${id}`
}

export function markExperimentVisited(slug: string, id: string) {
  const entry = chapterEntry(slug)
  if (entry.lastExperiment === id) return
  entry.lastExperiment = id
  persist()
}

export function learningTarget(chapters: Chapter[]) {
  const recent = chapters
    .filter((chapter) => chapterStats(chapter).started)
    .sort((a, b) => (progress.chapters[b.slug]?.lastVisited ?? 0) - (progress.chapters[a.slug]?.lastVisited ?? 0))
  return recent.find((chapter) => !chapterStats(chapter).finished) ??
    chapters.find((chapter) => !chapterStats(chapter).finished) ??
    recent[0] ?? chapters[0]
}

export function chapterLocation(chapter: Chapter) {
  const stats = chapterStats(chapter)
  const last = progress.chapters[chapter.slug]?.lastExperiment
  let hash = ''
  if (!stats.finished) {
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
  progress.chapters = {}
  persist()
}

export function resetChapter(slug: string) {
  delete progress.chapters[slug]
  persist()
}
