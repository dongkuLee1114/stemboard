import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],   // ← 기존 줄 그대로
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8000',
    },
  },
})