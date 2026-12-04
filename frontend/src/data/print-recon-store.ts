import { emptyState } from '@/domain/print-recon'
import type { ReconState } from '@/domain/print-recon'

// 打印核销单独立持久化：与通用业务数据分开存放，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-sampler:print-recon'

let cache: ReconState | null = null

export function loadReconState(): ReconState {
  if (cache) {
    return cache
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as ReconState
        if (parsed && Array.isArray(parsed.orders)) {
          cache = parsed
          return cache
        }
      } catch {
        // 数据损坏时回落到空状态重新播种
      }
    }
    cache = emptyState()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
    return cache
  }
  cache = emptyState()
  return cache
}

export function saveReconState(state: ReconState): void {
  cache = state
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }
}

export function resetReconState(): ReconState {
  const state = emptyState()
  saveReconState(state)
  return state
}

export function reconStorageKey(): string {
  return STORAGE_KEY
}
