<script setup lang="ts">
import { computed } from 'vue'
import AnimFrame from './AnimFrame.vue'
import { useStepper } from '../composables/useStepper'
import { l } from '../i18n'
import type { Loc } from '../i18n'

const title: Loc = { zh: '一个请求要经过四跳', en: 'Four hops for one request' }

const captions: Loc[] = [
  {
    zh: '客户访问 shop.sim.k8slab.io。第一步是 DNS，它把这个域名解析成 SLB 的公网 IP —— 证书和路由这时候都还没出场。',
    en: 'A customer opens shop.sim.k8slab.io. Step one is DNS, turning that name into the SLB public IP — certificates and routing have not shown up yet.',
  },
  {
    zh: 'SLB 收到连接，把它交给 ingress controller。整个集群只买了一个 SLB，所有域名都从这里进来。',
    en: 'The SLB takes the connection and hands it to the ingress controller. The cluster bought exactly one SLB; every domain enters here.',
  },
  {
    zh: 'controller 按 host + path 查规则：shop.sim.k8slab.io /shop → tenant-a-web:80。查不到就是 404。',
    en: 'The controller looks up host + path: shop.sim.k8slab.io /shop → tenant-a-web:80. No match and you get a 404.',
  },
  {
    zh: '规则指向一个 Service，Service 再在自己的 endpoints 里挑一个 Pod。没有 endpoints 就是 503。',
    en: 'The rule points at a Service, and the Service picks a Pod from its endpoints. No endpoints and you get a 503.',
  },
  {
    zh: '请求落到 Pod 上，响应沿原路返回。两层负载均衡各司其职：SLB 分控制器，Service 分 Pod。',
    en: 'The request reaches the Pod and the response travels back the same way. Two layers of balancing: the SLB spreads across controllers, the Service across Pods.',
  },
]

const { step, playing, next, seek, toggle } = useStepper(() => captions.length, 2100)
const caption = computed(() => l(captions[step.value]))
</script>

<template>
  <AnimFrame
    :title="l(title)"
    :caption="caption"
    :playing="playing"
    :step="step"
    :steps="captions.length"
    @toggle="toggle"
    @next="next"
    @seek="seek"
  >
    <div class="hop">
      <div class="hop-row">
        <div class="hop-box client" :class="{ on: step >= 0 }">
          <span class="hop-icon">👤</span>
          <span class="hop-name">client</span>
          <span class="hop-sub">shop.sim.k8slab.io</span>
        </div>

        <div class="hop-wire" :class="{ active: step >= 0 }">
          <span class="hop-packet" :class="{ run: step === 0 }" />
          <span class="hop-label">DNS</span>
        </div>

        <div class="hop-box slb" :class="{ on: step >= 1 }">
          <span class="hop-icon">🛡️</span>
          <span class="hop-name">SLB</span>
          <span class="hop-sub">47.96.12.20 · 一个入口</span>
        </div>

        <div class="hop-wire" :class="{ active: step >= 1 }">
          <span class="hop-packet" :class="{ run: step <= 1 }" />
          <span class="hop-label">:443</span>
        </div>

        <div class="hop-box ingress" :class="{ on: step >= 2, bad: step === 2 }">
          <span class="hop-icon">🧭</span>
          <span class="hop-name">ingress</span>
          <span class="hop-sub">{{ step >= 2 ? 'host + path 匹配' : 'ingress-nginx' }}</span>
        </div>
      </div>

      <div class="hop-row second">
        <div class="hop-box svc" :class="{ on: step >= 3 }">
          <span class="hop-icon">⚖️</span>
          <span class="hop-name">Service</span>
          <span class="hop-sub">{{ step >= 3 ? 'tenant-a-web:80' : '等待规则' }}</span>
        </div>

        <div class="hop-wire" :class="{ active: step >= 3 }">
          <span class="hop-packet" :class="{ run: step <= 3 }" />
          <span class="hop-label">endpoints</span>
        </div>

        <div class="hop-box pods" :class="{ on: step >= 4 }">
          <span class="hop-icon">📦</span>
          <span class="hop-name">Pod ×3</span>
          <span class="hop-sub">{{ step >= 4 ? 'tenant-a-web-…' : 'RoundRobin' }}</span>
        </div>

        <div class="hop-note">
          <span :class="{ dim: step !== 2 }">404 · 规则没匹配</span>
          <span :class="{ dim: step !== 3 }">503 · 没有 endpoints</span>
        </div>
      </div>
    </div>
  </AnimFrame>
</template>
