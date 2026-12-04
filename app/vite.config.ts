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

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), diagramAgentApi()],
})
