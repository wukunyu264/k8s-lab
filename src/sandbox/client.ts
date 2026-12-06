import { ref, watch } from 'vue'

/**
 * Client for the local sandbox proxy (`sandbox/server.mjs`).
 *
 * The proxy is optional: when it is not running every call fails fast and the
 * UI falls back to the setup instructions. Nothing here ever talks to a
 * cluster directly — the browser only speaks to 127.0.0.1.
 */

const STORAGE_KEY = 'k8slab.sandbox.url'
export const DEFAULT_SANDBOX_URL = 'http://127.0.0.1:8787'

function load(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_SANDBOX_URL
  } catch {
    return DEFAULT_SANDBOX_URL
  }
}

export const sandboxUrl = ref<string>(load())

watch(sandboxUrl, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    /* ignore */
  }
})

export interface SandboxHealth {
  ok: boolean
  kubectl: boolean
  reachable: boolean
  namespace: string
  namespaceReady: boolean
  serverVersion: string | null
  context: string | null
  error: string | null
}

export interface CommandResult {
  ok: boolean
  stdout: string
  stderr: string
  status?: number
  blocked?: boolean
  reason?: string
  command?: string
}

function normalize(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 25_000, baseUrl = sandboxUrl.value): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${normalize(baseUrl)}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    })
    const text = await res.text()
    const body = text ? (JSON.parse(text) as T) : ({} as T)
    return body
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchHealth(baseUrl = sandboxUrl.value): Promise<SandboxHealth | { ok: false; error: string }> {
  try {
    return await request<SandboxHealth>('/api/health', { method: 'GET' }, 6000, baseUrl)
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof DOMException && err.name === 'AbortError'
          ? 'the proxy did not answer in time'
          : `cannot reach ${normalize(baseUrl)} — is the proxy running?`,
    }
  }
}

export async function runSandboxCommand(command: string, baseUrl?: string): Promise<CommandResult> {
  try {
    return await request<CommandResult>('/api/exec', { method: 'POST', body: JSON.stringify({ command }) }, undefined, baseUrl)
  } catch (err) {
    return { ok: false, stdout: '', stderr: `proxy unreachable: ${(err as Error).message}` }
  }
}

export async function applySandboxYaml(yaml: string, baseUrl?: string): Promise<CommandResult> {
  try {
    return await request<CommandResult>('/api/apply', { method: 'POST', body: JSON.stringify({ yaml }) }, undefined, baseUrl)
  } catch (err) {
    return { ok: false, stdout: '', stderr: `proxy unreachable: ${(err as Error).message}` }
  }
}

export async function resetSandbox(): Promise<CommandResult> {
  try {
    return await request<CommandResult>('/api/reset', { method: 'POST', body: '{}' })
  } catch (err) {
    return { ok: false, stdout: '', stderr: `proxy unreachable: ${(err as Error).message}` }
  }
}
