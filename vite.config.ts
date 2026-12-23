import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// 手機的動作感測器只在 HTTPS 下可用，所以 `npm run dev:phone` 會啟用自簽憑證。
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'phone' ? [basicSsl()] : [])],
  build: { chunkSizeWarningLimit: 1600 },
}))
