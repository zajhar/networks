import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import CopilotApp from './copilot/CopilotApp.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(location.search).has('copilot') ? <CopilotApp /> : <App />}
  </StrictMode>,
)
