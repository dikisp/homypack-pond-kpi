import type { IncomingMessage, ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { handleLayoutingProxyRequest } from './server/homypackLayoutingService.ts'

function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function attachLayoutingMiddleware(middlewares: Connect.Server) {
  middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    const urlPath = req.url ?? '/'
    if (!urlPath.startsWith('/api/layouting/')) {
      next()
      return
    }
    try {
      // Baca env server-side langsung dari .env (tanpa prefix VITE_), tidak pernah masuk bundle browser
      const serverEnv = loadEnv('', process.cwd(), '')
      const baseUrl =
        serverEnv.HOMYPACK_API_BASE_URL || process.env.HOMYPACK_API_BASE_URL || ''
      const apiToken =
        serverEnv.HOMYPACK_API_TOKEN || process.env.HOMYPACK_API_TOKEN || ''

      const method = (req.method || 'GET').toUpperCase()
      const hasBody = method !== 'GET' && method !== 'HEAD'
      const bodyText = hasBody ? await readRawBody(req) : undefined
      const webReq = new Request(`http://localhost${urlPath}`, {
        method,
        headers: {
          'Content-Type': req.headers['content-type'] || 'application/json',
        },
        ...(hasBody ? { body: bodyText } : {}),
      })

      const proxyResp = await handleLayoutingProxyRequest(
        webReq,
        { baseUrl, apiToken },
        '/api/layouting',
      )

      res.statusCode = proxyResp.status
      proxyResp.headers.forEach((value, key) => {
        res.setHeader(key, value)
      })
      res.end(await proxyResp.text())
    } catch (err) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          ok: false,
          code: 'PROXY_INTERNAL_ERROR',
          error: err instanceof Error ? err.message : 'Gagal memproses proxy layouting.',
        }),
      )
    }
  })
}

function homypackLayoutingProxyPlugin(): Plugin {
  return {
    name: 'homypack-layouting-proxy',
    configureServer(server) {
      attachLayoutingMiddleware(server.middlewares)
    },
    configurePreviewServer(server) {
      attachLayoutingMiddleware(server.middlewares)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), homypackLayoutingProxyPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
})
