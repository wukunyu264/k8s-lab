import type { Loc, LocList } from '../i18n'

export interface Section {
  id: string
  heading: Loc
  body: LocList
  analogy?: { title: Loc; text: Loc }
  code?: { title: Loc; yaml: string; caption?: Loc }
  anim?: 'lifecycle' | 'scheduler' | 'controlloop' | 'ingress' | 'tls'
  tip?: Loc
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
  /** pure predicate over simulator state */
  check: () => boolean
}

export type QuizQuestion =
  | {
      type: 'choice'
      q: Loc
      options: Loc[]
      answer: number
      explain: Loc
    }
  | {
      type: 'multi'
      q: Loc
      options: Loc[]
      answers: number[]
      explain: Loc
    }
  | {
      type: 'order'
      q: Loc
      /** items listed in the correct order; the UI shuffles them for display */
      items: Loc[]
      explain: Loc
    }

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
