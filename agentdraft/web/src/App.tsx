import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Website from './pages/website/Website'

const Dashboard = lazy(() => import('./pages/dashboard/Dashboard'))

export default function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/" element={<Website />} />
      <Route path="/app/*" element={<Suspense fallback={<main role="status">Loading…</main>}><Dashboard /></Suspense>} />
      <Route path="*" element={<main><h1>Page not found</h1></main>} />
    </Routes>
  </BrowserRouter>
}
