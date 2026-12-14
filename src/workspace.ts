import { createContext, useContext } from 'react'
import type { Shop, Staff } from './domain'

export const Workspace = createContext<{ shop: Shop; staff: Staff; logo: string } | null>(null)
export function useWorkspace() {
  const workspace = useContext(Workspace)
  if (!workspace) throw new Error('Workspace membership is required.')
  return workspace
}

