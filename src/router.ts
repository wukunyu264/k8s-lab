import { createRouter, createWebHashHistory } from 'vue-router'
import ChapterView from './views/ChapterView.vue'
import HomeView from './views/HomeView.vue'
import ProgressView from './views/ProgressView.vue'
import SandboxView from './views/SandboxView.vue'
import CurriculumView from './views/CurriculumView.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/chapter/:slug', name: 'chapter', component: ChapterView },
    { path: '/progress', name: 'progress', component: ProgressView },
    { path: '/sandbox', name: 'sandbox', component: SandboxView },
    { path: '/curriculum', name: 'curriculum', component: CurriculumView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior(_to, _from, saved) {
    if (saved) return saved
    return { top: 0 }
  },
})
