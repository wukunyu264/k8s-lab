/**
 * Screenshot helper (development only).
 *
 *   node test/shot.mjs 1440 900 "http://127.0.0.1:5173/#/chapter/pod" /tmp/out.png
 *   node test/shot.mjs 390 844 "http://127.0.0.1:5173/#/chapter/pod" /tmp/mobile.png
 *   node test/shot.mjs 1440 900 "<url>" /tmp/out.png sel "#experiments"
 *   node test/shot.mjs 1440 900 "<url>" /tmp/out.png scroll 1400
 *   node test/shot.mjs 1440 900 "<url>" /tmp/out.png run "kubectl apply -f a.yaml;sleep;kubectl get pods"
 *   node test/shot.mjs 1440 900 "<url>" /tmp/out.png probe "document.querySelector('.hero').getBoundingClientRect()"
 *
 * Requires `pnpm dev` to be running. Prints viewport metrics and any element
 * wider than the viewport, which makes layout regressions easy to spot.
 */
import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

import { join } from 'node:path'
import { findChromium, tempDirectory } from './chromium.mjs'
const W = Number(process.argv[2] ?? 390)
const H = Number(process.argv[3] ?? 844)
const URL = process.argv[4] ?? 'http://127.0.0.1:5173/#/chapter/pod'
const OUT = process.argv[5] ?? join(tempDirectory('k8slab-shot-'), `k8slab-${W}.png`)
const profile = tempDirectory('k8lab-shot-profile-')
const PORT = 9300 + (W % 50)

const chrome = spawn(
  findChromium(),
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--window-size=${W},${H}`,
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
)

let target
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
    if (target) break
  } catch {}
  await sleep(200)
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let id = 0
const pend = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pend.has(m.id)) {
    const p = pend.get(m.id)
    pend.delete(m.id)
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result)
  }
})
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const i = ++id
    pend.set(i, { resolve, reject })
    ws.send(JSON.stringify({ id: i, method, params }))
  })
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
  return r.result.value
}

await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', {
  width: W,
  height: H,
  deviceScaleFactor: 2,
  mobile: W < 700,
})
await send('Page.navigate', { url: URL })
await sleep(2500)
if (process.argv[6] === 'scroll') {
  await ev(`window.scrollTo(0, ${Number(process.argv[7] ?? 700)})`)
  await sleep(500)
}
if (process.argv[6] === 'probe') {
  const result = await ev(String(process.argv[7] ?? 'null'))
  console.log(JSON.stringify(result, null, 2))
}
if (process.argv[6] === 'run') {
  const commands = String(process.argv[7] ?? '').split(';').filter(Boolean)
  for (const cmd of commands) {
    if (cmd.trim() === 'sleep') {
      await sleep(1500)
      continue
    }
    await ev(`(() => {
      const el = document.querySelector('.term-input')
      if (!el) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, ${JSON.stringify(cmd)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      return true
    })()`)
    await sleep(1100)
  }
  await sleep(800)
}
if (process.argv[6] === 'sel') {
  await ev(`(document.querySelector(${JSON.stringify(process.argv[7])})?.scrollIntoView({ block: 'start' }), window.scrollBy(0, -80), 1)`)
  await sleep(600)
}

const offendersExpr = [
  "(() => {",
  "  const vw = window.innerWidth",
  "  return [...document.querySelectorAll('body *')]",
  "    .filter((el) => el.getBoundingClientRect().width > vw + 1)",
  "    .slice(0, 14)",
  "    .map((el) => el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ').filter(Boolean).join('.') + ' -> ' + Math.round(el.getBoundingClientRect().width))",
  "})()",
].join('\n')
const offenders = await ev(offendersExpr)
console.log('offenders:', offenders)

const metrics = await ev(`({
  innerWidth: window.innerWidth,
  scrollWidth: document.documentElement.scrollWidth,
  chapterCols: getComputedStyle(document.querySelector('.chapter') ?? document.body).gridTemplateColumns,
})`)
console.log(JSON.stringify(metrics))

const { data } = await send('Page.captureScreenshot', { format: 'png' })
await writeFile(OUT, Buffer.from(data, 'base64'))
console.log('wrote', OUT)
chrome.kill('SIGKILL')
process.exit(0)
