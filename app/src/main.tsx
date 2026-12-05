import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import CopilotApp from './copilot/CopilotApp.tsx'
import { setDefaultEdgeStyle, setDefaultLayout } from './concepts/tier-rails/index'

// ?edges=hybrid|auto|ortho|straight|octi picks the line style for diagrams compiled in this tab (see knowledge/32-edge-styles.md)
setDefaultEdgeStyle(new URLSearchParams(location.search).get('edges'))
setDefaultLayout(new URLSearchParams(location.search).get('layout'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(location.search).has('copilot') ? <CopilotApp /> : <App />}
  </StrictMode>,
)
