import * as api from '../api'
import { FLIP_HISTORY_WINDOW_SIZE } from '../components/ConvergenceIndicator'
import { isUserConfirmed } from '../lib/tagging-hooks/useCommitHistory'

// ============================================================================
// FEATURE SPLIT ACTIONS (Stage 1 - Pairs)
// ============================================================================

/**
 * Factory function to create Feature Split actions for the store
 * Stage 1: Pair-based selection and similarity sorting
 */
export const createFeatureSplitActions = (set: any, get: any) => ({
  // ============================================================================
  // FEATURE SPLITTING COUNTS GETTER
  // ============================================================================

  /**
   * Get feature counts derived from pair selection states
   * Returns: { fragmented, coherentSeparation, unsure, total }
   * Used by TagStagePanel and SelectionPanel for consistent counts
   */
  getFeatureSplittingCounts: () => {
    const state = get()
    const { pairSelectionStates, pairSelectionSources, allClusterPairs } = state
    const filteredFeatureIds = state.getSelectedNodeFeatures()

    if (!filteredFeatureIds || filteredFeatureIds.size === 0 || !allClusterPairs) {
      return { fragmented: 0, coherentSeparation: 0, unsure: 0, total: 0, fragmentedManual: 0, fragmentedAuto: 0, coherentSeparationManual: 0, coherentSeparationAuto: 0 }
    }

    // Track features by state (with source for user-confirmed/predicted distinction)
    const fragmentedFeatures = new Map<number, 'click' | 'threshold' | 'predicted'>()
    const coherentSeparationFeatures = new Map<number, 'click' | 'threshold' | 'predicted'>()

    for (const pair of allClusterPairs) {
      if (!filteredFeatureIds.has(pair.main_id) || !filteredFeatureIds.has(pair.similar_id)) continue

      const pairState = pairSelectionStates.get(pair.pair_key)
      const pairSource = pairSelectionSources.get(pair.pair_key) || 'click'

      if (pairState === 'selected') {
        // Update with priority: user-confirmed > predicted
        for (const id of [pair.main_id, pair.similar_id]) {
          const existing = fragmentedFeatures.get(id)
          if (!existing || (!isUserConfirmed(existing) && isUserConfirmed(pairSource))) {
            fragmentedFeatures.set(id, pairSource)
          }
        }
      } else if (pairState === 'rejected') {
        for (const id of [pair.main_id, pair.similar_id]) {
          const existing = coherentSeparationFeatures.get(id)
          if (!existing || (!isUserConfirmed(existing) && isUserConfirmed(pairSource))) {
            coherentSeparationFeatures.set(id, pairSource)
          }
        }
      }
    }

    // Count with priority: fragmented > coherent separation > unsure
    let fragmented = 0, coherentSeparation = 0, unsure = 0
    let fragmentedManual = 0, fragmentedAuto = 0, coherentSeparationManual = 0, coherentSeparationAuto = 0

    for (const featureId of filteredFeatureIds) {
      if (fragmentedFeatures.has(featureId)) {
        fragmented++
        if (isUserConfirmed(fragmentedFeatures.get(featureId))) fragmentedManual++
        else fragmentedAuto++
      } else if (coherentSeparationFeatures.has(featureId)) {
        coherentSeparation++
        if (isUserConfirmed(coherentSeparationFeatures.get(featureId))) coherentSeparationManual++
        else coherentSeparationAuto++
      } else {
        // Feature has no pairs OR untagged pairs - treat as unsure
        unsure++
      }
    }

    return {
      fragmented,
      coherentSeparation,
      unsure,
      total: filteredFeatureIds.size,
      fragmentedManual,
      fragmentedAuto,
      coherentSeparationManual,
      coherentSeparationAuto
    }
  },
  // ============================================================================
  // PAIR SIMILARITY SORT ACTION
  // ============================================================================

  sortPairsBySimilarity: async (allPairKeys: string[]) => {
    const state = get()
    const { pairSelectionStates, pairSelectionSources } = state

    // Validate: need at least 1 selected or rejected pair
    if (pairSelectionStates.size < 1) {
      console.warn('[Store.sortPairsBySimilarity] ⚠️  No pairs selected for similarity sort')
      return
    }

    if (!allPairKeys || allPairKeys.length === 0) {
      console.warn('[Store.sortPairsBySimilarity] ⚠️  No pair keys available')
      return
    }

    // Extract selected and rejected pair items with sources (ONLY manually labeled pairs)
    const selectedItems: { key: string; source: 'click' | 'threshold' }[] = []
    const rejectedItems: { key: string; source: 'click' | 'threshold' }[] = []

    pairSelectionStates.forEach((selectionState: string, pairKey: string) => {
      const source = pairSelectionSources.get(pairKey)
      // Only use user-confirmed pairs (click or threshold) for similarity sorting
      if (isUserConfirmed(source)) {
        const weightedSource = source === 'click' ? 'click' : 'threshold' as const
        if (selectionState === 'selected') {
          selectedItems.push({ key: pairKey, source: weightedSource })
        } else if (selectionState === 'rejected') {
          rejectedItems.push({ key: pairKey, source: weightedSource })
        }
      }
    })

    // Need at least one of each for meaningful sort
    if (selectedItems.length === 0 && rejectedItems.length === 0) {
      console.warn('[Store.sortPairsBySimilarity] ⚠️  Need at least one selected or rejected pair')
      return
    }

    try {
      set({ isPairSimilaritySortLoading: true })

      // Call API
      const response = await api.getPairSimilaritySort(
        selectedItems,
        rejectedItems,
        allPairKeys
      )

      // Convert to Map for easy lookup
      const scoresMap = new Map<string, number>()
      response.sorted_pairs.forEach((ps) => {
        scoresMap.set(ps.pair_key, ps.score)
      })

      // Generate selection signature to track this sort state
      // Format: "selected:[keys]|rejected:[keys]"
      const selectedSig = selectedItems.map(i => i.key).sort().join(',')
      const rejectedSig = rejectedItems.map(i => i.key).sort().join(',')
      const selectionSignature = `selected:${selectedSig}|rejected:${rejectedSig}`

      // Freeze the current selection states for grouping
      const frozenSelectionStates = new Map(pairSelectionStates)

      // Store scores and set sort mode
      set({
        pairSimilarityScores: scoresMap,
        isPairSimilaritySortLoading: false,
        lastPairSortedSelectionSignature: selectionSignature,
        pairSortedBySelectionStates: frozenSelectionStates
      })

    } catch (error) {
      console.error('[Store.sortPairsBySimilarity] ❌ Failed to calculate pair similarity sort:', error)
      set({ isPairSimilaritySortLoading: false })
    }
  },

  // ============================================================================
  // DISTRIBUTED PAIR FETCHING
  // ============================================================================

  /**
   * Fetch ALL cluster-based pairs for selected features (Simplified Flow).
   *
   * No sampling - returns ALL pairs from ALL clusters.
   * Frontend handles display sampling via random selection.
   *
   * @param featureIds - Feature IDs to cluster (from Sankey segment)
   * @param threshold - Clustering threshold (from Sankey)
   */
  fetchAllClusterPairs: async (featureIds: number[], threshold: number) => {
    if (featureIds.length === 0) {
      console.warn('[Store.fetchAllClusterPairs] No features provided')
      return
    }

    try {
      set({ isLoadingDistributedPairs: true })

      // Call simplified API - returns ALL pairs (no backend sampling)
      const response = await api.getAllClusterPairs(featureIds, threshold)

      // Store ALL pair data - frontend will sample for display
      set({
        allClusterPairs: response.pairs,              // NEW: All pair objects
        clusterGroups: response.clusters.map(c => ({  // Convert to old format for compatibility
          cluster_id: c.cluster_id,
          feature_ids: c.feature_ids
        })),
        featureToClusterMap: response.feature_to_cluster,
        totalClusters: response.total_clusters,
        isLoadingDistributedPairs: false
      })

    } catch (error) {
      console.error('[Store.fetchAllClusterPairs] ❌ Failed to fetch pairs:', error)
      set({
        allClusterPairs: null,
        clusterGroups: null,
        isLoadingDistributedPairs: false
      })
    }
  },

  /**
   * Clear cluster groups
   */
  clearDistributedPairs: () => {
    set({ clusterGroups: null })
  },

  // ============================================================================
  // SIMILARITY TAGGING ACTIONS (pair mode)
  // ============================================================================

  /**
   * Fetch similarity histogram data for pairs
   * This can be called independently without showing the popover
   *
   * @param selectedFeatureIds - Optional set of feature IDs from selected segment (e.g., from Sankey selection)
   *                            If provided, fetches ALL cluster-based pairs for these features.
   *                            If not provided, falls back to all pairs from tableData (global view).
   * @param threshold - Optional clustering threshold (0-1). If provided, uses this for hierarchical clustering.
   *                   If not provided, defaults to 0.5. Should match Sankey segment threshold.
   */
  fetchSimilarityHistogram: async (selectedFeatureIds?: Set<number>, threshold?: number) => {
    const { pairSelectionStates, pairSelectionSources, allClusterPairs, pendingBatchOperation } = get()

    try {
      // Extract selected and rejected pair items with sources
      // IMPORTANT: Only include pairs that exist in allClusterPairs to avoid using stale
      // selection data from previous sessions with different clustering thresholds
      const selectedItems: { key: string; source: 'click' | 'threshold' }[] = []
      const rejectedItems: { key: string; source: 'click' | 'threshold' }[] = []

      // Create a set of available pair keys for efficient lookup
      // Note: allClusterPairs uses snake_case from API (pair_key), not camelCase
      const availablePairKeys = allClusterPairs
        ? new Set(allClusterPairs.map((p: { pair_key: string }) => p.pair_key))
        : null

      pairSelectionStates.forEach((state: string | null, pairKey: string) => {
        // Only include pairs that exist in the current cluster pairs list
        if (availablePairKeys && !availablePairKeys.has(pairKey)) return

        // Only include user-confirmed selections (click or threshold) for SVM training
        const source = pairSelectionSources.get(pairKey)
        if (!isUserConfirmed(source)) return

        const weightedSource = source === 'click' ? 'click' : 'threshold' as const
        if (state === 'selected') selectedItems.push({ key: pairKey, source: weightedSource })
        else if (state === 'rejected') rejectedItems.push({ key: pairKey, source: weightedSource })
      })

      // SIMPLIFIED FLOW: Use feature_ids + threshold (backend generates pairs via clustering)
      if (selectedFeatureIds && selectedFeatureIds.size > 0 && threshold !== undefined) {

        // Need at least 1 selected and 1 rejected for meaningful histogram
        if (selectedItems.length === 0 || rejectedItems.length === 0) {
          console.warn('[Store.fetchSimilarityHistogram] Need at least 1 selected and 1 rejected pair')
          return null
        }

        // Call simplified API - backend generates pairs via clustering
        const histogramData = await api.getPairSimilarityScoreHistogram(
          selectedItems,
          rejectedItems,
          { featureIds: Array.from(selectedFeatureIds), threshold: threshold }  // Simplified flow
        )

        // Get current state to preserve user-adjusted thresholds
        const currentState = get().tagAutomaticState

        // Clip default thresholds to data range (preserves user-adjusted thresholds when refetching)
        const { statistics } = histogramData
        const absThreshold = Math.min(1.0, Math.abs((statistics.max || 1.0)) - 0.2, Math.abs((statistics.min || -1.0)) - 0.2)
        const defaultSelectThreshold = absThreshold
        const defaultRejectThreshold = -absThreshold

        // Preserve existing thresholds if they exist, otherwise use calculated defaults
        const selectThreshold = currentState?.selectThreshold ?? defaultSelectThreshold
        const rejectThreshold = currentState?.rejectThreshold ?? defaultRejectThreshold

        // Build current predictions from new scores
        // Use decision boundary (score >= 0) not user thresholds, to track actual SVM prediction changes
        const currentPredictions = new Map<string, 'selected' | 'rejected'>()
        Object.entries(histogramData.scores).forEach(([pairKey, score]) => {
          if (typeof score === 'number') {
            // Track based on SVM decision boundary, not user thresholds
            if (score >= 0) {
              currentPredictions.set(pairKey, 'selected')
            } else {
              currentPredictions.set(pairKey, 'rejected')
            }
          }
        })

        // Calculate flip tracking update
        const existingFlipTracking = currentState?.flipTracking
        let updatedFlipTracking: {
          flipHistory: Array<{ flipRate: number; isBatch: boolean; iteration: number; predictionCounts: Record<string, number>; flipTransitions: Record<string, number> }>
          totalIterations: number
          flippedBins: Set<number>
          previousPredictions: Map<string, 'selected' | 'rejected'>
        }

        if (existingFlipTracking && existingFlipTracking.previousPredictions.size > 0) {
          // Calculate flips compared to previous predictions
          let flips = 0
          let total = 0
          currentPredictions.forEach((curr, key) => {
            const prev = existingFlipTracking.previousPredictions.get(key)
            if (prev) {
              total++
              if (prev !== curr) flips++
            }
          })
          const flipRate = total > 0 ? flips / total : 0
          const newIteration = existingFlipTracking.totalIterations + 1

          // Count predictions by category
          const predictionCounts: Record<string, number> = { selected: 0, rejected: 0 }
          currentPredictions.forEach((prediction) => {
            predictionCounts[prediction] = (predictionCounts[prediction] || 0) + 1
          })

          // Count flip transitions (previous → current)
          const flipTransitions: Record<string, number> = {}
          currentPredictions.forEach((curr, key) => {
            const prev = existingFlipTracking.previousPredictions.get(key)
            if (prev && prev !== curr) {
              const transitionKey = `${prev}→${curr}`
              flipTransitions[transitionKey] = (flipTransitions[transitionKey] || 0) + 1
            }
          })

          // Use pendingBatchOperation flag to determine isBatch
          updatedFlipTracking = {
            flipHistory: [...existingFlipTracking.flipHistory, { flipRate, isBatch: pendingBatchOperation, iteration: newIteration, predictionCounts, flipTransitions }].slice(-FLIP_HISTORY_WINDOW_SIZE),
            totalIterations: newIteration,
            flippedBins: new Set<number>(),
            previousPredictions: currentPredictions
          }

        } else {
          // First time - initialize with iteration 0 entry (stacked bar only, no line point)
          const predictionCounts: Record<string, number> = { selected: 0, rejected: 0 }
          currentPredictions.forEach((prediction) => {
            predictionCounts[prediction] = (predictionCounts[prediction] || 0) + 1
          })
          updatedFlipTracking = {
            flipHistory: [{
              flipRate: 0,
              isBatch: false,
              iteration: 0,
              predictionCounts,
              flipTransitions: {}
            }],
            totalIterations: 0,
            flippedBins: new Set<number>(),
            previousPredictions: currentPredictions
          }
        }

        // Extract committee votes from histogram response
        let committeeVotes: Map<string, { svm_prediction: 0 | 1; rf_prediction: 0 | 1; mlp_prediction: 0 | 1 }> | null = null

        if (histogramData?.committee_votes) {
          committeeVotes = new Map(
            Object.entries(histogramData.committee_votes).map(([id, info]: [string, any]) => [
              id,
              {
                svm_prediction: info.svm_prediction,
                rf_prediction: info.rf_prediction,
                mlp_prediction: info.mlp_prediction,
              }
            ])
          )
        }

        // Always update/create tagAutomaticState with updated flip tracking
        // Clear the batch flag after processing
        if (currentState) {
          set({
            pendingBatchOperation: false,
            tagAutomaticState: {
              ...currentState,
              histogramData,
              flipTracking: updatedFlipTracking,
              committeeVotes
            }
          })
        } else {
          set({
            pendingBatchOperation: false,
            tagAutomaticState: {
              visible: false,
              minimized: false,
              mode: 'pair',
              position: { x: 0, y: 0 },
              histogramData,
              selectThreshold,
              rejectThreshold,
              tagLabel: 'Incoherent Splitting',
              isLoading: false,
              flipTracking: updatedFlipTracking,
              committeeVotes
            }
          })
        }

        return { histogramData, selectThreshold, rejectThreshold }

      } else {
        // LEGACY FALLBACK: Explicit pair keys (should not be used in simplified flow)
        console.warn('[Store.fetchSimilarityHistogram] [LEGACY FALLBACK] No feature_ids/threshold provided, cannot generate histogram')
        return null
      }

    } catch (error) {
      console.error('[Store.fetchSimilarityHistogram] ❌ Failed to fetch histogram:', error)
      return null
    }
  },

  updateSimilarityThresholds: (selectThreshold: number) => {
    const { tagAutomaticState } = get()
    if (!tagAutomaticState) return

    set({
      tagAutomaticState: {
        ...tagAutomaticState,
        selectThreshold
      }
    })
  },

  updateBothSimilarityThresholds: (selectThreshold: number, rejectThreshold: number) => {
    const { tagAutomaticState } = get()

    // If tagAutomaticState doesn't exist, create a minimal one
    if (!tagAutomaticState) {
      set({
        tagAutomaticState: {
          mode: 'pair',
          histogramData: null,
          selectThreshold,
          rejectThreshold,
          tagLabel: 'Incoherent Splitting',
          isLoading: false,
          flipTracking: null,
          committeeVotes: null
        }
      })
      return
    }

    set({
      tagAutomaticState: {
        ...tagAutomaticState,
        selectThreshold,
        rejectThreshold
      }
    })
  },

  applySimilarityTags: () => {
    const { tagAutomaticState, pairSelectionStates, pairSelectionSources } = get()

    if (!tagAutomaticState || !tagAutomaticState.histogramData) {
      console.warn('[Store.applySimilarityTags] No popover data available')
      return
    }

    const { mode, selectThreshold, rejectThreshold, histogramData } = tagAutomaticState

    // Only handle pair mode in this file
    if (mode !== 'pair') {
      console.warn('[FeatureSplitting.applySimilarityTags] Wrong mode:', mode)
      return
    }

    const scores = histogramData.scores

    // ============================================================================
    // APPLY TAGS
    // ============================================================================
    const newPairSelectionStates = new Map(pairSelectionStates)
    const newPairSelectionSources = new Map(pairSelectionSources)

    Object.entries(scores).forEach(([pairKey, score]) => {
      // Skip if already tagged
      if (pairSelectionStates.has(pairKey)) {
        return
      }

      // Apply dual threshold logic: auto-select above threshold, auto-reject below threshold
      // Note: source is 'threshold' because user clicked "Apply Tags" to confirm batch threshold-based tags
      if (typeof score === 'number') {
        if (score >= selectThreshold) {
          // Blue zone: auto-select (confirmed by user clicking Apply Tags)
          newPairSelectionStates.set(pairKey, 'selected')
          newPairSelectionSources.set(pairKey, 'threshold')
        } else if (score <= rejectThreshold) {
          // Light red zone: auto-reject (confirmed by user clicking Apply Tags)
          newPairSelectionStates.set(pairKey, 'rejected')
          newPairSelectionSources.set(pairKey, 'threshold')
        }
        // Middle zone: leave untagged
      }
    })

    // Set batch flag - histogram update will add flip history entry with isBatch: true
    set({
      pendingBatchOperation: true,
      lastClickTagAction: null,
      pairSelectionStates: newPairSelectionStates,
      pairSelectionSources: newPairSelectionSources,
      tagAutomaticState: {
        ...tagAutomaticState,
        histogramData: null  // Clear histogram to trigger refetch
      }
    })
  },

  /**
   * Clear histogram data from tagAutomaticState while preserving thresholds
   * Used when selection count drops below minimum required for histogram
   */
  clearTagAutomaticHistogram: () => {
    const { tagAutomaticState } = get()
    if (tagAutomaticState) {
      set({
        tagAutomaticState: {
          ...tagAutomaticState,
          histogramData: null
        }
      })
    }
  }
})
