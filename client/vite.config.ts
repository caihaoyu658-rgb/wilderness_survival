import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // 监听所有网卡，允许局域网内其他电脑访问
    host: true,
    // 允许开发服务器读取项目外的 shared 目录（两端共用的地图和规则代码）
    fs: {
      allow: ['.', '../shared'],
    },
    // 把 WebSocket 请求转发到本地服务端，客户端无需写死服务器地址
    proxy: {
      '/ws': { target: 'http://localhost:3000', ws: true },
    },
  },
  build: {
    // Phaser 本身体积较大，单独拆包并放宽告警阈值
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          phaser: ['phaser'],
        },
      },
    },
  },
})
