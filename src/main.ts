import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { locale, setLocale } from './i18n'
import { startClock } from './sim/cluster'
import './styles/main.css'

setLocale(locale.value)
startClock()

createApp(App).use(router).mount('#app')
