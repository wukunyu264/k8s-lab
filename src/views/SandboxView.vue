<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import SandboxTerminal from '../components/SandboxTerminal.vue'
import KindServiceLab from '../components/KindServiceLab.vue'
import { sandboxUrl, fetchHealth, applySandboxYaml, resetSandbox, type SandboxHealth } from '../sandbox/client'
import { editorYaml } from '../sim/editorStore'
import { l, t } from '../i18n'

const health = ref<SandboxHealth | null>(null)
const checking = ref(true)
const message = ref<{ text: string; ok: boolean } | null>(null)
const terminal = ref<InstanceType<typeof SandboxTerminal> | null>(null)
const serviceLabBusy = ref(false)
const serviceLabKey = ref(0)

const ready = computed(() => !!health.value && health.value.kubectl && health.value.reachable && health.value.namespaceReady)

watch(sandboxUrl, () => {
  health.value = null
  message.value = null
  serviceLabKey.value++
})

async function check() {
  checking.value = true
  const url = sandboxUrl.value
  const result = await fetchHealth(url)
  checking.value = false
  if (url !== sandboxUrl.value) return
  if ('error' in result && typeof result.error === 'string' && !('namespace' in result)) {
    health.value = {
      ok: false,
      kubectl: false,
      reachable: false,
      namespace: 'k8slab',
      namespaceReady: false,
      serverVersion: null,
      context: null,
      error: result.error,
    }
    return
  }
  health.value = result as SandboxHealth
}

async function applyEditor() {
  message.value = null
  const res = await applySandboxYaml(editorYaml.value)
  if (res.blocked) {
    message.value = { text: res.reason ?? 'blocked', ok: false }
    return
  }
  const text = [res.stdout, res.stderr].filter(Boolean).join('\n').trim() || (res.ok ? 'applied' : 'failed')
  message.value = { text, ok: res.ok }
  if (terminal.value) await terminal.value.run('kubectl get pods')
}

async function reset() {
  if (!window.confirm(l({ zh: '删除沙箱命名空间里的所有对象？', en: 'Delete every object in the sandbox namespace?' }) as string)) {
    return
  }
  const res = await resetSandbox()
  if (res.ok) serviceLabKey.value++
  message.value = { text: (res.stdout || res.stderr || 'reset').trim(), ok: res.ok }
}

onMounted(check)

const setupSteps = computed(() => [
  {
    title: l({ zh: '装一个容器运行时', en: 'Install a container runtime' }) as string,
    cmd: 'Docker Desktop / colima start',
    note: l({ zh: 'kind 需要一个能跑容器的引擎。', en: 'kind needs something that can run containers.' }) as string,
  },
  {
    title: l({ zh: '建一个一次性集群', en: 'Create a throwaway cluster' }) as string,
    cmd: 'kind create cluster --name k8slab --config sandbox/kind-cluster.yaml',
    note: l({ zh: '3 个节点、纯 CPU，几分钟就好，删掉一句话。', en: 'Three nodes, CPU only. A few minutes, and one command to delete.' }) as string,
  },
  {
    title: l({ zh: '检查连接并准备命名空间', en: 'Check the connection' }) as string,
    cmd: 'node sandbox/check.mjs --context kind-k8slab',
    note: l({ zh: '只读检查 + 创建 k8slab 命名空间，不动别的东西。', en: 'Read-only checks plus creating the k8slab namespace.' }) as string,
  },
  {
    title: l({ zh: '在本机启动沙箱代理', en: 'Start the local proxy' }) as string,
    cmd: 'node sandbox/server.mjs --context kind-k8slab',
    note: l({ zh: '只监听 127.0.0.1，浏览器通过它执行 kubectl。', en: 'Listens on 127.0.0.1 only; the browser reaches kubectl through it.' }) as string,
  },
])
</script>

