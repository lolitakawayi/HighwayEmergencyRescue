import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// 允许通过开发服务器写回的数据文件（仅限 public/data 下这三份）
const ALLOWED_FILES = new Set(['resources.json', 'hospitals.json', 'scenarios.json']);

// 每个文件允许被 patch 覆盖的顶层字段（白名单，其余字段一律拒绝写入）
const FILE_FIELDS = {
  'resources.json': new Set(['depots', 'coord_system']),
  'hospitals.json': new Set(['hospitals']),
  'scenarios.json': new Set(['scenarios']),
};

// 这些白名单字段必须是数组，防止把对象/字符串塞进列表字段破坏后续渲染
const ARRAY_FIELDS = new Set(['depots', 'hospitals', 'scenarios']);

// 请求体大小上限，避免异常或恶意请求撑爆开发服务器内存
const MAX_BODY_BYTES = 2 * 1024 * 1024;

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
        let tooLarge = false;
        req.on('data', (chunk) => {
          if (tooLarge) return;
          body += chunk;
          if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) tooLarge = true;
        });
        req.on('end', () => {
          const send = (status, payload) => {
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(payload));
          };
          if (tooLarge) {
            return send(413, { ok: false, error: '请求体过大' });
          }
          try {
            const { file, patch } = JSON.parse(body || '{}');
            if (!ALLOWED_FILES.has(file)) throw new Error(`不允许写入文件：${file}`);
            if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
              throw new Error('缺少要写入的 patch 数据');
            }
            // 字段白名单校验：只允许覆盖该文件已知的顶层字段，且列表字段必须为数组
            const allowed = FILE_FIELDS[file] || new Set();
            for (const [key, value] of Object.entries(patch)) {
              if (!allowed.has(key)) throw new Error(`不允许修改字段：${key}`);
              if (ARRAY_FIELDS.has(key) && !Array.isArray(value)) {
                throw new Error(`字段 ${key} 必须为数组`);
              }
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