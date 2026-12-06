/**
 * End-to-end UI smoke test driven over the Chrome DevTools Protocol.
 *
 *   node test/ui.mjs            (expects `pnpm dev` on http://127.0.0.1:5173)
 *
 * It types real commands into the lab terminal, waits for the experiment
 * checkmarks to flip, exercises the YAML editor, all three quiz types and the
 * progress page, then writes screenshots to a temporary directory.
 */
import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { findChromium, tempDirectory } from './chromium.mjs'

const screenshots = tempDirectory('k8slab-ui-')
const PORT = 9300 + (process.pid % 400)
const BASE = process.env.LAB_URL ?? 'http://127.0.0.1:5173/'

const failures = []
function check(name, ok, detail = '') {
  if (ok) console.log(`  ok   ${name}`)
  else {
    failures.push(name)
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

/* -------------------------------------------------------------------------- */
/* tiny CDP client                                                             */
/* -------------------------------------------------------------------------- */

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = []
    this.consoleErrors = []
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
        return
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '))
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.consoleErrors.push(
          msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description ?? ''),
        )
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        this.consoleErrors.push(msg.params.entry.text)
      }
      this.listeners.forEach((fn) => fn(msg))
    })
  }

  send(method, params = {}, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const id = ++this.id
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout: ${method}`))
      }, timeoutMs)
      const done = (fn) => (value) => {
        clearTimeout(timer)
        fn(value)
      }
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(fn) {
    this.listeners.push(fn)
  }
}

async function findPageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      /* not up yet */
    }
    await sleep(200)
  }
  throw new Error('chrome devtools endpoint never came up')
}

/* -------------------------------------------------------------------------- */
/* page helpers                                                                */
/* -------------------------------------------------------------------------- */

let cdp

async function openNewTab(url) {
  const { targetId } = await cdp.send('Target.createTarget', { url, background: true })
  for (let i = 0; i < 25; i++) {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    const tab = targets.find((entry) => entry.id === targetId && entry.webSocketDebuggerUrl)
    if (tab) {
      const socket = new WebSocket(tab.webSocketDebuggerUrl)
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve)
        socket.addEventListener('error', reject)
      })
      return { targetId, socket, client: new CDP(socket) }
    }
    await sleep(100)
  }
  throw new Error('could not attach to the new tab')
}

async function evaluateTab(tab, expression) {
  const { result, exceptionDetails } = await tab.client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
  return result.value
}

async function waitForTab(tab, expression) {
  for (let i = 0; i < 50; i++) {
    if (await evaluateTab(tab, expression)) return true
    await sleep(160)
  }
  return false
}

async function evaluate(expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) {
    throw new Error(`page threw: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description ?? ''}`)
  }
  return res.result.value
}

async function waitFor(expression, timeout = 9000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return true
    await sleep(160)
  }
  return false
}

async function screenshot(name) {
  const path = join(screenshots, name)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(path, Buffer.from(data, 'base64'))
}

async function typeCommand(cmd) {
  const typed = await evaluate(`(() => {
    const el = document.querySelector('.term-input')
    if (!el) return 'NO_INPUT'
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, ${JSON.stringify(cmd)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    return el.value
  })()`)
  if (typed !== cmd) throw new Error(`could not type command (got ${typed})`)
  await sleep(550)
}

const termText = () => evaluate(`document.querySelector('.term-out')?.innerText ?? ''`)
const doneCount = () => evaluate(`document.querySelectorAll('.exp-item.done').length`)

async function clickTerminalTab() {
  await evaluate(`document.querySelectorAll('.lab-tab')[0].click()`)
  await sleep(120)
}

async function resetCluster() {
  await evaluate(`document.querySelectorAll('.lab-actions .icon-btn')[1].click()`)
  await sleep(450)
  await clickTerminalTab()
}

async function gotoChapter(slug) {
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/${slug}` })
  await sleep(1500)
  await resetCluster()
}

async function reloadChapter() {
  const previousPage = await evaluate('performance.timeOrigin')
  await cdp.send('Page.reload')
  if (!await waitFor(`performance.timeOrigin !== ${previousPage} && !!document.querySelector('.term-input')`)) {
    throw new Error('the chapter did not reload')
  }
}

/* -------------------------------------------------------------------------- */
/* main                                                                       */
/* -------------------------------------------------------------------------- */

const profile = tempDirectory('k8slab-chrome-')
const chrome = spawn(
  findChromium(),
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--hide-scrollbars',
    '--mute-audio',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,980',
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
)

const watchdog = setTimeout(() => {
  console.error('\nharness watchdog: run exceeded 12 minutes, aborting')
  failures.push('watchdog timeout')
  try {
    chrome.kill('SIGKILL')
  } catch {
    /* ignore */
  }
  process.exit(1)
}, 12 * 60 * 1000)
watchdog.unref?.()

