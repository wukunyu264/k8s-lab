import { reactive } from 'vue'
import type { Chapter } from '../content/types'

const KEY = 'k8slab.progress.v3'
const LEGACY_KEY = 'k8slab.progress.v2'

export interface QuizResult {
  score: number
  total: number
  at: number
}

interface ChapterProgress {
  experiments: Record<string, boolean>
  quiz?: QuizResult
  lastVisited?: number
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

export function markVisited(slug: string) {
  chapterEntry(slug).lastVisited = Date.now()
  persist()
}

export function lastVisitedChapter(): { slug: string; at: number } | null {
  let best: { slug: string; at: number } | null = null
  for (const [slug, entry] of Object.entries(progress.chapters)) {
    if (!entry.lastVisited) continue
    if (!best || entry.lastVisited > best.at) best = { slug, at: entry.lastVisited }
  }
  return best
}

export function chapterStats(ch: Chapter) {
  const total = ch.experiments.length
  const done = ch.experiments.filter((e) => isExperimentDone(ch.slug, e.id)).length
  const quiz = quizResult(ch.slug)
  return {
    done,
    total,
    pct: total ? Math.round((done / total) * 100) : 0,
    complete: done === total && total > 0,
    quiz,
    quizDone: !!quiz,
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
    if (stats.done > 0) chaptersStarted += 1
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
