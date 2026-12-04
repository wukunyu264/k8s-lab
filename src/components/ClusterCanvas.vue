<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import NodeCard from './NodeCard.vue'
import PodChip from './PodChip.vue'
import {
  checkTls,
  cluster,
  endpointsOf,
  gpuOwnerPod,
  pendingPods,
  quotaUsage,
  setSelection,
  totalCardsUsed,
  totalGpu,
  totalGpuCapacity,
  totalGpuUsed,
} from '../sim/cluster'
import { ageOf, nsColor, pct } from '../sim/format'
import { l, t } from '../i18n'
import type { KPod, KService } from '../sim/types'

const used = computed(() => totalGpuUsed())
const cardsTotal = computed(() => totalGpu())
const unitsTotal = computed(() => totalGpuCapacity())
const unitsUsed = computed(() => used)
const cardsInUse = computed(() => totalCardsUsed())
const showUnits = computed(() => cluster.nodes.some((n) => n.slicesPerCard > 1))

interface PoolCard {
  key: string
  node: string
  index: number
  used: boolean
  color: string
  title: string
  pod: KPod | null
}

const cards = computed<PoolCard[]>(() => {
  const list: PoolCard[] = []
  for (const node of cluster.nodes) {
    for (let card = 0; card < node.gpu; card++) {
      let ownerPod: KPod | null = null
      for (let s = 0; s < node.slicesPerCard; s++) {
        const pod = gpuOwnerPod(node, card * node.slicesPerCard + s)
        if (pod) {
          ownerPod = pod
          break
        }
      }
      list.push({
        key: `${node.name}-${card}`,
        node: node.name,
        index: card,
        used: !!ownerPod,
        color: ownerPod ? nsColor(ownerPod.namespace) : 'transparent',
        title: ownerPod
          ? `${node.name} · GPU ${card} · ${ownerPod.namespace}/${ownerPod.name}`
          : `${node.name} · GPU ${card} · free`,
        pod: ownerPod,
      })
    }
  }
  return list
})

const pending = computed(() => pendingPods())
const events = computed(() => cluster.events.slice(0, 4))
const services = computed(() => cluster.services)
const ingresses = computed(() => cluster.ingresses)
const certificates = computed(() => cluster.certificates)

function ingressPaths(ingress: (typeof cluster.ingresses)[number]) {
  return ingress.rules.flatMap((rule) => rule.paths.map((path) => ({ ...path, host: rule.host })))
}

function ingressTlsState(ingress: (typeof cluster.ingresses)[number]): 'ok' | 'bad' | null {
  if (!ingress.tls) return null
  const host = ingress.tls.hosts[0] ?? ingress.rules[0]?.host ?? ''
  return checkTls(ingress, host).ok ? 'ok' : 'bad'
}

function selectIngress(ingress: (typeof cluster.ingresses)[number]) {
  setSelection({ kind: 'ingress', name: ingress.name, namespace: ingress.namespace })
}

const pulse = ref<{ id: number; service: string; pod: string | null; ok: boolean } | null>(null)
watch(
  () => cluster.traffic,
  (traffic) => {
    if (!traffic) return
    pulse.value = { id: traffic.id, service: traffic.serviceName, pod: traffic.podName, ok: traffic.ok }
    const id = traffic.id
    window.setTimeout(() => {
      if (pulse.value?.id === id) pulse.value = null
    }, 1800)
  },
)

function servicePulse(svc: KService) {
  return pulse.value && pulse.value.service === svc.name ? pulse.value : null
}

function endpointHit(svc: KService, pod: KPod) {
  const p = servicePulse(svc)
  return !!p && p.pod === pod.name
}

