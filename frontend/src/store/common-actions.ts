import * as api from '../api'
import type { SankeySegmentSelection } from '../types'
import {
  PANEL_LEFT
} from '../lib/constants'
import {
  TAG_CATEGORIES,
  TAG_CATEGORY_FEATURE_SPLITTING,
  TAG_CATEGORY_QUALITY,
  TAG_CATEGORY_CAUSE
} from '../lib/constants'

// ============================================================================
// MODULE-LEVEL CACHE
// ============================================================================

/**
 * Module-level cache for table data.
 *
 * This cache persists outside the React/Zustand lifecycle, surviving:
 * - React StrictMode double-renders
 * - Zustand store recreations
 * - Component remounts
 *
 * Only cleared on actual page reload or explicit clearTableDataCache() call.
 * This is critical because table data never changes during a session.
 */
let tableDataCache: any | null = null
let tableDataFetchInProgress = false

// ============================================================================
// COMMON ACTIONS (shared by all stages)
// ============================================================================

/**
 * Factory function to create common actions for the store
 */
export const createCommonActions = (set: any, get: any) => ({
  /**
   * Toggle node selection for table filtering
   */
  toggleNodeSelection: (nodeId: string) => {
    const state = get()
    const { tableSelectedNodeIds } = state

    const isSelected = tableSelectedNodeIds.includes(nodeId)

    if (isSelected) {
      // Deselect node
      set({
        tableSelectedNodeIds: tableSelectedNodeIds.filter((id: string) => id !== nodeId)
      })
    } else {
      // Select node
      set({
        tableSelectedNodeIds: [...tableSelectedNodeIds, nodeId]
      })
    }

    // No need to re-fetch - TablePanel will filter existing data via useMemo
    // based on tableSelectedNodeIds state change
  },

  /**
   * Clear all node selections
   */
  clearNodeSelection: () => {
    set({ tableSelectedNodeIds: [] })

    // No need to re-fetch - TablePanel will show all features automatically
  },

  /**
   * Select a single node (replaces previous selection with new one)
   * Part of new single-select behavior where only one node can be selected at a time
   */
  selectSingleNode: (nodeId: string | null, segmentIndex?: number | null) => {
    if (nodeId === null) {
      // Deselect: clear selection
      set({
        tableSelectedNodeIds: [],
        selectedSegment: null,
        // Also clear flow visualization
        selectedSankeySegment: null,
        sankeyToSelectionFlows: null
      })
    } else {
      // Select: replace array with single node
      set({ tableSelectedNodeIds: [nodeId] })

      // V2: If segment index provided, also set selectedSegment and flow visualization
      if (segmentIndex !== undefined && segmentIndex !== null) {
        set({
          selectedSegment: { nodeId, segmentIndex },
          // Also set flow visualization
          selectedSankeySegment: { nodeId, segmentIndex, panel: 'left' },
          sankeyToSelectionFlows: null
        })
      } else {
        set({
          selectedSegment: null,
          // Clear flow visualization when no segment
          selectedSankeySegment: null,
          sankeyToSelectionFlows: null
        })
      }
    }

    // No need to re-fetch - TablePanel will filter based on new selection
  },

  // V2: Segment-specific selection actions
  selectSegment: (nodeId: string, segmentIndex: number) => {
    set({
      selectedSegment: { nodeId, segmentIndex },
      tableSelectedNodeIds: [nodeId],
      // Also set flow visualization for auto-selected segments
      selectedSankeySegment: { nodeId, segmentIndex, panel: 'left' },
      sankeyToSelectionFlows: null
    })
  },

  clearSegmentSelection: () => {
    set({
      selectedSegment: null,
      tableSelectedNodeIds: [],
      // Also clear flow visualization
      selectedSankeySegment: null,
      sankeyToSelectionFlows: null
    })
  },

  // Sankey-to-Selection flow visualization actions
  setSelectedSankeySegment: (selection: SankeySegmentSelection | null) => {
    set({
      selectedSankeySegment: selection,
      sankeyToSelectionFlows: null  // Clear flows, will be recalculated by overlay component
    })
  },

  /**
   * Get feature IDs from all selected nodes
   */
  getSelectedNodeFeatures: () => {
    const state = get()
    const { tableSelectedNodeIds, leftPanel, selectedSegment,
            isRevisitingStage1, stage1FinalCommit,
            isRevisitingStage2, stage2FinalCommit,
            isRevisitingStage3, stage3FinalCommit } = state

    // When revisiting stages, use stored feature IDs
    if (isRevisitingStage1 && stage1FinalCommit?.featureIds) {
      return stage1FinalCommit.featureIds
    }
    if (isRevisitingStage2 && stage2FinalCommit?.featureIds) {
      return stage2FinalCommit.featureIds
    }
    if (isRevisitingStage3 && stage3FinalCommit?.featureIds) {
      return stage3FinalCommit.featureIds
    }

    if (tableSelectedNodeIds.length === 0) {
      return null // No selection - show all features
    }

    // V2: If a specific segment is selected, return only that segment's features
    if (selectedSegment && leftPanel.sankeyStructure) {
      const segmentNode = leftPanel.sankeyStructure.nodes.find((n: any) => n.id === selectedSegment.nodeId)

      if (segmentNode && segmentNode.type === 'segment' && segmentNode.segments) {
        // Special case for Stage 3: Return ALL features from need_revision node
        // The cause category segments in stage3_segment are for visualization only.
        // CauseView should always work with all features flowing into Stage 3.
        if (selectedSegment.nodeId === 'stage3_segment') {
          const needRevisionNode = leftPanel.sankeyStructure.nodes.find((n: any) => n.id === 'need_revision')
          if (needRevisionNode && needRevisionNode.featureIds) {
            return needRevisionNode.featureIds
          }
        }

        const segment = segmentNode.segments[selectedSegment.segmentIndex]
        if (segment) {
          return segment.featureIds
        }
      }

      // Fallback: non-segment nodes (e.g., 'root') have featureIds directly
      if (segmentNode && segmentNode.featureIds) {
        return segmentNode.featureIds
      }
    }

    // No matching node found in v2 structure
    console.warn('[Store.getSelectedNodeFeatures] No features found for selection:', tableSelectedNodeIds)
    return new Set<number>()
  },

  /**
   * Fetch table data with module-level caching.
   *
   * Uses a module-level cache to persist data across React StrictMode
   * double-renders and Zustand store recreations.
   */
  fetchTableData: async () => {
    // Check module-level cache first (survives store recreation)
    if (tableDataCache !== null) {
      set((state: any) => ({
        tableData: tableDataCache,
        loading: { ...state.loading, table: false }
      }))
      return
    }

    // Check module-level loading flag (prevents race condition across store recreations)
    if (tableDataFetchInProgress) {
      return
    }

    const state = get()
    const { leftPanel, rightPanel, loading } = state

    // Check store-level cache (fallback)
    if (state.tableData) {
      // Also update module-level cache for future store recreations
      tableDataCache = state.tableData
      return
    }

    // 🚫 DEDUPLICATION: Skip if already loading to prevent redundant API calls
    if (loading.table) {
      return
    }

    // Collect all selected LLM explainers from both panels
    const explainers = new Set<string>()
    if (leftPanel.filters.llm_explainer) {
      leftPanel.filters.llm_explainer.forEach((e: string) => explainers.add(e))
    }
    if (rightPanel.filters.llm_explainer) {
      rightPanel.filters.llm_explainer.forEach((e: string) => explainers.add(e))
    }

    // Collect all selected LLM scorers from both panels
    const scorers = new Set<string>()
    if (leftPanel.filters.llm_scorer) {
      leftPanel.filters.llm_scorer.forEach((s: string) => scorers.add(s))
    }
    if (rightPanel.filters.llm_scorer) {
      rightPanel.filters.llm_scorer.forEach((s: string) => scorers.add(s))
    }

    // If no explainers selected, don't fetch
    if (explainers.size === 0) {
      set({ tableData: null })
      return
    }

    // Set both module-level and store-level loading flags
    tableDataFetchInProgress = true
    set((state: any) => ({
      loading: { ...state.loading, table: true },
      errors: { ...state.errors, table: null }
    }))

    try {
      // Create filter with all selected explainers and scorers
      const filters = {
        sae_id: [],
        explanation_method: [],
        llm_explainer: Array.from(explainers),
        llm_scorer: Array.from(scorers)
      }

      const tableData = await api.getTableData({ filters })

      // Store in both module-level and store-level cache
      tableDataCache = tableData
      tableDataFetchInProgress = false

      set((state: any) => ({
        tableData,
        loading: { ...state.loading, table: false }
      }))
    } catch (error) {
      console.error('[Store.fetchTableData] Failed:', error)
      tableDataFetchInProgress = false
      set((state: any) => ({
        tableData: null,
        loading: { ...state.loading, table: false },
        errors: { ...state.errors, table: error instanceof Error ? error.message : 'Failed to fetch table data' }
      }))
    }
  },

  /**
   * Clear table data cache (for memory management or testing).
   * Clears both module-level and store-level caches.
   */
  clearTableDataCache: () => {
    // Clear module-level cache
    tableDataCache = null
    tableDataFetchInProgress = false
    // Clear store-level cache
    set({ tableData: null })
  },

  // ============================================================================
  // STAGE TABLE ACTIONS (Dedicated stage-specific table views)
  // ============================================================================

  /**
   * Set active stage node for dedicated stage table view
   */
  setActiveStageNode: (nodeId: string | null, category?: string | null) => {

    set({
      activeStageNodeId: nodeId,
      activeStageCategory: category || null
    })

    // Trigger Sankey recompute to update visible stages
    get().recomputeD3StructureV2('left')
  },

  /**
   * Clear active stage node and return to normal table view
   */
  clearActiveStageNode: () => {
    set({
      activeStageNodeId: null,
      activeStageCategory: null
    })

    // Trigger Sankey recompute to show all stages
    get().recomputeD3StructureV2('left')
  },

  /**
   * Activate table view for a specific tag category
   * Maps category ID to the appropriate node and sets active stage state
   * Builds the stage on-demand if it doesn't exist yet
   * Selects the LEAF NODE for table filtering (not the parent node!)
   * (bidirectional linking)
   */
  activateCategoryTable: async (categoryId: string) => {
    const category = TAG_CATEGORIES[categoryId]

    if (!category) {
      console.error('[Store.activateCategoryTable] ❌ Invalid category:', categoryId)
      return
    }

    // Save/restore tagAutomaticState when switching stages
    // Each stage has its own histogram/flipTracking state that persists for revisiting
    const currentState = get()
    const prevCategory = currentState.activeStageCategory

    // Save tagAutomaticState to the stage we're leaving
    // Skip save when prevCategory === categoryId (we're re-activating the same stage, not leaving it)
    if (prevCategory && prevCategory !== categoryId) {
      if (prevCategory === TAG_CATEGORY_FEATURE_SPLITTING) {
        const currentFinalCommit = currentState.stage1FinalCommit || {} as any
        // Build histogramState from tagAutomaticState if available, else preserve existing
        const histogramState = currentState.tagAutomaticState
          ? {
              histogramData: currentState.tagAutomaticState.histogramData,
              selectThreshold: currentState.tagAutomaticState.selectThreshold,
              rejectThreshold: currentState.tagAutomaticState.rejectThreshold,
              flipTracking: currentState.tagAutomaticState.flipTracking,
              committeeVotes: currentState.tagAutomaticState.committeeVotes
            }
          : currentFinalCommit.histogramState
        // Build clusterPairsState from store if available, else preserve existing
        const clusterPairsState = (currentState.allClusterPairs && currentState.clusterGroups)
          ? {
              allClusterPairs: currentState.allClusterPairs,
              clusterGroups: currentState.clusterGroups,
              clusteringThreshold: currentFinalCommit.clusterPairsState?.clusteringThreshold ?? 0.5
            }
          : currentFinalCommit.clusterPairsState
        set({
          stage1FinalCommit: {
            ...currentFinalCommit,
            workflowActiveStage: currentState.workflowActiveStage,
            histogramState,
            clusterPairsState
          }
        })
      } else if (prevCategory === TAG_CATEGORY_QUALITY) {
        const currentFinalCommit = currentState.stage2FinalCommit || {} as any
        // Build histogramState from tagAutomaticState if available, else preserve existing
        const histogramState = currentState.tagAutomaticState
          ? {
              histogramData: currentState.tagAutomaticState.histogramData,
              selectThreshold: currentState.tagAutomaticState.selectThreshold,
              rejectThreshold: currentState.tagAutomaticState.rejectThreshold,
              flipTracking: currentState.tagAutomaticState.flipTracking,
              committeeVotes: currentState.tagAutomaticState.committeeVotes
            }
          : currentFinalCommit.histogramState
        set({
          stage2FinalCommit: {
            ...currentFinalCommit,
            workflowActiveStage: currentState.workflowActiveStage,
            histogramState
          }
        })
      } else if (prevCategory === TAG_CATEGORY_CAUSE && currentState.stage3FinalCommit) {
        set({
          stage3FinalCommit: {
            ...currentState.stage3FinalCommit,
            workflowActiveStage: currentState.workflowActiveStage
          }
        })
      }
    }

    // Re-read state after save to get updated final commits
    const updatedState = get()
    // Restore tagAutomaticState if revisiting a stage that has saved state
    let restoredTagAutomaticState = null
    if (categoryId === TAG_CATEGORY_FEATURE_SPLITTING && updatedState.stage1FinalCommit?.histogramState) {
      const hs = updatedState.stage1FinalCommit.histogramState
      restoredTagAutomaticState = {
        mode: 'pair' as const,
        histogramData: hs.histogramData,
        selectThreshold: hs.selectThreshold,
        rejectThreshold: hs.rejectThreshold,
        tagLabel: 'Incoherent Splitting',
        isLoading: false,
        flipTracking: hs.flipTracking,
        committeeVotes: hs.committeeVotes
      }
    } else if (categoryId === TAG_CATEGORY_QUALITY && updatedState.stage2FinalCommit?.histogramState) {
      const hs = updatedState.stage2FinalCommit.histogramState
      restoredTagAutomaticState = {
        mode: 'feature' as const,
        histogramData: hs.histogramData,
        selectThreshold: hs.selectThreshold,
        rejectThreshold: hs.rejectThreshold,
        tagLabel: 'Well-Explained',
        isLoading: false,
        flipTracking: hs.flipTracking,
        committeeVotes: hs.committeeVotes
      }
    }

    // Set activeStageCategory and restore/clear tagAutomaticState
    set({ activeStageCategory: categoryId, tagAutomaticState: restoredTagAutomaticState })

    // V2: Check if stage is already active in v2 system, activate if needed
    const sankeyStructure = get().leftPanel.sankeyStructure
    const currentStage = sankeyStructure?.currentStage || 1

    // Map category to stage number
    const stageNumber = category.stageOrder  // 1, 2, or 3

    // Check if we need to activate this stage
    if (stageNumber > currentStage) {

      // Clear stale selection before tree rebuild to prevent
      // "No features found for selection" warnings during re-renders
      get().selectSingleNode(null)

      // Activate stages sequentially up to the target
      if (stageNumber === 2 && currentStage === 1) {
        await get().activateStage2(PANEL_LEFT)
      } else if (stageNumber === 3) {
        // Need to activate Stage 2 first if not already active
        if (currentStage === 1) {
          await get().activateStage2(PANEL_LEFT)
        }
        // Then activate Stage 3
        await get().activateStage3(PANEL_LEFT)
      }

    }

    // V2: Find the segment node and specific segment index for this stage
    let selectedNodeId: string | null
    let segmentIndex: number

    // Select terminal segments: Fragmented (Stage 1), Well-Explained (Stage 2)
    if (stageNumber === 1) {
      // Check if we're in a later stage (stage1_segment no longer exists)
      if (currentStage >= 2) {
        // Stage 1 segment was replaced - select root to show all features
        selectedNodeId = 'root'
        segmentIndex = 0  // No segment selection needed
        // Set flag to indicate we're revisiting Stage 1
        set({ isRevisitingStage1: true })
      } else {
        selectedNodeId = 'stage1_segment'
        segmentIndex = 1  // Incoherent Splitting (second segment, >= 0.4)
        // Clear flag when in normal Stage 1
        set({ isRevisitingStage1: false })
      }
    } else if (stageNumber === 2) {
      // Check if we're in a later stage (stage2_segment no longer exists)
      if (currentStage >= 3) {
        // Stage 2 segment was replaced - select root to show all features
        selectedNodeId = 'root'
        segmentIndex = 0  // No segment selection needed
        // Set flag to indicate we're revisiting Stage 2
        set({ isRevisitingStage1: false, isRevisitingStage2: true })
      } else {
        selectedNodeId = 'stage2_segment'
        segmentIndex = 1  // Well-Explained (second segment, >= 0.7)
        // Clear Stage 1 revisiting flag when moving to Stage 2
        set({ isRevisitingStage1: false, isRevisitingStage2: false })
      }
    } else if (stageNumber === 3) {
      // Check if we've already been to Stage 3 (returning from any stage >= 3)
      if (currentStage >= 3) {
        selectedNodeId = 'root'
        segmentIndex = 0
        set({ isRevisitingStage1: false, isRevisitingStage2: false, isRevisitingStage3: true })
      } else {
        selectedNodeId = 'stage3_segment'
        segmentIndex = 0  // Use segment 0 for flow overlay; selection border handled specially for stage3_segment
        // First time entering Stage 3
        set({ isRevisitingStage1: false, isRevisitingStage2: false, isRevisitingStage3: false })
      }
    } else {
      selectedNodeId = 'root'  // Fallback
      segmentIndex = 0
    }

    // Stage 4: No node selection, just clear any existing selection
    if (selectedNodeId === null) {
      get().selectSingleNode(null)
      get().setActiveStageNode(null, categoryId)
      return
    }

    // BIDIRECTIONAL LINKING: 1. Select the specific segment for table filtering
    get().selectSingleNode(selectedNodeId, segmentIndex)

    // BIDIRECTIONAL LINKING: 2. Set active stage node with the category ID
    get().setActiveStageNode(selectedNodeId, categoryId)

  },

  /**
   * Move to the next stage in the workflow (e.g., from Feature Splitting to Quality)
   */
  moveToNextStep: () => {
    const state = get()
    const { activeStageCategory } = state

    if (activeStageCategory === TAG_CATEGORY_FEATURE_SPLITTING) {
      // This is the feature split table (pair selection)
      // Next step is Quality
      state.activateCategoryTable(TAG_CATEGORY_QUALITY)
    } else if (activeStageCategory === TAG_CATEGORY_QUALITY) {
      // This is the quality table (feature selection)
      // Next step is Cause
      state.activateCategoryTable(TAG_CATEGORY_CAUSE)
    }
  },
})
