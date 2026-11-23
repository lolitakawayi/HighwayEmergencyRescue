import { defineConfig } from 'vite';

// Vite 工程配置
// - server.host: 允许局域网访问，方便小组联调与答辩演示
// - base: 使用相对路径，方便构建产物直接放到任意静态目录打开
export default defineConfig({
  server: {
    host: true,
    port: 5173,
    open: false,
  },
  base: './',
});