<template>
  <div class="sandbox-page">
    <header class="sandbox-hero">
      <RouterLink to="/" class="back-link">← {{ t('nav.backHome') }}</RouterLink>
      <span class="sandbox-badge">{{ l({ zh: '真实集群', en: 'REAL CLUSTER' }) }}</span>
      <h1>{{ l({ zh: '真实集群沙箱', en: 'Real cluster sandbox' }) }}</h1>
      <p class="sandbox-sub">
        {{
          l({
            zh: '在你自己的 kind 集群上练习真实的调度、滚动更新和故障排查。课程模拟器与本地 kind 沙箱各自维护资源。',
            en: 'Practice scheduling, rolling updates, and troubleshooting on your own kind cluster. The simulator and your local kind sandbox maintain their own resources.',
          })
        }}
      </p>
    </header>

    <section class="sandbox-status" :class="{ ready }">
      <div class="status-head">
        <span class="status-dot" :class="ready ? 'ok' : 'off'" />
        <span class="status-title">
          {{ ready ? l({ zh: '已连接', en: 'Connected' }) : l({ zh: '未连接', en: 'Not connected' }) }}
        </span>
        <span v-if="health?.serverVersion" class="status-version">{{ health.serverVersion }}</span>
        <span v-if="health?.context" class="status-version">{{ health.context }}</span>
        <button class="chip-btn" :disabled="checking || serviceLabBusy" @click="check">
          {{ checking ? '…' : l({ zh: '重新检测', en: 'Recheck' }) }}
        </button>
      </div>

      <ul class="status-checks">
        <li :class="health?.kubectl ? 'ok' : 'bad'">
          <span class="check-icon">{{ health?.kubectl ? '✓' : '×' }}</span>
          {{ l({ zh: '代理可达、kubectl 已安装', en: 'Proxy reachable, kubectl installed' }) }}
        </li>
        <li :class="health?.reachable ? 'ok' : 'bad'">
          <span class="check-icon">{{ health?.reachable ? '✓' : '×' }}</span>
          {{ l({ zh: '集群可达', en: 'Cluster reachable' }) }}
        </li>
        <li :class="health?.namespaceReady ? 'ok' : 'bad'">
          <span class="check-icon">{{ health?.namespaceReady ? '✓' : '×' }}</span>
          {{ l({ zh: '命名空间 k8slab 就绪', en: 'Namespace k8slab ready' }) }}
        </li>
      </ul>

      <p v-if="health?.error" class="status-error">{{ health.error }}</p>

      <div class="status-url">
        <label for="sandbox-url">{{ l({ zh: '代理地址', en: 'Proxy URL' }) }}</label>
        <input id="sandbox-url" v-model="sandboxUrl" class="sandbox-url-input" :disabled="serviceLabBusy" spellcheck="false" />
      </div>
    </section>

    <KindServiceLab
      :key="serviceLabKey"
      :ready="ready"
      :context="health?.context ?? null"
      @busy="serviceLabBusy = $event"
    />

    <template v-if="ready">
      <section class="sandbox-lab">
        <SandboxTerminal ref="terminal" />
      </section>

      <section class="sandbox-actions">
        <button class="primary-btn" :disabled="serviceLabBusy" @click="applyEditor">{{ l({ zh: '应用编辑器里的 YAML', en: 'Apply the YAML from the editor' }) }}</button>
        <button class="ghost-btn" :disabled="serviceLabBusy" @click="reset">{{ l({ zh: '重置命名空间', en: 'Reset namespace' }) }}</button>
        <p class="sandbox-hint">
          {{
            l({
              zh: '编辑器里写的 GPU 资源在笔记本集群上是调度不出去的——这正好能让你亲眼看到 Insufficient nvidia.com/gpu。',
              en: 'GPU requests written in the editor cannot schedule on a laptop cluster — a good way to see Insufficient nvidia.com/gpu for real.',
            })
          }}
        </p>
        <pre v-if="message" class="sandbox-output" :class="{ ok: message.ok }">{{ message.text }}</pre>
      </section>
    </template>

    <section v-else class="sandbox-setup">
      <h2>{{ l({ zh: '四步把真集群接上来', en: 'Four steps to a real cluster' }) }}</h2>
      <ol>
        <li v-for="(step, i) in setupSteps" :key="i">
          <div class="setup-num">{{ i + 1 }}</div>
          <div class="setup-body">
            <h3>{{ step.title }}</h3>
            <code>{{ step.cmd }}</code>
            <p>{{ step.note }}</p>
          </div>
        </li>
      </ol>
      <p class="setup-foot">
        {{
          l({
            zh: '做完之后回到这一页点「重新检测」。不想玩了：kind delete cluster --name k8slab。',
            en: 'Then come back and hit Recheck. To clean up: kind delete cluster --name k8slab.',
          })
        }}
      </p>
    </section>

    <section class="sandbox-safety">
      <h2>{{ l({ zh: '这个沙箱能做什么、不能做什么', en: 'What the sandbox can and cannot do' }) }}</h2>
      <div class="safety-grid">
        <div class="safety-card ok">
          <h3>{{ l({ zh: '允许', en: 'Allowed' }) }}</h3>
          <ul>
            <li>{{ l({ zh: 'get / describe / logs / events / top', en: 'get / describe / logs / events / top' }) }}</li>
            <li>{{ l({ zh: 'apply（YAML 走代理校验后执行）', en: 'apply (YAML is validated by the proxy)' }) }}</li>
            <li>{{ l({ zh: 'scale / rollout / set image / delete', en: 'scale / rollout / set image / delete' }) }}</li>
            <li>{{ l({ zh: '仅限 k8slab 命名空间里的 Pod / Deployment / Service / ConfigMap / Job', en: 'Only Pods, Deployments, Services, ConfigMaps and Jobs inside k8slab' }) }}</li>
          </ul>
        </div>
        <div class="safety-card bad">
          <h3>{{ l({ zh: '拒绝', en: 'Rejected' }) }}</h3>
          <ul>
            <li>{{ l({ zh: '任何非 kubectl 命令（不经过 shell）', en: 'Any non-kubectl command (no shell involved)' }) }}</li>
            <li>{{ l({ zh: '别的命名空间、-A、集群级资源（Node / Namespace / ClusterRole…）', en: 'Other namespaces, -A, or cluster-scoped resources (Node, Namespace, ClusterRole…)' }) }}</li>
            <li>{{ l({ zh: 'exec / port-forward / create / patch / drain', en: 'exec / port-forward / create / patch / drain' }) }}</li>
            <li>{{ l({ zh: 'apply -f 任意文件路径', en: 'apply -f with any file path' }) }}</li>
          </ul>
        </div>
      </div>
      <p class="safety-note">
        {{
          l({
            zh: '代理只监听 127.0.0.1，用不上任何云端凭据；风险面就是「你自己电脑上的这个一次性集群」。规则写在 sandbox/server.mjs 里，欢迎审阅。',
            en: 'The proxy listens on 127.0.0.1 only and needs no cloud credentials; the blast radius is your own throwaway cluster. The rules live in sandbox/server.mjs.',
          })
        }}
      </p>
    </section>
  </div>
</template>
