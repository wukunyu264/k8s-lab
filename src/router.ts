import { createRouter, createWebHashHistory } from 'vue-router'
import ChapterView from './views/ChapterView.vue'
import HomeView from './views/HomeView.vue'
import ProgressView from './views/ProgressView.vue'
import SandboxView from './views/SandboxView.vue'
import CurriculumView from './views/CurriculumView.vue'
import ChallengeView from './views/ChallengeView.vue'
import { challengeById, challengeSessionKey } from './content/challenges'
import { switchLabSession } from './sim/session'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/chapter/:slug', name: 'chapter', component: ChapterView },
    { path: '/challenge/:id', name: 'challenge', component: ChallengeView },
    { path: '/progress', name: 'progress', component: ProgressView },
    { path: '/sandbox', name: 'sandbox', component: SandboxView },
    { path: '/curriculum', name: 'curriculum', component: CurriculumView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior(to, _from, saved) {
    if (saved) return saved
    if (to.hash) {
      const target = document.getElementById(to.hash.slice(1))
      if (target) {
        const headerHeight = document.querySelector('header.topbar')?.clientHeight ?? 0
        return { el: target, top: headerHeight + 16 }
      }
    }
    return { top: 0 }
  },
})

router.afterEach((to, _from, failure) => {
  if (failure) return
  const challenge = to.name === 'challenge' ? challengeById(to.params.id) : undefined
  switchLabSession(challenge ? { key: challengeSessionKey(challenge.id), manifest: challenge.manifest, setup: challenge.setup } : undefined)
})
