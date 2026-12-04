<script setup lang="ts">
import TopBar from './components/TopBar.vue'
</script>

<template>
  <div class="app">
    <TopBar />
    <main class="app-main">
      <RouterView />
    </main>
  </div>
</template>
