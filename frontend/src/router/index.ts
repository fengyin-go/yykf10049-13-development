import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import PrintReconView from '@/views/PrintReconView.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/print-recon', name: 'print-recon', component: PrintReconView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
