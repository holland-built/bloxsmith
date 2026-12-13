import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './present.css'
import Present from './Present.jsx'

// The customer presentation: made-up data only, on a page of its own. The
// server sends it with a policy that makes the browser refuse every request
// (go/csp.go), and present.test.js fails if an import here reaches live code.
createRoot(document.getElementById('root')).render(<StrictMode><Present /></StrictMode>)
