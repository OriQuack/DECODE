import * as api from '../api'
import type { ActivationExamples } from '../types'

// ============================================================================
// MODULE-LEVEL CACHE
// ============================================================================

/**
 * Module-level cache for activating examples.
 *
 * This cache persists outside the React/Zustand lifecycle, surviving:
 * - React StrictMode double-renders
 * - Zustand store recreations
 * - Component remounts
 *
 * Only cleared on actual page reload or explicit clearActivationCache() call.
 * This is critical because activation data never changes during a session.
 */
let activationExamplesCache: Record<number, ActivationExamples> | null = null
let activationFetchPromise: Promise<Record<number, ActivationExamples>> | null = null

// ============================================================================
// ACTIVATION DATA ACTIONS
// ============================================================================

/**
 * Factory function to create activation data-related actions for the store
 *
 * This module provides centralized caching and request deduplication for
 * activating examples data, eliminating duplicate fetches across components.
 */
export const createActivationActions = (set: any, get: any) => ({
  /**
   * Fetch activating examples for given feature IDs with smart deduplication
   *
   * Features:
   * - Skips already-cached features (cache hit)
   * - Skips currently-loading features (deduplication)
   * - Batches remaining features into single API call
   * - Updates global cache for all components to use
   *
   * @param featureIds - Array of feature IDs to fetch
   * @returns Promise that resolves when fetch completes
   */
  fetchActivationExamples: async (featureIds: number[]) => {
    const { activationExamples, activationLoading } = get()

    if (!featureIds || featureIds.length === 0) {
      return
    }

    // Filter out already-cached and currently-loading features
    const uniqueIds = Array.from(new Set(featureIds))
    const uncachedIds = uniqueIds.filter(id => {
      const isCached = activationExamples[id] !== undefined
      const isLoading = activationLoading.has(id)
      return !isCached && !isLoading
    })

    if (uncachedIds.length === 0) {
      return
    }

    // Mark features as loading (deduplication)
    set((state: any) => ({
      activationLoading: new Set([...state.activationLoading, ...uncachedIds]),
      activationLoadingState: true
    }))

    try {
      // Fetch activating examples from API
      const examples = await api.getActivationExamples(uncachedIds)

      // Merge into global cache
      set((state: any) => ({
        activationExamples: {
          ...state.activationExamples,
          ...examples
        },
        // Remove fetched IDs from loading set
        activationLoading: new Set(
          Array.from(state.activationLoading as Set<number>).filter(
            (id: number) => !uncachedIds.includes(id)
          )
        )
      }))

      // Check if all loading complete
      const updatedState = get()
      if (updatedState.activationLoading.size === 0) {
        set({ activationLoadingState: false })
      }

    } catch (error) {
      console.error('[Store.fetchActivationExamples] Failed to fetch:', error)

      // Remove failed IDs from loading set
      set((state: any) => ({
        activationLoading: new Set(
          Array.from(state.activationLoading as Set<number>).filter(
            (id: number) => !uncachedIds.includes(id)
          )
        ),
        activationLoadingState: state.activationLoading.size > uncachedIds.length
      }))

      throw error
    }
  },

  /**
   * Get activation data for a specific feature (selector)
   *
   * @param featureId - Feature ID to retrieve
   * @returns activating examples or undefined if not cached
   */
  getActivationData: (featureId: number): ActivationExamples | undefined => {
    const state = get()
    return state.activationExamples[featureId]
  },

  /**
   * Check if activation data is cached for a feature
   *
   * @param featureId - Feature ID to check
   * @returns true if cached, false otherwise
   */
  isActivationDataCached: (featureId: number): boolean => {
    const state = get()
    return state.activationExamples[featureId] !== undefined
  },

  /**
   * Check if activation data is currently loading for a feature
   *
   * @param featureId - Feature ID to check
   * @returns true if loading, false otherwise
   */
  isActivationDataLoading: (featureId: number): boolean => {
    const state = get()
    return state.activationLoading.has(featureId)
  },

  /**
   * Fetch ALL activating examples using pre-computed cached endpoint.
   *
   * This is the OPTIMIZED method for loading all activating examples:
   * - Single request for all ~16k features
   * - Binary format (MessagePack + gzip) for fast transfer
   * - Pre-computed on backend startup
   *
   * Performance: ~15-25s vs ~100s for chunked JSON loading
   */
  fetchAllActivationsCached: async () => {
    // Check module-level cache first (survives store recreation)
    if (activationExamplesCache && Object.keys(activationExamplesCache).length > 0) {
      set({
        activationExamples: activationExamplesCache,
        activationLoading: new Set<number>(),
        activationLoadingState: false
      })
      return
    }

    // If a fetch is already in progress, await the same promise (fixes StrictMode race condition)
    if (activationFetchPromise) {
      const examples = await activationFetchPromise
      set({
        activationExamples: examples,
        activationLoading: new Set<number>(),
        activationLoadingState: false
      })
      return
    }

    const state = get()

    // Check store-level cache (fallback)
    const cacheSize = Object.keys(state.activationExamples).length
    if (cacheSize > 0) {
      // Also update module-level cache for future store recreations
      activationExamplesCache = state.activationExamples
      return
    }

    // Create shared promise so concurrent callers await the same fetch
    activationFetchPromise = api.getAllActivationExamplesCached()
    set({ activationLoadingState: true })

    try {
      const examples = await activationFetchPromise

      // Store in both module-level and store-level cache
      activationExamplesCache = examples

      set({
        activationExamples: examples,
        activationLoading: new Set<number>(),
        activationLoadingState: false
      })

    } catch (error) {
      console.error('[Store.fetchAllActivationsCached] Failed:', error)
      set({ activationLoadingState: false })
      throw error
    } finally {
      activationFetchPromise = null
    }
  },

  /**
   * Clear activation cache (for memory management or testing)
   * Clears both module-level and store-level caches.
   */
  clearActivationCache: () => {
    // Clear module-level cache
    activationExamplesCache = null
    activationFetchPromise = null
    // Clear store-level cache
    set({
      activationExamples: {},
      activationLoading: new Set<number>(),
      activationLoadingState: false
    })
  }
})
