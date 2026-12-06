import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { locale, setLocale } from './i18n'
import { startClock } from './sim/cluster'
import { startLabSession } from './sim/session'
import { chapters } from './content'
import './styles/main.css'

setLocale(locale.value)
startLabSession(chapters.map((chapter) => chapter.slug))
startClock()

createApp(App).use(router).mount('#app')
