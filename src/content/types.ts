import type { Loc, LocList } from '../i18n'

export interface Section {
  id: string
  heading: Loc
  body: LocList
  analogy?: { title: Loc; text: Loc }
  code?: { title: Loc; yaml: string; caption?: Loc }
  anim?: 'lifecycle' | 'scheduler' | 'controlloop' | 'ingress' | 'tls'
  tip?: Loc
  reference?: { title: Loc; url: string }
  /** optional table rendered inside the section */
  table?: { headers: LocList; rows: LocList[] }
}

export interface Experiment {
  id: string
  title: Loc
  goal: Loc
  /** one or more commands the learner can run with one click */
  commands: string[]
  hint: Loc
  moreHints?: Loc[]
  steps?: { label: Loc; check: () => boolean }[]
  restart?: () => void
  sandboxLab?: string
  /** pure predicate over simulator state */
  check: () => boolean
}

export type QuizQuestion = {
  id: string
  experimentId: string
  q: Loc
  explain: Loc
} & (
  | {
      type: 'choice'
      options: Loc[]
      answer: number
    }
  | {
      type: 'multi'
      options: Loc[]
      answers: number[]
    }
  | {
      type: 'order'
      /** items listed in the correct order; the UI shuffles them for display */
      items: Loc[]
    }
)

export interface Chapter {
  slug: string
  index: number
  title: Loc
  subtitle: Loc
  minutes: number
  sections: Section[]
  experiments: Experiment[]
  quiz: QuizQuestion[]
}
