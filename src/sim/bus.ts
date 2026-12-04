import { ref } from 'vue'
import type { TermLine } from './types'

/**
 * Tiny bridge so the experiment list can drive the lab panel that lives
 * elsewhere in the component tree.
 */
export const terminalRunner = ref<((cmd: string) => void) | null>(null)
export const terminalFocus = ref<(() => void) | null>(null)
export const labTab = ref<'terminal' | 'yaml' | 'editor'>('terminal')
export const terminalWriter = ref<((lines: TermLine[]) => void) | null>(null)

/** Appends arbitrary lines to the terminal history (used by the editor pane). */
export function writeTerminal(lines: TermLine[]) {
  terminalWriter.value?.(lines)
}

export function runInTerminal(cmd: string) {
  labTab.value = 'terminal'
  terminalRunner.value?.(cmd)
  scrollLabIntoView()
}

export function focusTerminal() {
  labTab.value = 'terminal'
  terminalFocus.value?.()
}

export function scrollLabIntoView() {
  if (typeof window === 'undefined') return
  if (window.innerWidth > 1180) return
  document.querySelector('.lab')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
