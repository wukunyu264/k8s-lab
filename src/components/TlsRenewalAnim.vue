<script setup lang="ts">
import { computed } from 'vue'
import AnimFrame from './AnimFrame.vue'
import { useStepper } from '../composables/useStepper'
import { l } from '../i18n'
import type { Loc } from '../i18n'

const title: Loc = { zh: '从申请到自动续期', en: 'From request to renewal' }

const captions: Loc[] = [
  {
    zh: '你创建一个 Certificate：内容只有「要 shop.sim.k8slab.io，存到 Secret shop-tls，用 letsencrypt 这个 issuer 申请」。',
    en: 'You create a Certificate: all it says is "I want shop.sim.k8slab.io, stored in Secret shop-tls, from the letsencrypt issuer".',
  },
  {
    zh: 'cert-manager 生成密钥，创建 CertificateRequest，然后去找 ACME 服务器证明这个域名是你的。',
    en: 'cert-manager generates a key, creates a CertificateRequest, then asks the ACME server to prove the domain is yours.',
  },
  {
    zh: 'HTTP-01 挑战：ACME 服务器访问 http://shop.sim.k8slab.io/.well-known/acme-challenge/…，能读到内容就算通过。',
    en: 'The HTTP-01 challenge: the ACME server fetches http://shop.sim.k8slab.io/.well-known/acme-challenge/… and reads it back.',
  },
  {
    zh: '验证通过，签发成功。证书和私钥被写进 Secret shop-tls（类型 kubernetes.io/tls），Ingress 引用的就是这个名字。',
    en: 'Validation passes and the certificate is issued. Certificate and key go into Secret shop-tls (type kubernetes.io/tls) — the name the Ingress references.',
  },
  {
    zh: '90 天有效期，剩 30 天时自动续期：重走一遍流程，覆盖同一个 Secret。Ingress 不用改，服务不用重启。',
    en: 'Valid for 90 days; when 30 remain it renews: same flow again, overwriting the same Secret. The Ingress does not change and nothing restarts.',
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
    <div class="certflow">
      <div class="certflow-track">
        <div class="certflow-node" :class="{ on: step >= 0, done: step > 0 }">
          <span class="certflow-icon">📜</span>
          <span class="certflow-name">Certificate</span>
          <span class="certflow-sub">shop-cert</span>
        </div>
        <span class="certflow-arrow" :class="{ active: step >= 1 }">→</span>
        <div class="certflow-node" :class="{ on: step >= 1, done: step > 2 }">
          <span class="certflow-icon">🔁</span>
          <span class="certflow-name">cert-manager</span>
          <span class="certflow-sub">{{ step >= 2 ? 'HTTP-01 挑战' : '创建请求' }}</span>
        </div>
        <span class="certflow-arrow" :class="{ active: step >= 2 }">→</span>
        <div class="certflow-node acme" :class="{ on: step >= 2, done: step > 2 }">
          <span class="certflow-icon">🏛️</span>
          <span class="certflow-name">ACME</span>
          <span class="certflow-sub">Let's Encrypt</span>
        </div>
        <span class="certflow-arrow" :class="{ active: step >= 3 }">→</span>
        <div class="certflow-node secret" :class="{ on: step >= 3 }">
          <span class="certflow-icon">🔑</span>
          <span class="certflow-name">Secret</span>
          <span class="certflow-sub">shop-tls</span>
        </div>
      </div>

      <div class="certflow-cert" :class="{ live: step >= 3, renew: step >= 4 }">
        <div class="certflow-cert-head">
          <span>shop.sim.k8slab.io</span>
          <span class="certflow-badge">{{ step >= 4 ? 'RENEWED' : step >= 3 ? 'READY' : 'ISSUING' }}</span>
        </div>
        <div class="certflow-bar">
          <i :style="{ width: step >= 4 ? '100%' : step >= 3 ? '70%' : '18%' }" />
        </div>
        <div class="certflow-cert-foot">
          <span>{{ step >= 4 ? 'valid again for 90 days' : step >= 3 ? 'expires in 90 days' : 'waiting for the ACME server' }}</span>
          <span v-if="step >= 4" class="certflow-renew">↻ 30 天前自动续期</span>
        </div>
      </div>
    </div>
  </AnimFrame>
</template>
