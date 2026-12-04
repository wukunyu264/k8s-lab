<script setup lang="ts">
import { l } from '../i18n'

/**
 * A decorative, purely CSS-animated band that shows the lab's core story:
 * one request → Service → an endpoint, while the GPU pool fills up.
 * No state, no timers — just keyframes, so it costs nothing when idle.
 */
const pods = [
  { name: 'tenant-a-web-0a1b', card: 0, ns: 'a' },
  { name: 'tenant-a-web-7c3d', card: 1, ns: 'a' },
  { name: 'tenant-b-web-4e5f', card: 2, ns: 'b' },
]

const cards = Array.from({ length: 8 }, (_v, i) => i)
</script>

<template>
  <section class="flow-band" aria-hidden="true">
    <header class="flow-head">
      <span class="flow-title">{{ l({ zh: '一次请求，怎么落到某个 Pod 上', en: 'How one request reaches a Pod' }) }}</span>
      <span class="flow-live"><i class="flow-live-dot" />LIVE</span>
    </header>

    <div class="flow-stage">
      <div class="flow-source">
        <div class="flow-box svc">
          <span class="flow-tag">Service · ClusterIP</span>
          <span class="flow-name">tenant-a-web</span>
          <span class="flow-ip">10.96.0.21:80</span>
        </div>
        <div class="flow-endpoints">3 endpoints</div>
      </div>

      <div class="flow-lanes">
        <div v-for="(pod, i) in pods" :key="pod.name" class="flow-lane" :style="{ '--d': `${i * 0.82}s` }">
          <span class="flow-wire"><i class="flow-packet" /></span>
          <div class="flow-box pod" :class="pod.ns === 'b' ? 'ns-b' : 'ns-a'">
            <span class="flow-name">{{ pod.name }}</span>
            <span class="flow-gpu-badge">1G</span>
          </div>
        </div>
      </div>
    </div>

    <div class="flow-pool">
      <span class="flow-pool-label">GPU POOL</span>
      <div class="flow-pool-cards">
        <span v-for="card in cards" :key="card" class="flow-pool-card" :style="{ '--i': card }" />
      </div>
      <span class="flow-pool-count">5 / 16</span>
      <span class="flow-queue">{{ l({ zh: '1 个排队中', en: '1 pending' }) }}</span>
    </div>
  </section>
</template>
