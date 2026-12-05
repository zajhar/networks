import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Dev-only endpoint for the diagram agent (app/agent/): POST /api/diagram {prompt, compose?, coverage?, mock?}
// streams NDJSON events: {type:"line"} per generated DSL line, {type:"partial"} doc after each site, {type:"log"},
// then {type:"result"} (or {type:"error"}). The agent is loaded through Vite SSR so edits hot-reload.
function diagramAgentApi(): Plugin {
  return {
    name: 'diagram-agent-api',
    configureServer(server) {
      server.middlewares.use('/api/diagram', async (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return }
        let body = ''; for await (const c of req) body += c
        const { prompt, compose, coverage, mock } = JSON.parse(body || '{}')
        res.setHeader('Content-Type', 'application/x-ndjson')
        const send = (o: unknown) => res.write(JSON.stringify(o) + '\n')
        try {
          const { generateDiagram } = await server.ssrLoadModule('/agent/pipeline.ts')
          const models = mock ? await server.ssrLoadModule('/agent/fixtures/mock-models.ts').then(m => ({ generate: m.mockGenerate(), fast: m.mockFast() })) : undefined
          const r = await generateDiagram(String(prompt ?? ''), {
            models, compose: !!compose, coverage: coverage !== false,
            onLine: (line: string, kind: string) => send({ type: 'line', kind, line }),
            onPartialDoc: (doc: unknown) => send({ type: 'partial', doc }),
            onLog: (e: unknown) => send({ type: 'log', ...(e as object) }),
          })
          send({ type: 'result', ...r })
        } catch (e) { send({ type: 'error', message: String((e as Error)?.message ?? e) }) }
        res.end()
      })
    },
  }
}

// Dev endpoint for the canvas copilot (app/agent/canvas/handler.ts): POST /api/chat, AI SDK UI message stream (SSE).
// Adapts Node req/res to the framework-agnostic Web Request -> Response handler (the same one a Next.js route uses).
function canvasCopilotApi(): Plugin {
  return {
    name: 'canvas-copilot-api',
    configureServer(server) {
      server.middlewares.use('/api/chat', async (req, res) => {
        const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort() })
        let body = ''; for await (const c of req) body += c
        try {
          const { handleCanvasChat } = await server.ssrLoadModule('/agent/canvas/handler.ts')
          const r: Response = await handleCanvasChat(new Request('http://localhost/api/chat', { method: req.method, body: req.method === 'POST' ? body : undefined, headers: { 'content-type': 'application/json' }, signal: ac.signal }))
          res.statusCode = r.status; r.headers.forEach((v, k) => res.setHeader(k, v))
          if (r.body) for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk)
        } catch (e) { if (!res.headersSent) res.statusCode = 500; res.write(String((e as Error)?.message ?? e)) }
        res.end()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), diagramAgentApi(), canvasCopilotApi()],
})
