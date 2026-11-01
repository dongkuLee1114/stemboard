import http from 'node:http'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        // 개발 서버 → 백엔드 연결을 요청마다 새로 연다.
        // 연결을 재사용(keep-alive)하면, 백엔드가 5초 동안 놀던 연결을 닫는 순간과
        // 그 연결로 새 요청을 보내는 순간이 겹칠 때 요청이 끊긴다 (가끔 뜨는 Failed to fetch)
        agent: new http.Agent({ keepAlive: false }),
      },
    },
  },
})
