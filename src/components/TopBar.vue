<script setup lang="ts">
import { l, toggleLocale, t } from '../i18n'
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">
      <span class="brand-mark">⎈</span>
      <span class="brand-text">
        <strong>K8s Lab</strong>
        <small>{{ t('app.tagline') }}</small>
      </span>
    </RouterLink>
    <nav class="topnav">
      <RouterLink to="/" class="navlink">{{ t('nav.home') }}</RouterLink>
      <RouterLink to="/progress" class="navlink">
        {{ l({ zh: '进度', en: 'Progress' }) }}
      </RouterLink>
      <RouterLink to="/sandbox" class="navlink">
        {{ l({ zh: '沙箱', en: 'Sandbox' }) }}
      </RouterLink>
      <button class="lang-btn" @click="toggleLocale">{{ t('nav.language') }}</button>
    </nav>
  </header>
</template>
