import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { LanguageProvider } from './locale'
import './styles.css'

const query = new QueryClient({ defaultOptions: { queries: { staleTime: 20_000, retry: 1, refetchOnWindowFocus: false } } })
createRoot(document.getElementById('root')!).render(
  <StrictMode><LanguageProvider><BrowserRouter><QueryClientProvider client={query}><App /></QueryClientProvider></BrowserRouter></LanguageProvider></StrictMode>,
)

