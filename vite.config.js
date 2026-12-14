import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// 允许通过开发服务器写回的数据文件（仅限 public/data 下这三份）
const ALLOWED_FILES = new Set(['resources.json', 'hospitals.json', 'scenarios.json']);

/**
 * 数据持久化插件：为开发服务器提供 POST /api/data 接口。
 * 浏览器端编辑资源点（驻点/医院）后，通过该接口把变更写回 public/data/*.json，
 * 实现“修改的数据保存到 JSON 文件”。仅在 `npm run dev` 下生效。
 */
function dataPersistencePlugin() {
  return {
    name: 'data-persistence',
    configureServer(server) {
      server.middlewares.use('/api/data', (req, res, next) => {
        if (req.method !== 'POST') return next();

        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          const send = (status, payload) => {
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(payload));
          };
          try {
            const { file, patch } = JSON.parse(body || '{}');
            if (!ALLOWED_FILES.has(file)) throw new Error(`不允许写入文件：${file}`);
            if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
              throw new Error('缺少要写入的 patch 数据');
            }
            const filePath = path.resolve(server.config.root, 'public/data', file);
            const prev = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
            const next = { ...prev, ...patch };
            fs.writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
            send(200, { ok: true });
          } catch (e) {
            send(500, { ok: false, error: e && e.message ? e.message : String(e) });
          }
        });
      });
    },
  };
}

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
  plugins: [dataPersistencePlugin()],
});