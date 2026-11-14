import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { InviteGate } from './components/InviteGate'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <InviteGate>
      <App />
    </InviteGate>
  </StrictMode>,
)