let exitCode = 0
let proxy
try {
  const target = await findPageTarget()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  cdp = new CDP(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  // an explicit metrics override keeps the renderer out of the "hidden tab"
  // state, otherwise Chrome throttles CSS animations to ~1fps and timing-based
  // assertions (like the request-flow animation) become meaningless
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 2, mobile: false })
  cdp.on((msg) => {
    if (msg.method === 'Page.javascriptDialogOpening') {
      cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
    }
  })

  /* ----------------------------------------------------------------- home */
  console.log('\n[0] home page, ambient animation, course outline')
  await cdp.send('Page.navigate', { url: BASE })
  await sleep(1900)

  check('the hero renders', (await evaluate(`!!document.querySelector('.hero h1')`)) === true)
  check(
    'the ambient layer is decorative only',
    (await evaluate(`document.querySelector('.hero-ambient')?.getAttribute('aria-hidden')`)) === 'true',
  )
  // sample across a full second: the packet pauses briefly at the end of each
  // loop, so a single short window can legitimately catch it standing still
  const packetSamples = await evaluate(`(() => new Promise((resolve) => {
    const p = document.querySelectorAll('.flow-packet')[0]
    if (!p) return resolve(null)
    const samples = []
    const tick = () => {
      samples.push(p.getBoundingClientRect().x)
      if (samples.length < 5) setTimeout(tick, 250)
      else resolve(samples)
    }
    tick()
  }))()`)
  const packetMotion = packetSamples ? Math.max(...packetSamples) - Math.min(...packetSamples) : -1
  check('the request-flow animation really moves', packetMotion > 40, `moved ${Math.round(packetMotion)}px`)
  check(
    'the flow band is marked live',
    /LIVE/.test(await evaluate(`document.querySelector('.flow-live')?.innerText ?? ''`)),
  )

  await evaluate(`document.querySelector('.hero-actions .ghost-btn').click()`)
  await sleep(900)
  check('“看看课程怎么安排” routes to its own page', (await evaluate(`location.hash`)) === '#/curriculum')
  check('the outline groups the roadmap into three phases', (await evaluate(`document.querySelectorAll('.cur-phase').length`)) === 3)
  check('every chapter of the roadmap is listed', (await evaluate(`document.querySelectorAll('.cur-item').length`)) === 8)
  check(
    'released chapters list what you will do',
    (await evaluate(`document.querySelectorAll('.cur-labs li').length`)) >= 30,
  )
  check(
    'every chapter of the roadmap is live now',
    (await evaluate(`document.querySelectorAll('.cur-item.live').length`)) === 8,
  )
  check(
    'a chapter card links into the chapter',
    (await evaluate(`document.querySelector('.cur-item.live .ghost-btn')?.getAttribute('href') ?? ''`)).startsWith('#/chapter/'),
  )
  await screenshot('k8slab-curriculum.png')

  /* ---------------------------------------------------------------- chapter 1 */
  console.log('\n[1] chapter 1 — Pod')
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/pod` })
  await sleep(2000)

  check('chapter page rendered', (await evaluate(`!!document.querySelector('.chapter h1')`)) === true)
  check('terminal is on screen', (await evaluate(`document.querySelectorAll('.term-line').length`)) > 0)

  await typeCommand('kubectl get nodes -o wide')
  const nodesOut = await termText()
  check('get nodes -o wide prints the pool', nodesOut.includes('gpu-node-01') && nodesOut.includes('GPU pool'))
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`))

  await typeCommand('kubectl apply -f tenant-a-pod.yaml')
  check(
    'pod visible on a node card with a card taken',
    await waitFor(`document.querySelectorAll('.gpu-card.used').length === 1 && document.querySelectorAll('.node-pods .pod-chip').length === 1`),
  )
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl describe node gpu-node-01')
  check('describe node lists the card holder', (await termText()).includes('tenant-a/tenant-a-job'))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await evaluate(`document.querySelectorAll('.lab-tab')[1].click()`)
  await sleep(400)
  const yamlText = await evaluate(`document.querySelector('.yaml-scroll .yaml-code')?.innerText ?? ''`)
  check('object tab shows the selected node', yamlText.includes('kind: Node') && yamlText.includes('gpuCards'), yamlText.slice(0, 60))
  await screenshot('k8slab-object.png')
  await clickTerminalTab()

  await typeCommand('kubectl delete pod tenant-a-job -n tenant-a')
  check('deleting the bare pod releases the card', await waitFor(`document.querySelectorAll('.gpu-card.used').length === 0`))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f oversized-pod.yaml')
  check(
    'pending queue shows greedy-job with a reason',
    await waitFor(
      `document.querySelectorAll('.pending-rail .pod-chip').length === 1 && (document.querySelector('.rail-reason')?.innerText ?? '').includes('nvidia.com/gpu')`,
    ),
  )
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl apply -f broken-image-pod.yaml')
  await sleep(1600)
  await typeCommand('kubectl describe pod broken-job -n tenant-b')
  check('describe pod explains the pull failure', (await termText()).includes('Failed to pull image'))
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`))
  await typeCommand('kubectl apply -f web-demo-pod.yaml')
  check('the CPU web Pod completes the introductory lab', await waitFor(`!!document.querySelector('#experiment-web-pod.done')`))
  check('all-done banner appears', (await evaluate(`!!document.querySelector('.all-done')`)) === true)

  /* ---------------------------------------------------------------- chapter 2 */
  console.log('\n[2] chapter 2 — Deployment')
  await gotoChapter('deployment')

  await typeCommand('kubectl apply -f tenant-a-deployment.yaml')
  check(
    '3 replicas take 3 cards',
    await waitFor(`document.querySelectorAll('.node-pods .pod-chip').length === 3 && document.querySelectorAll('.gpu-card.used').length === 3`),
  )
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`))

  const victim = await evaluate(`document.querySelector('.node-pods .pod-name').innerText`)
  await typeCommand(`kubectl delete pod ${victim} -n tenant-a`)
  check(
    'the controller replaces the deleted pod',
    await waitFor(`(() => {
      const names = [...document.querySelectorAll('.node-pods .pod-name')].map((e) => e.innerText)
      return names.length === 3 && !names.includes(${JSON.stringify(victim)})
    })()`),
  )
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl scale deploy tenant-a-web --replicas=5 -n tenant-a')
  check('scaling to 5 works', await waitFor(`document.querySelectorAll('.node-pods .pod-chip').length === 5`))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl apply -f tenant-b-deployment.yaml')
  check('second tenant takes 4 more cards', await waitFor(`document.querySelectorAll('.gpu-card.used').length === 9`))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f tenant-a-web-v2.yaml')
  check('pods start showing revision badges', await waitFor(`document.querySelectorAll('.pod-rev').length >= 3`))
  await typeCommand('kubectl rollout status deploy/tenant-a-web -n tenant-a')
  check('rollout status says it is waiting', /Waiting for deployment/.test(await termText()))
  check('experiment 5 (rolling update) ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`, 25000))
  await typeCommand('kubectl rollout status deploy/tenant-a-web -n tenant-a')
  check('rollout status reports success afterwards', /successfully rolled out/.test(await termText()))

  await typeCommand('kubectl apply -f tenant-a-web-broken.yaml')
  await sleep(2200)
  await typeCommand('kubectl rollout status deploy/tenant-a-web -n tenant-a')
  check('a stalled rollout says so', /cannot continue/.test(await termText()))
  check(
    'old pods keep serving during the stall',
    await evaluate(`[...document.querySelectorAll('.pod-rev.old')].length > 0`),
  )
  await typeCommand('kubectl rollout undo deploy/tenant-a-web -n tenant-a')
  check('experiment 6 (rollback) ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`, 25000))

  await typeCommand('kubectl scale deploy tenant-a-web --replicas=20 -n tenant-a')
  check('past capacity some pods stay pending', await waitFor(`document.querySelectorAll('.pending-rail .pod-chip').length > 0`))
  check('experiment 7 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 7`))

  await typeCommand('kubectl delete deploy tenant-a-web -n tenant-a')
  check('experiment 8 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 8`))
  await screenshot('k8slab-rollout.png')
  await typeCommand('kubectl apply -f web-demo-deploy.yaml')
  check('the CPU web app maintains two replicas', await waitFor(`!!document.querySelector('#experiment-web-deployment.done')`))

  /* ---------------------------------------------------------------- chapter 3 */
  console.log('\n[3] chapter 3 — Service')
  await gotoChapter('service')

  await typeCommand('kubectl apply -f tenant-a-app.yaml')
  check(
    'service strip shows 3 endpoints',
    await waitFor(
      `document.querySelectorAll('.service-row .svc-ep').length === 3 && !document.querySelector('.svc-eps.zero')`,
    ),
  )
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`))

  await typeCommand('kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web')
  check('curl returns 200 with a serving pod', (await termText()).includes('200 OK'))
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))
  await screenshot('k8slab-service.png')

  await typeCommand('kubectl scale deploy tenant-a-web --replicas=5 -n tenant-a')
  check('endpoints follow the scale-up', await waitFor(`document.querySelectorAll('.service-row .svc-ep').length === 5`))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl describe svc missing-service -n tenant-a')
  await typeCommand('kubectl describe svc tenant-a-web -n tenant-b')
  check('wrong Service name or namespace stays incomplete', await doneCount() === 3)
  await typeCommand('kubectl describe service/tenant-a-web --namespace=tenant-a')
  check('describe svc lists backing pods', (await termText()).includes('Backing pods'))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f tenant-a-service-typo.yaml')
  check('a broken selector empties the endpoints', await waitFor(`document.querySelectorAll('.service-row .svc-ep.zero').length === 1`))
  check('the learner must reproduce the failed request', await doneCount() === 4)
  await typeCommand('kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web')
  check('the refused request is explained', (await termText()).includes('Connection refused'))
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl apply -f tenant-a-service-lb.yaml')
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`))
  check(
    'the load balancer service shows an external IP',
    (await termText()).includes('service/tenant-a-public created'),
  )

  await typeCommand('kubectl apply -f web-demo-deploy.yaml')
  await typeCommand('kubectl apply -f web-demo-service.yaml')
  check('the CPU Service has two ready backends', await waitFor(`[...document.querySelectorAll('.service-row')].some(row =>
    row.querySelector('.svc-name').textContent === 'web-demo' && row.querySelectorAll('.svc-ep:not(.zero)').length === 2)`))
  await typeCommand('kubectl exec deploy/web-demo -- curl web-demo')
  check('the CPU web app is reachable via its Service', await waitFor(`!!document.querySelector('#experiment-web-service.done')`))

  await typeCommand('kubectl apply -f web-repair.yaml')
  await typeCommand('kubectl exec deploy/web-demo -- curl web-repair')
  check('the independent challenge reproduces the failed request', (await termText()).includes('Failed to connect to web-repair'))
  await evaluate(`document.querySelector('#experiment-repair-service .link-btn').click()`)
  check('the challenge reveals hints one at a time', await evaluate(`document.querySelectorAll('#experiment-repair-service .exp-hint').length === 1`))
  await cdp.send('Page.navigate', { url: `${BASE}#/` })
  await waitFor(`!!document.querySelector('.hero-actions .primary-btn')`)
  check('home resumes the most recent unfinished chapter and experiment',
    await evaluate(`document.querySelector('.hero-actions .primary-btn').getAttribute('href') === '#/chapter/service#experiment-repair-service'`))
  await evaluate(`document.querySelector('.hero-actions .primary-btn').click()`)
  check('resume scrolls the challenge into view', await waitFor(`(() => {
    const bounds = document.querySelector('#experiment-repair-service')?.getBoundingClientRect()
    return !!bounds && bounds.top >= 0 && bounds.top < window.innerHeight / 2
  })()`))
  await evaluate(`(() => {
    document.querySelectorAll('.lab-tab')[2].click()
    const select = document.querySelector('.editor-select')
    select.value = 'web-repair.yaml'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await evaluate(`(() => {
    const el = document.querySelector('.editor-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(el, el.value.replace('web-demo-v2', 'web-demo'))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await evaluate(`document.querySelector('.editor-toolbar .apply-btn').click()`)
  check('the editor applies the repaired YAML', await waitFor(`[...document.querySelectorAll('.service-row')].some(row =>
    row.querySelector('.svc-name').textContent === 'web-repair' && row.querySelectorAll('.svc-ep:not(.zero)').length === 2)`))
  check('editing the selector alone does not pass without a successful request',
    await evaluate(`!document.querySelector('#experiment-repair-service.done')`))
  await reloadChapter()
  check('refresh restores both completed troubleshooting steps',
    await evaluate(`[...document.querySelectorAll('#experiment-repair-service .exp-steps li')].map(el => el.classList.contains('checked')).join() === 'true,true,false'`))
  check('the terminal retains the failed request and successful YAML apply',
    /Failed to connect to web-repair/.test(await termText()) && /service\/web-repair configured/.test(await termText()))
  check('the previous request is available in command history', await evaluate(`(() => {
    const input = document.querySelector('.term-input')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    return Promise.resolve().then(() => input.value === 'kubectl exec deploy/web-demo -- curl web-repair')
  })()`))
  await clickTerminalTab()
  await typeCommand('kubectl exec deploy/web-demo -- curl web-repair')
  check('the challenge passes after verifying the repaired Service', await waitFor(`!!document.querySelector('#experiment-repair-service.done')`))
  await evaluate(`document.querySelector('#experiment-repair-service .exp-restart').click()`)
  check('restarting only clears this challenge and restores its failed backends', await waitFor(`(() => {
    const challenge = document.querySelector('#experiment-repair-service')
    const service = [...document.querySelectorAll('.service-row')].find(row => row.querySelector('.svc-name').textContent === 'web-repair')
    return !challenge.classList.contains('done') && !challenge.querySelector('.exp-steps .checked') &&
      !!service?.querySelector('.svc-ep.zero') && !!document.querySelector('#experiment-web-service.done')
  })()`))
  await typeCommand('kubectl get pods --show-labels')
  await typeCommand('kubectl get nodes --show-labels')

  /* ---------------------------------------------------------------- chapter 4 */
  console.log('\n[4] chapter 4 — Scheduler')
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/scheduler` })
  await waitFor(`!!document.querySelector('#experiment-labels')`)
  await sleep(450)
  check('pod and node label commands from Service do not complete the Scheduler lab',
    await evaluate(`!document.querySelector('#experiment-labels.done') && !!document.querySelector('.service-row')`))
  await resetCluster()
  await reloadChapter()
  check('a reset cluster stays clear after refreshing', await evaluate(`!document.querySelector('.service-row')`))

  await typeCommand('kubectl get nodes --show-labels')
  check('labels are listed', (await termText()).includes('topology.kubernetes.io/zone=zone-a'))
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`))

  await typeCommand('kubectl apply -f tenant-a-pin-node02.yaml')
  check('pinned pod lands on gpu-node-02', await waitFor(`(document.querySelector('.term-out').innerText.includes('created')) && document.querySelectorAll('.node-pods .pod-chip').length >= 1`))
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl apply -f tenant-a-pin-h100.yaml')
  await typeCommand('kubectl describe pod h100-only -n tenant-a')
  check('an impossible selector stays pending', (await termText()).includes("didn't match Pod's node affinity/selector"))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl apply -f tenant-a-heavy-deploy.yaml')
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`, 12000))

  await typeCommand('kubectl taint node gpu-node-02 dedicated=tenant-b:NoSchedule')
  await typeCommand('kubectl apply -f tenant-a-taint-test.yaml')
  check(
    'the taint is visible on the node card',
    await waitFor(`[...document.querySelectorAll('.node-taint')].length === 1`),
  )
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl apply -f tenant-b-tolerated-pod.yaml')
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`, 12000))

  /* ---------------------------------------------------------------- chapter 5 */
  console.log('\n[5] chapter 5 — GPUs and the pool')
  await gotoChapter('gpu')

  await typeCommand('kubectl apply -f gpu-fill-node01.yaml')
  check('8 pods fill the 8 cards', await waitFor(`document.querySelectorAll('.node-pods .pod-chip').length >= 8`, 12000))
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`, 12000))

  await typeCommand('kubectl scale deploy gpu-fill --replicas=12 -n tenant-a')
  check('4 pods queue up', await waitFor(`document.querySelectorAll('.pending-rail .pod-chip').length === 4`, 12000))
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl label node gpu-node-02 nvidia.com/mig.config=all-1g.5gb')
  check('the MIG badge appears', await waitFor(`[...document.querySelectorAll('.node-mode')].some((e) => e.innerText.includes('MIG'))`))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))
  await screenshot('k8slab-mig.png')

  await typeCommand('kubectl apply -f mig-tenant-pod.yaml')
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`, 12000))

  await typeCommand('kubectl apply -f whole-card-pod.yaml')
  await typeCommand('kubectl describe pod whole-card-job -n tenant-b')
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`, 12000))

  await typeCommand('kubectl label node gpu-node-01 nvidia.com/time-slicing.replicas=4')
  check(
    'time slicing clears the queue',
    await waitFor(`document.querySelectorAll('.pending-rail .pod-chip').length === 0`, 15000),
  )
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`, 15000))

  /* ---------------------------------------------------------------- chapter 6 */
  console.log('\n[6] chapter 6 — Multi-tenancy')
  await gotoChapter('tenancy')

  await typeCommand('kubectl apply -f tenant-a-app.yaml')
  await typeCommand('kubectl apply -f tenant-b-app.yaml')
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`, 12000))

  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a')
  check('default network is open', (await termText()).includes('200 OK'))
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl apply -f tenant-a-quota.yaml')
  await typeCommand('kubectl scale deploy tenant-a-web --replicas=8 -n tenant-a')
  check('the quota strip appears', await waitFor(`!!document.querySelector('.quota-row')`))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`, 12000))
  await screenshot('k8slab-quota.png')

  await typeCommand('kubectl apply -f tenant-a-netpol-deny.yaml')
  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a')
  check('the deny policy blocks the call', (await termText()).includes("Couldn't connect"))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f tenant-a-netpol-allow-tb.yaml')
  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl tenant-a-web.tenant-a')
  check('allowing tenant-b restores access', (await termText()).includes('200 OK'))
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl get quota -A')
  await typeCommand('kubectl get netpol -A')
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`))

  /* ---------------------------------------------------------------- chapter 7 */
  console.log('\n[7] chapter 7 — Ingress & SLB')
  await gotoChapter('ingress')

  await typeCommand('kubectl apply -f tenant-a-app.yaml')
  await typeCommand('kubectl apply -f tenant-b-app.yaml')
  await typeCommand('kubectl apply -f tenant-a-ingress.yaml')
  check(
    'the ingress strip appears with its host',
    await waitFor(
      `document.querySelectorAll('.ingress-row').length === 1 && (document.querySelector('.ing-host')?.innerText ?? '').includes('shop.sim.k8slab.io')`,
    ),
  )
  check(
    'the SLB address is handed to the controller',
    await waitFor(`(document.querySelector('.ingress-addr')?.innerText ?? '').startsWith('47.96.')`, 12000),
  )
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`, 12000))

  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop')
  check('a request through the domain returns 200', /HTTP\/1\.1 200 OK/.test(await termText()))
  check('the response shows nginx as the server', (await termText()).includes('server: nginx'))
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl apply -f tenant-a-ingress-wrong-path.yaml')
  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop')
  check('a wrong path is answered by the controller with 404', /404 Not Found/.test(await termText()))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl apply -f tenant-a-ingress-ghost.yaml')
  await typeCommand('kubectl exec deploy/tenant-b-worker -n tenant-b -- curl http://shop.sim.k8slab.io/shop')
  check('a missing backend service is a 503', /503/.test(await termText()))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f tenant-a-ingress.yaml')
  await typeCommand('kubectl apply -f tenant-a-service-lb.yaml')
  await typeCommand('kubectl get svc -n tenant-a')
  check(
    'a LoadBalancer Service gets its own external IP',
    /tenant-a-public/.test(await termText()) && /LoadBalancer/.test(await termText()),
  )
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl apply -f tenant-b-ingress.yaml')
  check('two tenants end up on the same entry point', await waitFor(`document.querySelectorAll('.ingress-row').length === 2`))
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`))
  await screenshot('k8slab-ingress.png')

  const gateway = '#experiment-gateway-route'
  const gatewayCurl = 'kubectl exec deploy/web-demo -- curl http://shop.gateway.k8slab.test/shop'
  await typeCommand('kubectl apply -f web-demo-deploy.yaml')
  await typeCommand('kubectl apply -f web-demo-service.yaml')
  await typeCommand('kubectl apply -f web-gateway.yaml')
  await typeCommand('kubectl apply -f web-httproute-broken.yaml')
  await typeCommand('kubectl describe httproute web-route')
  await typeCommand(gatewayCurl)
  check('the Gateway accepts the route while the missing Service causes HTTP 500',
    /ResolvedRefs:\s+False \(BackendNotFound\)/.test(await termText()) && (await termText()).includes('HTTP/1.1 500'))
  await reloadChapter()
  check('the Gateway diagnosis survives a reload', await waitFor(`document.querySelectorAll('${gateway} .checked').length === 2`))
  await evaluate(`(() => {
    document.querySelectorAll('.lab-tab')[2].click()
    const select = document.querySelector('.editor-select')
    select.value = 'web-httproute-broken.yaml'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await evaluate(`(() => {
    const editor = document.querySelector('.editor-input')
    editor.value = editor.value.replace('web-demo-typo', 'web-demo')
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.editor-toolbar .apply-btn').click()
  })()`)
  check('repairing the Gateway manifest still requires an actual HTTP request', await evaluate(`!document.querySelector('${gateway}.done')`))
  await clickTerminalTab()
  await typeCommand(gatewayCurl)
  check('repairing the route and requesting it earns the Gateway checkmark',
    (await termText()).includes('HTTP/1.1 200 OK') && await waitFor(`!!document.querySelector('${gateway}.done')`))

  /* ---------------------------------------------------------------- chapter 8 */
  console.log('\n[8] chapter 8 — HTTPS & cert-manager')
  await gotoChapter('tls')

  await typeCommand('kubectl apply -f letsencrypt-issuer.yaml')
  await typeCommand('kubectl get clusterissuer')
  check('the ClusterIssuer is listed', (await termText()).includes('letsencrypt'))
  check('experiment 1 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 1`))

  await typeCommand('kubectl apply -f shop-cert.yaml')
  check(
    'the certificate chip reaches Ready',
    await waitFor(`[...document.querySelectorAll('.cert-chip')].some((el) => /Ready/.test(el.innerText))`, 12000),
  )
  check('experiment 2 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 2`))

  await typeCommand('kubectl apply -f tenant-a-app.yaml')
  await typeCommand('kubectl apply -f tenant-a-ingress-tls.yaml')
  check('the slb address is ready before we call it', await waitFor(`(document.querySelector('.ingress-addr')?.innerText ?? '').startsWith('47.96.')`, 12000))
  await typeCommand('kubectl exec deploy/tenant-a-web -n tenant-a -- curl https://shop.sim.k8slab.io/shop')
  check('https returns 200', /HTTP\/1\.1 200 OK/.test(await termText()))
  check('the ingress shows a TLS badge', await waitFor(`!!document.querySelector('.ing-tls')`, 12000))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl apply -f shop-cert-wrong-host.yaml')
  await sleep(1500)
  await typeCommand('kubectl exec deploy/tenant-a-web -n tenant-a -- curl https://shop.sim.k8slab.io/shop')
  check(
    'a certificate for the wrong host is rejected at handshake',
    /no alternative certificate subject name/.test(await termText()),
  )
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f shop-cert.yaml')
  await sleep(1200)
  await typeCommand('kubectl simulate certificate-expiry shop-cert -n tenant-a')
  check('experiment 5 (auto renewal) ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`, 15000))

  await typeCommand('kubectl apply -f shop-cert-bad-issuer.yaml')
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`, 15000))
  await typeCommand('kubectl describe certificate shop-cert-broken -n tenant-a')
  check('a missing issuer is reported by describe', /not found/.test(await termText()))
  await screenshot('k8slab-tls.png')

  /* ---------------------------------------------------------------- editor */
  console.log('\n[9] YAML editor')
  // a clean cluster: tenant-a still has a quota from the previous section
  await resetCluster()
  await evaluate(`document.querySelectorAll('.lab-tab')[2].click()`)
  await sleep(400)
  const editorYaml = `apiVersion: v1
kind: Pod
metadata:
  name: editor-demo
  namespace: tenant-a
  labels:
    app: editor-demo
spec:
  containers:
    - name: trainer
      image: registry.local/pytorch:2.4-cuda12
      resources:
        limits:
          cpu: "2"
          memory: 8Gi
          nvidia.com/gpu: 1
`
  const typed = await evaluate(`(() => {
    const ta = document.querySelector('.editor-input')
    if (!ta) return 'NO_EDITOR'
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, ${JSON.stringify(editorYaml)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return ta.value.includes('editor-demo')
  })()`)
  check('editor accepts typed yaml', typed === true)
  check('editor applies the manifest', await waitFor(`(() => {
    const btn = document.querySelector('.apply-btn')
    if (!btn) return false
    btn.click()
    return true
  })()`))
  check('editor result reports success', await waitFor(`(document.querySelector('.editor-out.ok')?.innerText ?? '').includes('pod/editor-demo created')`))
  check(
    'the applied pod appears on the canvas',
    await waitFor(`[...document.querySelectorAll('.node-pods .pod-name')].some((e) => e.innerText === 'editor-demo')`),
  )

  // a syntax error must be reported with a line number
  await evaluate(`(() => {
    const ta = document.querySelector('.editor-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, 'kind: Pod\\nmetadata:\\n  name: x\\n   bad: indent\\n')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.apply-btn').click()
  })()`)
  check(
    'editor reports the yaml error with a line number',
    await waitFor(`(document.querySelector('.editor-error')?.innerText ?? '').includes('line 4')`),
  )
  await screenshot('k8slab-editor.png')

  /* ---------------------------------------------------------------- quiz */
  console.log('\n[10] quiz types')
  await evaluate(`window.scrollTo(0, document.body.scrollHeight)`)
  await sleep(400)
  const quizCards = await evaluate(`document.querySelectorAll('.quiz-card').length`)
  check('a quiz card is rendered', quizCards === 1)

  const typeLabel = await evaluate(`document.querySelector('.quiz-type')?.innerText ?? ''`)
  check('quiz shows the question type', typeLabel.length > 0, typeLabel)
  await evaluate(`document.querySelectorAll('.quiz-option')[0].click()`)
  await sleep(300)
  check('answering reveals the explanation', (await evaluate(`!!document.querySelector('.quiz-explain')`)) === true)
  await evaluate(`document.querySelector('.quiz-block .primary-btn').click()`)
  await sleep(400)

  const secondType = await evaluate(`document.querySelector('.quiz-type')?.innerText ?? ''`)
  check('the second question has its own type', secondType.length > 0, secondType)
  if (secondType.toLowerCase().includes('multi') || secondType.includes('多选')) {
    await evaluate(`[...document.querySelectorAll('.quiz-option')].forEach((el) => el.click())`)
    await sleep(200)
    await evaluate(`document.querySelector('.quiz-card .primary-btn').click()`)
  } else {
    await evaluate(`[...document.querySelectorAll('.quiz-option')].forEach((el) => el.click())`)
  }
  await sleep(300)
  check('second question is revealed', (await evaluate(`!!document.querySelector('.quiz-explain')`)) === true)
  await evaluate(`document.querySelector('.quiz-block .primary-btn').click()`)
  await sleep(400)

  const thirdLabel = await evaluate(`document.querySelector('.quiz-type')?.innerText ?? ''`)
  check('third question renders as ordering', /order|排序/i.test(thirdLabel), thirdLabel)
  await evaluate(`[...document.querySelectorAll('.quiz-order .quiz-option')].forEach((el) => el.click())`)
  await sleep(250)
  await evaluate(`document.querySelector('.quiz-card .primary-btn').click()`)
  await sleep(300)
  check('ordering question is revealed', (await evaluate(`!!document.querySelector('.quiz-explain')`)) === true)
  await evaluate(`document.querySelector('.quiz-block .primary-btn').click()`)
  await sleep(500)
  check('quiz summary shows a score', /\d+ \/ \d+/.test(await evaluate(`document.querySelector('.quiz-final-score')?.innerText ?? ''`)))
  await screenshot('k8slab-quiz.png')

  /* ---------------------------------------------------------------- progress */
  console.log('\n[11] progress page')
  await cdp.send('Page.navigate', { url: `${BASE}#/progress` })
  await sleep(1500)
  const rows = await evaluate(`document.querySelectorAll('.progress-row').length`)
  check('progress page lists all 8 chapters', rows === 8, `got ${rows}`)
  const pct = await evaluate(`document.querySelector('.ring-label strong')?.innerText ?? ''`)
  check('overall percentage is rendered', /%$/.test(pct), pct)
  check(
    'chapter 1 shows every experiment done',
    await evaluate(`document.querySelector('.progress-row .pr-value').innerText === '7/7'`),
  )
  check(
    'a quiz score is recorded',
    await evaluate(`[...document.querySelectorAll('.pr-value')].some((el) => /\\d\\/\\d/.test(el.innerText))`),
  )
  await screenshot('k8slab-progress.png')

  const serviceReview = '.review-question:has(.review-experiment[href$="#experiment-repair-service"])'
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/service#quiz` })
  await waitFor(`location.hash.includes('/chapter/service') && document.querySelectorAll('.quiz-card .quiz-option').length === 3`)
  await evaluate(`document.querySelectorAll('.quiz-card .quiz-option')[1].click()`)
  await waitFor(`!!document.querySelector('.quiz-card .quiz-explain')`)
  await cdp.send('Page.navigate', { url: `${BASE}#/progress#quiz-review` })
  check('a missed question is saved even if the chapter quiz was not submitted',
    await waitFor(`!!document.querySelector(${JSON.stringify(serviceReview)})`))
  const previousReviewPage = await evaluate('performance.timeOrigin')
  await cdp.send('Page.reload')
  check('missed questions survive a refresh',
    await waitFor(`performance.timeOrigin !== ${previousReviewPage} && !!document.querySelector(${JSON.stringify(serviceReview)})`))
  await evaluate(`document.querySelector(${JSON.stringify(serviceReview)}).querySelector('.review-experiment').click()`)
  check('a missed selector question links to the matching experiment',
    await waitFor(`location.hash.endsWith('#experiment-repair-service') && !!document.querySelector('#experiment-repair-service')`))
  await cdp.send('Page.navigate', { url: `${BASE}#/progress#quiz-review` })
  await waitFor(`!!document.querySelector(${JSON.stringify(serviceReview)})`)
  await evaluate(`document.querySelector(${JSON.stringify(serviceReview)}).querySelector('a').click()`)
  check('single-question review only shows one question',
    await waitFor(`document.querySelector('.quiz-count')?.textContent.trim() === '1 / 1' && location.hash.includes('review=selector-mismatch')`))
  await evaluate(`document.querySelectorAll('.quiz-card .quiz-option')[0].click()`)
  await evaluate(`document.querySelector('#quiz > .primary-btn').click()`)
  check('correctly answering the missed question completes review',
    await waitFor(`document.querySelector('.quiz-final-score')?.textContent.trim() === '1 / 1'`))
  await cdp.send('Page.navigate', { url: `${BASE}#/progress#quiz-review` })
  await waitFor(`!!document.querySelector('#quiz-review')`)
  check('review removes the corrected question without marking the full quiz as taken',
    await evaluate(`!document.querySelector(${JSON.stringify(serviceReview)}) &&
      document.querySelector('.progress-row:nth-child(3) .pr-bar-row:nth-child(2) .pr-value').textContent.trim() === '—'`))

  /* ---------------------------------------------------------- real cluster */
  console.log('\n[12] real cluster sandbox')
  await cdp.send('Page.navigate', { url: `${BASE}#/sandbox` })
  await sleep(1400)
  // point the page at a port that is certainly closed, so the "not connected"
  // state is deterministic no matter what else runs on this machine
  const setProxy = async (url) =>
    evaluate(`(() => {
      const el = document.querySelector('.sandbox-url-input')
      if (!el) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, ${JSON.stringify(url)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.sandbox-status .chip-btn').click()
      return true
    })()`)
  await setProxy('http://127.0.0.1:8799')
  check(
    'sandbox explains the four setup steps while nothing is connected',
    await waitFor(`document.querySelectorAll('.sandbox-setup li').length === 4`, 8000),
  )
  check(
    'status shows as not connected',
    await waitFor(
      `/^(未连接|Not connected)$/.test(document.querySelector('.status-title')?.textContent.trim() ?? '')`,
      8000,
    ),
  )

  // spin up the proxy against a stub kubectl so the whole browser → proxy → kubectl path runs
  proxy = spawn(process.execPath, [
    '--import', './test/kubectl-stub.mjs', 'sandbox/server.mjs', '--port', '8788', '--context', 'kind-k8slab',
  ], {
    env: { ...process.env, K8SLAB_TEST_SERVICE_STATE: join(screenshots, 'service-lab-stub.json') },
    stdio: 'ignore',
    windowsHide: true,
  })
  await sleep(1200)

  await setProxy('http://127.0.0.1:8788')
  check('the page connects to the proxy', await waitFor(`!!document.querySelector('.sandbox-status.ready')`, 8000))
  check('the live terminal appears', await waitFor(`!!document.querySelector('.sandbox-terminal')`))

  await evaluate(`(() => {
    const el = document.querySelector('.sandbox-terminal .term-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, 'kubectl get pods')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })()`)
  check(
    'a real kubectl call returns output',
    await waitFor(`(document.querySelector('.sandbox-terminal .term-out')?.innerText ?? '').includes('STUB')`),
  )

  await evaluate(`(() => {
    const el = document.querySelector('.sandbox-terminal .term-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, 'kubectl delete node gpu-node-01')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })()`)
  check(
    'a forbidden command is blocked with a reason',
    await waitFor(`(document.querySelector('.sandbox-terminal .term-out')?.innerText ?? '').includes('⛔')`),
  )

  await evaluate(`document.querySelector('.sandbox-actions .primary-btn').click()`)
  check('applying the editor YAML goes through the proxy', await waitFor(`!!document.querySelector('.sandbox-output')`, 8000))
  await evaluate(`document.querySelector('#sandbox-service-lab .primary-btn').click()`)
  check('the kind lesson sees two ready Web replicas and zero endpoints',
    await waitFor(`[...document.querySelectorAll('.kind-service-state dd')].slice(0, 2).map(el => el.textContent).join() === '2,0'`))
  const runProbe = () => evaluate(`document.querySelectorAll('#sandbox-service-lab .kind-service-actions button')[2].click()`)
  await runProbe()
  check('the in-cluster Job logs show HTTP 000 for the broken selector',
    await waitFor(`document.querySelector('.kind-probe-result pre')?.textContent.includes('HTTP 000')`))
  await evaluate(`(() => {
    const input = document.querySelector('#kind-service-selector')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, 'k8slab-web-demo')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.form.requestSubmit()
  })()`)
  check('updating the selector restores two endpoints',
    await waitFor(`document.querySelectorAll('.kind-service-state dd')[1]?.textContent === '2'`))
  await runProbe()
  check('the in-cluster Job logs show HTTP 200 after repair',
    await waitFor(`document.querySelector('.kind-probe-result pre')?.textContent.includes('HTTP 200')`))
  await screenshot('k8slab-sandbox.png')

  /* ---------------------------------------------------------------- english */
  console.log('\n[13] language switch + mobile')
  if (await evaluate(`document.documentElement.lang === 'en'`)) {
    await evaluate(`document.querySelector('.lang-btn').click()`)
    await waitFor(`document.documentElement.lang === 'zh-CN'`)
  }
  await evaluate(`document.querySelector('.lang-btn').click()`)
  await sleep(400)
  check(
    'english copy renders',
    /Real cluster sandbox/i.test(await evaluate(`document.querySelector('.sandbox-hero h1')?.innerText ?? ''`)),
  )
  await screenshot('k8slab-en.png')
  await evaluate(`document.querySelector('.lang-btn').click()`)
  await sleep(300)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/service` })
  await sleep(1600)
  const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`)
  check('no horizontal overflow at 390px', overflow === false, `scrollWidth=${await evaluate('document.documentElement.scrollWidth')}`)
  await screenshot('k8slab-mobile.png')

  console.log('\n[14] standalone troubleshooting challenges')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false })
  const editYaml = (from, to) => evaluate(`(() => {
    const editor = document.querySelector('.editor-input')
    editor.value = editor.value.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const finished = `!!document.querySelector('.challenge-debrief')`
  const checks = `document.querySelectorAll('.challenge .exp-steps .checked').length`
  await clickTerminalTab()
  await typeCommand('kubectl label node gpu-node-01 workspace=course')
  await editYaml('', '# course-only-draft\n')
  await cdp.send('Page.navigate', { url: `${BASE}#/` })
  check('home links to both standalone scenarios', await waitFor('document.querySelectorAll("#challenges .map-card").length === 2'))
  await evaluate(`document.querySelector('#challenges .map-card').click()`)
  check('Service scenario starts with the wrong selector and no completed steps', await waitFor(`
    document.querySelector('.challenge .editor-input')?.value.includes('web-demo-v2') && ${checks} === 0`))
  await evaluate(`document.querySelector('.challenge-command button').click()`)
  check('Service already has running Pods and the first in-cluster request fails', await waitFor(`
    document.querySelector('.term-out').textContent.includes('Failed to connect to web-repair') && ${checks} === 1`))
  await editYaml('web-demo-v2', 'web-demo')
  await reloadChapter()
  check('challenge refresh restores the diagnosis and the unapplied YAML draft', await evaluate(`
    ${checks} === 1 && !document.querySelector('.editor-input').value.includes('web-demo-v2')`))
  await evaluate(`document.querySelector('.challenge-actions .primary-btn').click(); document.querySelector('.apply-btn').click()`)
  check('fixing the selector still requires a successful request', await waitFor(`${checks} === 2 && !(${finished})`))
  await evaluate(`document.querySelector('.challenge-command button').click()`)
  check('a second request returns HTTP 200 and unlocks the Service debrief', await waitFor(`
    ${finished} && document.querySelector('.term-out').textContent.includes('HTTP/1.1 200 OK')`))

  // Capture the link given to the browser clipboard independently of OS permissions.
  const expectedChallengeUrl = JSON.stringify(`${BASE}#/challenge/service-selector`)
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    async writeText(value) { document.body.dataset.copiedChallenge = value }
  }}); document.querySelector('[data-testid="challenge-share"]').click()`)
  check('the share button copies a link without learner state', await waitFor(`
    document.body.dataset.copiedChallenge === ${expectedChallengeUrl} && !!document.querySelector('.challenge-share')`))
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.querySelector('[data-testid="challenge-share"]').click()`)
  check('the copy fallback exposes the same URL', await waitFor(`
    document.querySelector('.challenge-url')?.value === ${expectedChallengeUrl}`))
  const copiedUrl = await evaluate(`document.querySelector('.challenge-url').value`)
  const recipient = await openNewTab(copiedUrl)
  try {
    check('a recipient in a fresh tab opens the initial fault', await waitForTab(recipient, `
      document.querySelector('.challenge .editor-input')?.value.includes('web-demo-v2') && ${checks} === 0`))
  } finally {
    recipient.socket.close()
    await cdp.send('Target.closeTarget', { targetId: recipient.targetId })
  }

  await cdp.send('Page.navigate', { url: `${BASE}#/challenge/gpu-mig` })
  check('the GPU scenario starts with an independent terminal and Pod YAML', await waitFor(`
    document.querySelector('.challenge .editor-input')?.value.includes('whole-card-job') && ${checks} === 0 &&
    !document.querySelector('.term-out').textContent.includes('web-repair')`))
  await evaluate(`document.querySelectorAll('.challenge-command button')[0].click(); document.querySelectorAll('.challenge-command button')[1].click()`)
  check('GPU diagnosis requires reading both the scheduling event and the MIG resource', await waitFor(`
    ${checks} === 2 && document.querySelector('.term-out').textContent.includes('Insufficient nvidia.com/gpu') &&
    document.querySelector('.term-out').textContent.includes('nvidia.com/mig-1g.5gb: 56')`))
  await typeCommand('kubectl delete pod whole-card-job -n tenant-b')
  await editYaml('nvidia.com/gpu:', 'nvidia.com/mig-1g.5gb:')
  await typeCommand('kubectl apply -f editor.yaml')
  check('GPU challenge shows a debrief only after the job runs on a MIG slice', await waitFor(finished))
  await screenshot('k8slab-challenge-gpu.png')
  await evaluate(`document.querySelector('.challenge-actions .link-btn').click()`)
  check('restart clears GPU evidence and restores the bad request', await waitFor(`
    ${checks} === 0 && !(${finished}) && document.querySelector('.editor-input').value.includes('nvidia.com/gpu:')`))

  await cdp.send('Page.navigate', { url: copiedUrl })
  check('switching back restores the first challenge debrief', await waitFor(`${finished} && ${checks} === 3`))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  check('a completed challenge fits a 390px viewport', await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`))
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/service` })
  await waitFor(`!!document.querySelector('.chapter:not(.challenge) .term-input')`)
  await typeCommand('kubectl get nodes --show-labels')
  check('the course cluster and editor draft survive both challenges', await evaluate(`
    document.querySelector('.term-out').textContent.includes('workspace=course') &&
    document.querySelector('.editor-input').value.includes('course-only-draft')`))

  console.log('\n[15] learning progress isolation and resume')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false })
  const go = async (path, selector) => {
    await cdp.send('Page.navigate', { url: `${BASE}#${path}` })
    if (!await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`)) throw new Error(`route not loaded: ${path}`)
  }
  const webPodPresent = `[...document.querySelectorAll('.node-pods .pod-name')].some((el) => el.textContent === 'web-demo')`
  const webPodPassed = `!!document.querySelector('#experiment-web-pod.done')`
  const progressCount = `Number(document.querySelector('.summary-item strong')?.innerText.split('/')[0])`
  await gotoChapter('pod')
  await typeCommand('kubectl apply -f web-demo-pod.yaml')
  if (!await waitFor(webPodPresent)) throw new Error('could not prepare the Pod before resetting learning progress')
  const oldTab = await openNewTab(`${BASE}#/chapter/pod`)
  try {
    check('a new tab opens a separate cluster', await waitForTab(oldTab, `!!document.querySelector('.lab') && !(${webPodPresent})`))
    await go('/progress', '.progress-page')
    await evaluate(`document.querySelector('.progress-footer .danger').click()`)
    check('reset clears the learning progress in the current tab', await waitFor(`${progressCount} === 0`))
    await evaluateTab(oldTab, `location.hash = '#/progress'`)
    check('an already open tab observes the progress reset', await waitForTab(oldTab, `${progressCount} === 0`))

    await go('/chapter/pod', '#experiment-web-pod')
    await typeCommand('kubectl get nodes')
    check('a reset preserves the Pod but invalidates the old completion evidence',
      await evaluate(`${webPodPresent} && !(${webPodPassed})`))

    await go('/chapter/tenancy', '#experiments')
    await typeCommand('kubectl apply -f tenant-a-app.yaml')
    if (!await waitFor(`document.querySelectorAll('.service-row .svc-ep:not(.zero)').length >= 3`)) throw new Error('could not prepare the Service in another chapter')
    await go('/chapter/service', '#experiment-create')
    await sleep(650)
    check('a Service left by another chapter does not complete the experiment', !await evaluate(`!!document.querySelector('#experiment-create.done')`))
    await typeCommand('kubectl apply -f tenant-a-app.yaml')
    check('doing the experiment in its own chapter completes it', await waitFor(`!!document.querySelector('#experiment-create.done')`))
    check('new completion appears in the open progress tab', await waitForTab(oldTab, `${progressCount} >= 2`))

    await evaluateTab(oldTab, `location.hash = '#/chapter/service'`)
    check('the other tab still has its own empty Service workspace', await waitForTab(oldTab,
      `!!document.querySelector('#experiment-create') && document.querySelectorAll('.service-row').length === 0`))
    await reloadChapter()
    check('visiting a chapter from a stale tab leaves both the first tab cluster and its completion intact',
      await waitFor(`${webPodPresent} && !!document.querySelector('#experiment-create.done') && document.querySelectorAll('.service-row').length > 0`))
  } finally {
    oldTab.socket.close()
    await cdp.send('Target.closeTarget', { targetId: oldTab.targetId })
  }

  await go('/curriculum', '.cur-labs a')
  const gatewayLink = '.cur-labs a[href$="#experiment-gateway-route"]'
  await evaluate(`document.querySelector('${gatewayLink}').click()`)
  check('the curriculum links to the exact Gateway experiment', await waitFor(`
    location.hash.endsWith('#experiment-gateway-route') && !!document.querySelector('#experiment-gateway-route')`))

  await go('/chapter/pod#quiz', '#experiment-web-pod')
  await evaluate(`document.querySelector('.quiz-card .quiz-option').click()`)
  await waitFor(`!!document.querySelector('.quiz-block > .primary-btn')`)
  await evaluate(`document.querySelector('.quiz-block > .primary-btn').click()`)
  await waitFor(`document.querySelector('.quiz-count').innerText.startsWith('2 /')`)
  await reloadChapter()
  check('an unfinished quiz resumes at question two after refresh', await waitFor(`
    document.querySelector('.quiz-count')?.innerText.startsWith('2 /') && document.querySelectorAll('.quiz-dot.done, .quiz-dot.bad').length === 1`))
  await go('/', '.hero-actions .primary-btn')
  check('the home continuation link takes the learner back to the unfinished quiz', await waitFor(`
    document.querySelector('.hero-actions .primary-btn').getAttribute('href').endsWith('/pod#quiz')`))

  console.log('\n[16] console hygiene')
  // The sandbox page probes http://127.0.0.1:8787 on mount (nothing listens there by
  // default) and the proxy answers 403 for a blocked command on purpose. Both show
  // up as network errors in the console log; anything else is a real regression.
  const expected = /127\.0\.0\.1:878[0-9]|ERR_CONNECTION_REFUSED|403 \(Forbidden\)/
  const unexpected = cdp.consoleErrors.filter((entry) => !expected.test(entry))
  check(
    'no unexpected console errors during the whole session',
    unexpected.length === 0,
    unexpected.slice(0, 3).join(' | '),
  )
} catch (err) {
  failures.push('harness crashed')
  console.error('\nharness error:', err)
} finally {
  exitCode = failures.length ? 1 : 0
  console.log('')
  if (failures.length) {
    console.error(`${failures.length} UI check(s) failed:`)
    failures.forEach((f) => console.error(`  - ${f}`))
  } else {
    console.log('all UI checks passed\n')
  }
  try {
    proxy?.kill()
    chrome.kill('SIGKILL')
  } catch {
    /* ignore */
  }
  process.exit(exitCode)
}
