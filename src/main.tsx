import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Simulation } from './game/Simulation'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Simulation />
  </StrictMode>,
)
