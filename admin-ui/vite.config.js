import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: '/admin/',
  plugins: [vue()],
  build: {
    outDir: '../stashtool/webui',
    emptyOutDir: true,
  },
  server: {
    port: 5199,
    proxy: {
      '/admin/api': 'http://127.0.0.1:18096',
    },
  },
})