const quotas = computed(() =>
  cluster.quotas.map((q) => {
    const usedNow = quotaUsage(q.namespace)
    return {
      ...q,
      used: usedNow,
      gpuFrac: q.hard.gpu ? Math.min(1, usedNow.gpu / q.hard.gpu) : 0,
      podFrac: q.hard.pods ? Math.min(1, usedNow.pods / q.hard.pods) : 0,
    }
  }),
)
const policies = computed(() => cluster.netpols)
const showTenancy = computed(() => quotas.value.length > 0 || policies.value.length > 0)

function onCard(card: PoolCard) {
  if (card.pod) setSelection({ kind: 'pod', name: card.pod.name, namespace: card.pod.namespace })
  else setSelection({ kind: 'node', name: card.node })
}

function selectPod(pod: KPod) {
  setSelection({ kind: 'pod', name: pod.name, namespace: pod.namespace })
}

function selectService(svc: KService) {
  setSelection({ kind: 'service', name: svc.name, namespace: svc.namespace })
}
</script>

<template>
  <div class="canvas">
    <section class="pool-strip">
      <div class="pool-head">
        <span class="pool-title">{{ t('lab.gpus') }}</span>
        <span v-if="showUnits" class="pool-count">{{ unitsUsed }}/{{ unitsTotal }} units</span>
        <span v-else class="pool-count">{{ cardsInUse }}/{{ cardsTotal }}</span>
        <div class="pool-legend">
          <span class="legend-item"><i class="swatch" :style="{ background: nsColor('tenant-a') }" />{{ t('lab.legend.tenantA') }}</span>
          <span class="legend-item"><i class="swatch" :style="{ background: nsColor('tenant-b') }" />{{ t('lab.legend.tenantB') }}</span>
        </div>
      </div>
      <div class="pool-dots" :style="{ '--count': cards.length }">
        <button
          v-for="card in cards"
          :key="card.key"
          class="pool-dot"
          :class="{ used: card.used }"
          :style="{ '--ns': card.color }"
          :title="card.title"
          @click="onCard(card)"
        />
      </div>
    </section>

    <section v-if="ingresses.length" class="ingress-strip">
      <div class="strip-head">
        <span>{{ l({ zh: '入口', en: 'Ingress' }) }}</span>
        <span class="strip-count ingress">{{ ingresses.length }}</span>
        <span v-if="cluster.ingressAddress" class="ingress-addr">{{ cluster.ingressAddress }}</span>
        <span v-else class="ingress-addr pending">{{ l({ zh: 'SLB 分配中', en: 'slb pending' }) }}</span>
      </div>
      <div class="ingress-rows">
        <button v-for="ingress in ingresses" :key="ingress.uid" class="ingress-row" @click="selectIngress(ingress)">
          <div class="ing-line">
            <span class="ing-icon">🧭</span>
            <span class="ing-name">{{ ingress.name }}</span>
            <span class="ing-host">{{ ingress.rules.map((r) => r.host).join(', ') }}</span>
            <span v-if="ingressTlsState(ingress)" class="ing-tls" :class="ingressTlsState(ingress)">TLS</span>
          </div>
          <div class="ing-path-row">
            <span v-for="(path, i) in ingressPaths(ingress)" :key="i" class="ing-path">
              {{ path.path }} → {{ path.serviceName }}
            </span>
          </div>
        </button>
      </div>
    </section>

    <section v-if="certificates.length" class="cert-strip">
      <div class="strip-head">
        <span>{{ l({ zh: '证书', en: 'Certificates' }) }}</span>
        <span class="strip-count cert">{{ certificates.length }}</span>
      </div>
      <div class="cert-rows">
        <span v-for="cert in certificates" :key="cert.uid" class="cert-chip" :class="cert.phase.toLowerCase()">
          🔑 {{ cert.secretName }} · {{ cert.phase }}
        </span>
      </div>
    </section>

    <section v-if="services.length" class="service-strip">
      <div class="strip-head">
        <span>{{ l({ zh: '服务', en: 'Services' }) }}</span>
        <span class="strip-count">{{ services.length }}</span>
      </div>
      <div class="service-rows">
        <button
          v-for="svc in services"
          :key="svc.uid"
          class="service-row"
          :class="{ hit: !!servicePulse(svc), miss: servicePulse(svc) && !servicePulse(svc)?.ok }"
          @click="selectService(svc)"
        >
          <div class="svc-line">
            <span class="svc-icon">⇄</span>
            <span class="svc-name">{{ svc.name }}</span>
            <span class="svc-type">{{ svc.type === 'LoadBalancer' ? 'LB' : svc.type === 'NodePort' ? 'NP' : 'CIP' }}</span>
            <span class="svc-ip">{{ svc.externalIP ?? svc.clusterIP }}</span>
            <span class="svc-eps" :class="{ zero: endpointsOf(svc).length === 0 }">{{ endpointsOf(svc).length }} ep</span>
          </div>
          <div class="svc-eps-row">
            <span
              v-for="pod in endpointsOf(svc)"
              :key="pod.uid"
              class="svc-ep"
              :class="{ hit: endpointHit(svc, pod) }"
              :style="{ '--ns': nsColor(pod.namespace) }"
            >{{ pod.name.replace(/^.*?web-/, '') }}</span>
            <span v-if="!endpointsOf(svc).length" class="svc-ep zero">no matching pods</span>
          </div>
        </button>
      </div>
    </section>

    <section v-if="showTenancy" class="tenancy-strip">
      <div v-for="quota in quotas" :key="quota.name" class="quota-row">
        <span class="tenancy-ns">{{ quota.namespace }}</span>
        <span class="quota-item">
          GPU {{ quota.used.gpu }}/{{ quota.hard.gpu ?? '∞' }}
        </span>
        <span class="quota-item">Pods {{ quota.used.pods }}/{{ quota.hard.pods ?? '∞' }}</span>
        <div class="bar inline"><i :style="{ width: pct(Math.max(quota.gpuFrac, quota.podFrac)) }" /></div>
      </div>
      <div v-for="policy in policies" :key="policy.name" class="netpol-row">
        <span class="tenancy-ns">{{ policy.namespace }}</span>
        <span class="netpol-name">{{ policy.name }}</span>
        <span class="netpol-allow" :class="{ deny: !policy.allowFrom.length }">
          {{ policy.allowFrom.length ? policy.allowFrom.join(', ') : l({ zh: '拒绝所有入站', en: 'deny all ingress' }) }}
        </span>
      </div>
    </section>

    <section class="pending-rail" :class="{ slim: !pending.length }">
      <div class="rail-head">
        <span>{{ t('lab.pendingQueue') }}</span>
        <span v-if="pending.length" class="rail-count">{{ pending.length }}</span>
        <span v-else class="rail-empty">{{ t('lab.noPending') }}</span>
      </div>
      <TransitionGroup v-if="pending.length" name="chip" tag="div" class="rail-items">
        <PodChip v-for="pod in pending" :key="pod.uid" :pod="pod" @select="selectPod" />
      </TransitionGroup>
      <p v-if="pending.length && pending[0].message" class="rail-reason" :title="pending[0].message">
        {{ pending[0].message }}
      </p>
    </section>

    <section class="node-grid">
      <TransitionGroup name="node-pop">
        <NodeCard v-for="node in cluster.nodes" :key="node.name" :node="node" />
      </TransitionGroup>
    </section>

    <section class="event-strip">
      <div class="event-head">{{ t('lab.events') }}</div>
      <TransitionGroup name="event-slide" tag="div" class="event-items">
        <div v-for="ev in events" :key="ev.id" class="event-row" :class="ev.type.toLowerCase()">
          <span class="ev-reason">{{ ev.reason }}</span>
          <span class="ev-msg">{{ ev.message }}</span>
          <span class="ev-age">{{ ageOf(ev.at) }}</span>
        </div>
      </TransitionGroup>
      <div v-if="!events.length" class="event-empty">{{ t('lab.noEvents') }}</div>
    </section>
  </div>
</template>
