export function ageOf(createdAt: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - createdAt) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

export function cpuText(v: number): string {
  if (!v) return '0'
  return v < 1 ? `${Math.round(v * 1000)}m` : `${Math.round(v * 100) / 100}`
}

export function memText(v: number): string {
  return `${Math.round(v * 10) / 10}Gi`
}

export function pct(frac: number): string {
  return `${Math.round(frac * 100)}%`
}

const NS_PALETTE = ['#5eead4', '#a78bfa', '#f472b6', '#fbbf24', '#60a5fa', '#4ade80']

export function nsColor(ns: string): string {
  if (ns === 'tenant-a') return NS_PALETTE[0]
  if (ns === 'tenant-b') return NS_PALETTE[1]
  if (ns === 'default') return '#94a3b8'
  let hash = 0
  for (let i = 0; i < ns.length; i++) hash = (hash * 31 + ns.charCodeAt(i)) % 9973
  return NS_PALETTE[hash % NS_PALETTE.length]
}
