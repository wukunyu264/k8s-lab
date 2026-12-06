<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { l } from '../i18n'
import { applySandboxYaml, fetchHealth, runSandboxCommand, sandboxUrl } from '../sandbox/client'
import {
  BROKEN_SELECTOR, inspectServiceLab, prepareServiceLab, probeServiceLab, updateServiceSelector, validAppLabel,
  type ServiceLabTransport,
} from '../sandbox/serviceLab'

const props = defineProps<{ ready: boolean; context: string | null }>()
const emit = defineEmits<{ busy: [value: boolean] }>()
const enabled = computed(() => props.ready && props.context?.startsWith('kind-'))
const busy = ref(false)
const selector = ref(BROKEN_SELECTOR)
const state = ref<Awaited<ReturnType<typeof inspectServiceLab>> | null>(null)
const probe = ref<Awaited<ReturnType<typeof probeServiceLab>> | null>(null)
const reproduced = ref(false)
const error = ref('')
let pending: AbortController | undefined

onBeforeUnmount(() => pending?.abort())

type Action = 'prepare' | 'inspect' | 'probe' | 'update'

async function run(action: Action) {
  if (!enabled.value || busy.value) return
  const controller = new AbortController()
  pending = controller
  const url = sandboxUrl.value
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const health = await fetchHealth(url)
    controller.signal.throwIfAborted()
    if (!('namespaceReady' in health) || !health.namespaceReady || health.context !== props.context) {
      throw new Error(String(l({ zh: '请重新检测 kind 连接后再继续。', en: 'Recheck the kind connection before continuing.' })))
    }
    const transport: ServiceLabTransport = {
      command: (command) => {
        controller.signal.throwIfAborted()
        return runSandboxCommand(command, url)
      },
      apply: (yaml) => {
        controller.signal.throwIfAborted()
        return applySandboxYaml(yaml, url)
      },
    }
    if (action === 'prepare') {
      state.value = null
      probe.value = null
      reproduced.value = false
      selector.value = BROKEN_SELECTOR
      state.value = await prepareServiceLab(transport, controller.signal)
    } else if (action === 'update') {
      probe.value = null
      state.value = await updateServiceSelector(transport, selector.value.trim(), controller.signal)
    } else if (action === 'probe') {
      probe.value = null
      const result = await probeServiceLab(transport, controller.signal)
      state.value = result
      probe.value = result
      if (result.endpoints === 0 && result.httpStatus === '000' && result.connectionFailed) reproduced.value = true
    } else {
      state.value = await inspectServiceLab(transport)
      selector.value = state.value.selector
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = (cause as Error).message
  } finally {
    busy.value = false
    emit('busy', false)
    pending = undefined
  }
}
</script>

<template>
  <section id="sandbox-service-lab" class="kind-service-lab" aria-labelledby="kind-service-title">
    <header>
      <h2 id="kind-service-title">{{ l({ zh: '实战 · 排查真实 Service', en: 'Lab · Debug a real Service' }) }}</h2>
      <p>{{ l({
        zh: '部署两个 Nginx 副本和一个 selector 有误的 Service。用探测 Job 复现连接失败，比对标签并修复，再发请求验证 HTTP 200。',
        en: 'Deploy two Nginx replicas and a Service with a mismatched selector. Reproduce the failed request with a probe Job, compare labels, fix the selector, and verify HTTP 200.',
      }) }}</p>
    </header>
    <p v-if="!enabled">{{ l({
      zh: '使用下面的步骤连接本地 kind 集群。启动代理时显式指定 kind 上下文。',
      en: 'Follow the setup below to connect your local kind cluster and pass its context explicitly to the proxy.',
    }) }}</p>
    <template v-else>
      <div class="kind-service-actions">
        <button class="primary-btn" :disabled="busy" @click="run('prepare')">{{ l({ zh: '部署故障场景', en: 'Deploy the faulty Service' }) }}</button>
        <button class="ghost-btn" :disabled="busy" @click="run('inspect')">{{ l({ zh: '检查后端', en: 'Inspect backends' }) }}</button>
        <button class="ghost-btn" :disabled="busy || !state?.available" @click="run('probe')">{{ l({ zh: '发起 HTTP 探测', en: 'Run HTTP probe' }) }}</button>
      </div>
      <dl v-if="state" class="kind-service-state" aria-live="polite">
        <div><dt>{{ l({ zh: '就绪 Web 副本', en: 'Ready Web replicas' }) }}</dt><dd>{{ state.readyReplicas }}</dd></div>
        <div><dt>{{ l({ zh: '可用后端', en: 'Ready endpoints' }) }}</dt><dd>{{ state.endpoints }}</dd></div>
        <div><dt>{{ l({ zh: 'Pod 标签', en: 'Pod label' }) }}</dt><dd><code>app={{ state.podLabel }}</code></dd></div>
        <div><dt>Service selector</dt><dd><code>app={{ state.selector }}</code></dd></div>
      </dl>
      <form v-if="state" class="kind-service-actions" @submit.prevent="run('update')">
        <label for="kind-service-selector">spec.selector.app</label>
        <input id="kind-service-selector" v-model="selector" :disabled="busy" spellcheck="false" />
        <button class="ghost-btn" :disabled="busy || !validAppLabel(selector.trim())">{{ l({ zh: '应用 selector', en: 'Apply selector' }) }}</button>
      </form>
      <p v-if="busy" role="status">{{ l({ zh: '等待集群返回结果。首次拉取镜像可能需要一些时间。', en: 'Waiting for the cluster. Pulling images for the first time may take a moment.' }) }}</p>
      <p v-if="reproduced" class="kind-probe-success">{{ l({ zh: '已复现无后端时的连接失败。', en: 'Reproduced the connection failure with no backends.' }) }}</p>
      <div v-if="probe" class="kind-probe-result">
        <p v-if="probe.httpStatus === '200' && probe.endpoints > 0" class="kind-probe-success">
          {{ l({ zh: '已确认请求返回 HTTP 200。', en: 'The request returned HTTP 200.' }) }}
        </p>
        <pre class="sandbox-output">{{ probe.logs }}</pre>
      </div>
      <pre v-if="error" class="sandbox-output" role="alert">{{ error }}</pre>
    </template>
  </section>
</template>
