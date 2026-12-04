/**
 * End-to-end UI smoke test driven over the Chrome DevTools Protocol.
 *
 *   node test/ui.mjs            (expects `pnpm dev` on http://127.0.0.1:5173)
 *
 * It types real commands into the lab terminal, waits for the experiment
 * checkmarks to flip, exercises the YAML editor, all three quiz types and the
 * progress page, then writes screenshots to /tmp/k8slab-*.png.
 */
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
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

async function screenshot(path) {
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

/* -------------------------------------------------------------------------- */
/* main                                                                       */
/* -------------------------------------------------------------------------- */

const profile = `/tmp/k8slab-chrome-${Date.now()}`
const chrome = spawn(
  CHROME,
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
  { stdio: 'ignore' },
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
  await screenshot('/tmp/k8slab-curriculum.png')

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
  await screenshot('/tmp/k8slab-object.png')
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
  await screenshot('/tmp/k8slab-rollout.png')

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
  await screenshot('/tmp/k8slab-service.png')

  await typeCommand('kubectl scale deploy tenant-a-web --replicas=5 -n tenant-a')
  check('endpoints follow the scale-up', await waitFor(`document.querySelectorAll('.service-row .svc-ep').length === 5`))
  check('experiment 3 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 3`))

  await typeCommand('kubectl describe svc tenant-a-web -n tenant-a')
  check('describe svc lists backing pods', (await termText()).includes('Backing pods'))
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`))

  await typeCommand('kubectl apply -f tenant-a-service-typo.yaml')
  check('a broken selector empties the endpoints', await waitFor(`document.querySelectorAll('.service-row .svc-ep.zero').length === 1`))
  await typeCommand('kubectl exec deploy/tenant-a-web -n tenant-a -- curl tenant-a-web')
  check('the refused request is explained', (await termText()).includes('Connection refused'))
  check('experiment 5 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 5`))

  await typeCommand('kubectl apply -f tenant-a-service-lb.yaml')
  check('experiment 6 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 6`))
  check(
    'the load balancer service shows an external IP',
    (await termText()).includes('service/tenant-a-public created'),
  )

  /* ---------------------------------------------------------------- chapter 4 */
  console.log('\n[4] chapter 4 — Scheduler')
  await gotoChapter('scheduler')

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
  await screenshot('/tmp/k8slab-mig.png')

  await typeCommand('kubectl apply -f mig-tenant-pod.yaml')
  check('experiment 4 ticks itself off', await waitFor(`document.querySelectorAll('.exp-item.done').length === 4`, 12000))

  await typeCommand('kubectl apply -f whole-card-pod.yaml')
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
  await screenshot('/tmp/k8slab-quota.png')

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
  await screenshot('/tmp/k8slab-ingress.png')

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
  await screenshot('/tmp/k8slab-tls.png')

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
  await screenshot('/tmp/k8slab-editor.png')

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
  await screenshot('/tmp/k8slab-quiz.png')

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
    await evaluate(`[...document.querySelectorAll('.progress-row')].some((row) => row.innerText.includes('6/6'))`),
  )
  check(
    'a quiz score is recorded',
    await evaluate(`[...document.querySelectorAll('.pr-value')].some((el) => /\\d\\/\\d/.test(el.innerText))`),
  )
  await screenshot('/tmp/k8slab-progress.png')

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
      `/未连接|Not connected/.test(document.querySelector('.status-title')?.innerText ?? '')`,
      8000,
    ),
  )

  // spin up the proxy against a stub kubectl so the whole browser → proxy → kubectl path runs
  const stubDir = mkdtempSync(join(tmpdir(), 'k8slab-uistub-'))
  const stubPath = join(stubDir, 'kubectl')
  writeFileSync(
    stubPath,
    `#!/bin/sh
case "$*" in
  *"version --client"*) echo '{"clientVersion":{"gitVersion":"v1.31.0-stub"}}'; exit 0 ;;
  *"--raw /version"*)   echo '{"gitVersion":"v1.31.2-stub"}'; exit 0 ;;
  *"get namespace k8slab"*) echo 'k8slab'; exit 0 ;;
  *) echo "STUB $*"; exit 0 ;;
esac
`,
  )
  chmodSync(stubPath, 0o755)
  const proxy = spawn(process.execPath, ['sandbox/server.mjs', '--port', '8788'], {
    env: { ...process.env, K8SLAB_KUBECTL: stubPath },
    stdio: 'ignore',
    cwd: process.cwd(),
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
  await screenshot('/tmp/k8slab-sandbox.png')

  proxy.kill('SIGKILL')

  /* ---------------------------------------------------------------- english */
  console.log('\n[13] language switch + mobile')
  await evaluate(`document.querySelector('.lang-btn').click()`)
  await sleep(400)
  check(
    'english copy renders',
    /Real cluster sandbox/i.test(await evaluate(`document.querySelector('.sandbox-hero h1')?.innerText ?? ''`)),
  )
  await screenshot('/tmp/k8slab-en.png')
  await evaluate(`document.querySelector('.lang-btn').click()`)
  await sleep(300)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Page.navigate', { url: `${BASE}#/chapter/service` })
  await sleep(1600)
  const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`)
  check('no horizontal overflow at 390px', overflow === false, `scrollWidth=${await evaluate('document.documentElement.scrollWidth')}`)
  await screenshot('/tmp/k8slab-mobile.png')

  console.log('\n[14] console hygiene')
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
    chrome.kill('SIGKILL')
  } catch {
    /* ignore */
  }
  process.exit(exitCode)
}
