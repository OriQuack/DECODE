import { create } from 'zustand'
import * as api from '../api'
import type {
  FilterOptions,
  HistogramData,
  LoadingStates,
  ErrorStates,
  ActivationExamples,
  SankeySegmentSelection,
  FlowPathData,
  SimilarityScoreHistogramResponse,
  FlipTrackingInfo,
  CommitteeVoteInfo,
  ConsensusResponse
} from '../types'
import { processFeatureGroupResponse } from '../lib/threshold-utils'
import {
  PANEL_LEFT,
  PANEL_RIGHT,
  TAG_CATEGORY_FEATURE_SPLITTING
} from '../lib/constants'
import { calculateMetricScoresOnly, type CauseMetricScores } from '../lib/cause-tagging-utils'
import { createInitialPanelState, computeCauseSignature, type PanelState } from './utils'
import { createSimplifiedSankeyActions } from './sankey-actions'
import { createCommonActions } from './common-actions'
import { createFeatureSplitActions } from './feature-split-actions'
import { createQualityActions } from './quality-actions'
import { createCauseActions } from './cause-actions'
import { createActivationActions } from './activation-actions'
import type { CommitType } from '../lib/tagging-hooks/useCommitHistory'

type PanelSide = typeof PANEL_LEFT | typeof PANEL_RIGHT

// Counts stored at commit time for hover preview
export interface CommitCounts {
  fragmented: number
  coherentSeparation: number
  unsure: number
  total: number
}

// Stage 1 commit type for revisiting state restoration
export interface Stage1FinalCommit {
  pairSelectionStates: Map<string, 'selected' | 'rejected'>
  pairSelectionSources: Map<string, 'click' | 'threshold' | 'predicted'>
  featureIds: Set<number>  // Original Stage 1 feature IDs for pair fetching
  counts?: CommitCounts    // Optional: Counts at commit time for hover preview
  workflowActiveStage?: 'bootstrap' | 'learn' | 'apply'
  // Histogram state preservation for stage revisiting
  histogramState?: {
    histogramData: SimilarityScoreHistogramResponse | null
    selectThreshold: number
    rejectThreshold: number
    flipTracking: FlipTrackingInfo | null
    committeeVotes: Map<string, CommitteeVoteInfo> | null
  }
  // Cluster pairs state for stage revisiting
  clusterPairsState?: {
    allClusterPairs: Array<{main_id: number, similar_id: number, pair_key: string, cluster_id: number}>
    clusterGroups: Array<{cluster_id: number, feature_ids: number[]}>
    clusteringThreshold: number
  }
}

// Stage 2 commit counts for hover preview
export interface QualityCommitCounts {
  wellExplained: number
  needRevision: number
  unsure: number
  total: number
}

// Stage 2 commit type for revisiting state restoration
export interface Stage2FinalCommit {
  featureSelectionStates: Map<number, 'selected' | 'rejected'>
  featureSelectionSources: Map<number, 'click' | 'threshold' | 'predicted'>
  featureIds: Set<number>  // Original Stage 2 feature IDs
  counts?: QualityCommitCounts
  workflowActiveStage?: 'bootstrap' | 'learn' | 'apply'
  // Histogram state preservation for stage revisiting
  histogramState?: {
    histogramData: SimilarityScoreHistogramResponse | null
    selectThreshold: number
    rejectThreshold: number
    flipTracking: FlipTrackingInfo | null
    committeeVotes: Map<string, CommitteeVoteInfo> | null
  }
}

// Stage 3 commit counts for hover preview
export interface CauseCommitCounts {
  noisyActivation: number
  missedNgram: number
  missedContext: number
  wellExplained: number
  unsure: number
  total: number
}

// Cause selection type
export type CauseCategory = 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'

// Stage 3 commit type for revisiting state restoration
export interface Stage3FinalCommit {
  causeSelectionStates: Map<number, CauseCategory>
  causeSelectionSources: Map<number, 'click' | 'threshold' | 'predicted'>
  featureIds: Set<number>  // Original Stage 3 feature IDs
  counts?: CauseCommitCounts
  workflowActiveStage?: 'bootstrap' | 'learn' | 'apply'
}

// Module-level consensus cache (survives store recreations, like activation cache pattern)
let consensusCache: Record<number, ConsensusResponse> | null = null
let consensusFetchPromise: Promise<Record<number, ConsensusResponse>> | null = null

interface AppState {
  // Data state - now split for left and right panels
  leftPanel: PanelState
  rightPanel: PanelState

  // Shared state
  filterOptions: FilterOptions | null
  loading: LoadingStates & { sankeyLeft?: boolean; sankeyRight?: boolean }
  errors: ErrorStates & { sankeyLeft?: string | null; sankeyRight?: string | null }

  // Feature selection state (used by QualityView)
  // Three-state system: null (empty) -> 'selected' (checkmark) -> 'rejected' (red X) -> null
  featureSelectionStates: Map<number, 'selected' | 'rejected'>
  // Track how features were selected: 'click' (direct click), 'threshold' (Apply Tags), or 'predicted' (SVM)
  featureSelectionSources: Map<number, 'click' | 'threshold' | 'predicted'>
  toggleFeatureSelection: (featureId: number) => void

  // Pair selection state (used by FeatureSplitView)
  // Three-state system: null (empty) -> 'selected' (checkmark) -> 'rejected' (red X) -> null
  // Key format: "${mainFeatureId}-${similarFeatureId}"
  pairSelectionStates: Map<string, 'selected' | 'rejected'>
  // Track how pairs were selected: 'click' (direct click), 'threshold' (Apply Tags), or 'predicted' (SVM)
  pairSelectionSources: Map<string, 'click' | 'threshold' | 'predicted'>
  togglePairSelection: (mainFeatureId: number, similarFeatureId: number) => void
  clearPairSelection: () => void
  restorePairSelectionStates: (states: Map<string, 'selected' | 'rejected'>, sources: Map<string, 'click' | 'threshold' | 'predicted'>) => void
  restoreFeatureSelectionStates: (states: Map<number, 'selected' | 'rejected'>, sources: Map<number, 'click' | 'threshold' | 'predicted'>) => void

  // Cause category selection state (used by SelectionPanel for Stage 3)
  // Three-state cycle: null -> noisy-activation -> missed-N-gram -> missed-context -> null
  causeSelectionStates: Map<number, 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'>
  // Track how features were selected: 'click' (direct click), 'threshold' (Apply Tags), or 'predicted' (SVM)
  causeSelectionSources: Map<number, 'click' | 'threshold' | 'predicted'>
  // Metric scores for each feature (for sorting/visualization)
  causeMetricScores: Map<number, CauseMetricScores>
  setCauseCategory: (featureId: number, category: 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained' | null) => void
  setCauseCategoriesBatch: (updates: Map<number, 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'>) => void
  clearCauseSelection: () => void
  // Initialize metric scores for all features entering Stage 3 (no auto-tagging)
  initializeCauseMetricScores: (featureIds: Set<number>) => void

  // Data actions
  setFilters: (filters: Partial<any>, panel?: PanelSide) => void

  // Simplified 3-stage Sankey actions (from sankey-actions-v2.ts)
  initializeSankey: (panel?: PanelSide) => Promise<void>
  buildSankeyFromFeatureIds: (featureIds: number[], panel?: PanelSide) => Promise<void>
  activateStage2: (panel?: PanelSide) => Promise<void>
  activateStage3: (panel?: PanelSide) => Promise<void>
  activateStage4: (panel?: PanelSide) => Promise<void>
  updateStageThreshold: (stageNumber: 1 | 2, newThreshold: number, panel?: PanelSide) => Promise<void>
  recomputeD3StructureV2: (panel?: PanelSide) => void

  // Data setters
  setHistogramData: (data: Record<string, HistogramData> | null, panel?: PanelSide, nodeId?: string) => void

  // UI actions
  setLoading: (key: keyof LoadingStates, value: boolean) => void
  setError: (key: keyof ErrorStates, error: string | null) => void
  clearError: (key: keyof ErrorStates) => void

  // API actions
  fetchFilterOptions: () => Promise<void>

  // Table data actions (composed from modular action files)
  fetchTableData: () => Promise<void>
  sortBySimilarity: () => Promise<void>
  sortPairsBySimilarity: (allPairKeys: string[]) => Promise<void>
  getFeatureSplittingCounts: () => { fragmented: number; coherentSeparation: number; unsure: number; total: number; fragmentedManual: number; fragmentedAuto: number; coherentSeparationManual: number; coherentSeparationAuto: number }
  getQualityCounts: () => { wellExplained: number; needRevision: number; unsure: number; total: number; wellExplainedManual: number; wellExplainedAuto: number; needRevisionManual: number; needRevisionAuto: number }
  getCauseCounts: () => { noisyActivation: number; missedNgram: number; missedContext: number; wellExplained: number; unsure: number; total: number; noisyActivationManual: number; noisyActivationAuto: number; missedNgramManual: number; missedNgramAuto: number; missedContextManual: number; missedContextAuto: number; wellExplainedManual: number; wellExplainedAuto: number }
  fetchSimilarityHistogram: (selectedFeatureIds?: Set<number>, threshold?: number) => Promise<any>

  // Similarity tagging actions (automatic tagging based on histogram)
  updateSimilarityThresholds: (selectThreshold: number) => void
  updateBothSimilarityThresholds: (selectThreshold: number, rejectThreshold: number) => void
  setTagAutomaticHistogramData: (histogramData: any, selectThreshold: number, rejectThreshold: number) => void
  clearTagAutomaticHistogram: () => void
  applySimilarityTags: () => void

  // Undo last click tag action
  lastClickTagAction: {
    stage: 'pair' | 'feature' | 'cause'
    pairKey?: string
    featureId?: number
    previousFlipTracking?: FlipTrackingInfo | null
  } | null
  setLastClickTagAction: (action: { stage: 'pair' | 'feature' | 'cause'; pairKey?: string; featureId?: number } | null) => void
  undoLastClickTag: () => void

  // Node selection actions
  toggleNodeSelection: (nodeId: string) => void
  clearNodeSelection: () => void
  selectSingleNode: (nodeId: string | null, segmentIndex?: number | null) => void
  getSelectedNodeFeatures: () => Set<number> | null

  // V2: Segment-specific selection
  selectedSegment: { nodeId: string; segmentIndex: number } | null
  selectSegment: (nodeId: string, segmentIndex: number) => void
  clearSegmentSelection: () => void

  // Sankey-to-Selection flow visualization
  selectedSankeySegment: SankeySegmentSelection | null
  sankeyToSelectionFlows: FlowPathData[] | null
  setSelectedSankeySegment: (selection: SankeySegmentSelection | null) => void

  // Table data
  tableData: any | null

  // Table scroll state (simple feature tracking for indicator positioning)
  tableScrollState: {
    scrollTop: number              // Current scroll position in pixels
    scrollHeight: number           // Total scrollable height in pixels
    clientHeight: number           // Viewport height in pixels
    visibleFeatureIds: Set<number> // Feature IDs currently visible in viewport
  } | null

  // Similarity sort state
  similarityScores: Map<number, number>
  isSimilaritySortLoading: boolean
  lastSortedSelectionSignature: string | null  // Track selection state at last sort
  sortedBySelectionStates: Map<number, 'selected' | 'rejected'> | null,  // Frozen selection states when sorted
  doneFeatureSelectionStates: Map<number, 'selected' | 'rejected'> | null

  // Pair similarity sort state (for feature split table)
  pairSimilarityScores: Map<string, number>
  isPairSimilaritySortLoading: boolean
  lastPairSortedSelectionSignature: string | null  // Track pair selection state at last sort
  pairSortedBySelectionStates: Map<string, 'selected' | 'rejected'> | null,  // Frozen pair selection states when sorted
  donePairSelectionStates: Map<string, 'selected' | 'rejected'> | null

  // Cluster-based feature pairs state (for FeatureSplitPairViewer) - SIMPLIFIED FLOW
  allClusterPairs: Array<{main_id: number, similar_id: number, pair_key: string, cluster_id: number}> | null  // ALL pair objects from clustering
  clusterGroups: Array<{cluster_id: number, feature_ids: number[]}> | null  // All clusters with their members
  featureToClusterMap: Record<number, number> | null  // Map of all feature IDs to their cluster IDs
  totalClusters: number | null  // Total number of clusters at the threshold used
  isLoadingDistributedPairs: boolean

  // Cause similarity sort state (for cause table - multi-class OvR)
  causeCategoryDecisionMargins: Map<number, Record<string, number>>  // Per-category decision scores (for RadViz positioning + batch argmax)
  causeDecisionMargins: Map<number, number>  // Pre-computed top-two gap per feature (from backend)
  causeSortCategory: string | null  // Which category to sort by ('noisy-activation', 'missed-N-gram', 'missed-context', or null for max)
  // Cause margin threshold for effective category calculation (shared across components)
  causeMarginThreshold: number
  setCauseMarginThreshold: (threshold: number) => void

  // Tag automatic state (for automatic tagging feature with threshold controls)
  tagAutomaticState: {
    mode: 'feature' | 'pair'
    histogramData: any | null  // SimilarityScoreHistogramResponse
    selectThreshold: number  // Threshold for auto-selecting (blue, right side)
    rejectThreshold: number  // Threshold for auto-rejecting (light red, left side)
    tagLabel: string  // Tag name (e.g., "well-explained", "fragmented")
    isLoading: boolean
    flipTracking: FlipTrackingInfo | null  // Decision flip rate tracking
    committeeVotes: Map<string, CommitteeVoteInfo> | null  // QBC vote info per item
  } | null

  // Active workflow stage (bootstrap/learn/apply) synced from views for SelectionPanel preview gating
  workflowActiveStage: 'bootstrap' | 'learn' | 'apply'
  setWorkflowActiveStage: (stage: 'bootstrap' | 'learn' | 'apply') => void

  // Demo mode toggle (defaults ON; when OFF: disables stage navigation + randomizes cold start)
  demoMode: boolean
  setDemoMode: (enabled: boolean) => void

  // Whether threshold handle is currently being dragged (to prevent rapid updates)
  isDraggingThreshold: boolean
  setDraggingThreshold: (isDragging: boolean) => void

  // Threshold visualization state (for showing thresholds in table)
  thresholdVisualization: {
    visible: boolean
    mode: 'feature' | 'pair' | 'cause'
    selectThreshold: number       // Blue line threshold
    rejectThreshold: number       // Red line threshold
    selectPosition: number | null  // Row index for blue line
    rejectPosition: number | null  // Row index for red line
    previewAutoSelected: Set<number | string>  // IDs that would be auto-selected (blue stripe)
    previewAutoRejected: Set<number | string>  // IDs that would be auto-rejected (red stripe)
  } | null

  // Node selection for table filtering
  tableSelectedNodeIds: string[]

  // Stage table state (decoder similarity stage table)
  activeStageNodeId: string | null
  activeStageCategory: string | null

  // Stage 1 revisiting state (for restoring state when returning from Stage 2+)
  isRevisitingStage1: boolean
  stage1FinalCommit: Stage1FinalCommit | null
  setStage1FinalCommit: (commit: Stage1FinalCommit | null) => void
  setIsRevisitingStage1: (value: boolean) => void

  // Stage 2 revisiting state (for restoring state when returning from Stage 3+)
  isRevisitingStage2: boolean
  stage2FinalCommit: Stage2FinalCommit | null
  setStage2FinalCommit: (commit: Stage2FinalCommit | null) => void
  setIsRevisitingStage2: (value: boolean) => void

  // Stage 3 revisiting state (for restoring state when returning from Stage 4+)
  isRevisitingStage3: boolean
  stage3FinalCommit: Stage3FinalCommit | null
  setStage3FinalCommit: (commit: Stage3FinalCommit | null) => void
  setIsRevisitingStage3: (value: boolean) => void
  restoreCauseSelectionStates: (states: Map<number, CauseCategory>, sources: Map<number, 'click' | 'threshold' | 'predicted'>) => void

  // ============================================================================
  // COMMIT HISTORY - Centralized for SelectionPanel display
  // ============================================================================
  // Stage 1 commit history (pair tagging)
  stage1CommitHistory: Array<{id: number; type: CommitType; counts?: CommitCounts}>
  stage1CurrentCommitIndex: number
  stage1CommitData: Map<number, {states: Map<string, 'selected' | 'rejected'>; sources: Map<string, 'click' | 'threshold' | 'predicted'>; featureIds?: Set<number>; flipTracking?: FlipTrackingInfo | null}>
  // Stage 2 commit history (feature tagging)
  stage2CommitHistory: Array<{id: number; type: CommitType; counts?: QualityCommitCounts}>
  stage2CurrentCommitIndex: number
  stage2CommitData: Map<number, {states: Map<number, 'selected' | 'rejected'>; sources: Map<number, 'click' | 'threshold' | 'predicted'>; featureIds?: Set<number>; flipTracking?: FlipTrackingInfo | null}>
  // Stage 3 commit history (cause tagging)
  stage3CommitHistory: Array<{id: number; type: CommitType; counts?: CauseCommitCounts}>
  stage3CurrentCommitIndex: number
  stage3CommitData: Map<number, {states: Map<number, CauseCategory>; sources: Map<number, 'click' | 'threshold' | 'predicted'>; featureIds?: Set<number>; flipTracking?: FlipTrackingInfo | null}>
  // Commit history actions
  addStage1Commit: (type: 'apply' | 'tagAll', counts?: CommitCounts, featureIds?: Set<number>) => void
  setStage1CommitIndex: (index: number) => void
  restoreStage1Commit: (index: number) => void
  clearStage1Commits: () => void
  addStage2Commit: (type: 'apply' | 'tagAll', counts?: QualityCommitCounts, featureIds?: Set<number>) => void
  setStage2CommitIndex: (index: number) => void
  restoreStage2Commit: (index: number) => void
  clearStage2Commits: () => void
  addStage3Commit: (type: 'apply' | 'tagAll', counts?: CauseCommitCounts, featureIds?: Set<number>) => void
  setStage3CommitIndex: (index: number) => void
  restoreStage3Commit: (index: number) => void
  clearStage3Commits: () => void

  // Cause classification state (for Stage 3 CauseView)
  fetchCauseClassification: (featureIds: number[], causeSelections: Record<number, { category: string; source: 'click' | 'threshold' }>) => Promise<void>
  causeClassificationLoading: boolean
  causeClassificationError: string | null
  causeCommitteeVotes: Map<number, { svm_category: string; rf_category: string; mlp_category: string }> | null
  causeFlipTracking: FlipTrackingInfo | null
  clearCauseFlipTracking: () => void
  // Track last cause classification signature to prevent re-training on commit restore
  causeLastClassificationSignature: string | null

  // Cached diversity/representative IDs (prevents refetch when navigating between views)
  // Stage 1: Pair diversity IDs
  stage1DiversityPairIds: Set<string>
  stage1DiversitySignature: string | null  // "featureCount:threshold" for cache invalidation
  setStage1DiversityCache: (pairIds: Set<string>, signature: string) => void
  // Stage 2: Feature diversity IDs
  stage2DiversityFeatureIds: Set<number>
  stage2DiversitySignature: string | null  // "featureCount:featureIdsHash" for cache invalidation
  setStage2DiversityCache: (featureIds: Set<number>, signature: string) => void
  // Stage 3: Feature diversity IDs
  stage3DiversityFeatureIds: Set<number>
  stage3DiversitySignature: string | null  // "featureCount:featureIdsHash" for cache invalidation
  setStage3DiversityCache: (featureIds: Set<number>, signature: string) => void

  // Stage table actions
  setActiveStageNode: (nodeId: string | null, category?: string | null) => void
  clearActiveStageNode: () => void
  activateCategoryTable: (categoryId: string) => Promise<void>
  moveToNextStep: () => void

  // activating examples cache (centralized for all components)
  activationExamples: Record<number, ActivationExamples>
  activationLoading: Set<number>
  activationLoadingState: boolean

  // activating examples actions (from activation-actions.ts)
  fetchActivationExamples: (featureIds: number[]) => Promise<void>
  fetchAllActivationsCached: () => Promise<void>
  getActivationData: (featureId: number) => ActivationExamples | undefined
  isActivationDataCached: (featureId: number) => boolean
  isActivationDataLoading: (featureId: number) => boolean
  clearActivationCache: () => void

  // Consensus data (preloaded at startup)
  consensusData: Record<number, ConsensusResponse>
  fetchAllConsensus: () => Promise<void>

  // Auto-initialization with default filters
  initializeWithDefaultFilters: () => Promise<void>
}

const initialState = {
  // Panel states
  leftPanel: createInitialPanelState(),
  rightPanel: createInitialPanelState(),

  // Shared state
  filterOptions: null,
  loading: {
    filters: false,
    histogram: false,
    sankey: false,
    sankeyLeft: false,
    sankeyRight: false,
    comparison: false,
    table: false
  },
  errors: {
    filters: null,
    histogram: null,
    sankey: null,
    sankeyLeft: null,
    sankeyRight: null,
    comparison: null,
    table: null
  },

  // Table data
  tableData: null,

  // Table scroll state
  tableScrollState: null,

  // Similarity sort state
  similarityScores: new Map<number, number>(),
  isSimilaritySortLoading: false,
  lastSortedSelectionSignature: null,
  sortedBySelectionStates: null,
  doneFeatureSelectionStates: null,

  // Batch operation flag - prevents double flip history entry on "Tag by Threshold"
  pendingBatchOperation: false,

  // Undo last click tag action
  lastClickTagAction: null,

  // Pair similarity sort state (for feature split table)
  pairSimilarityScores: new Map<string, number>(),
  isPairSimilaritySortLoading: false,
  lastPairSortedSelectionSignature: null,
  pairSortedBySelectionStates: null,
  donePairSelectionStates: null,

  // Cluster-based feature pairs state (for FeatureSplitPairViewer) - SIMPLIFIED FLOW
  allClusterPairs: null,  // ALL pair objects from clustering
  clusterGroups: null,
  featureToClusterMap: null,
  totalClusters: null,
  isLoadingDistributedPairs: false,

  // Cause similarity sort state (for cause table - multi-class OvR)
  causeCategoryDecisionMargins: new Map<number, Record<string, number>>(),
  causeDecisionMargins: new Map<number, number>(),
  causeSortCategory: null,  // Sort by max decision margin by default
  // Cause margin threshold for effective category calculation
  causeMarginThreshold: 1.0,

  // Similarity tagging popover state (for automatic tagging feature)
  tagAutomaticState: null,

  // Active workflow stage synced from views
  workflowActiveStage: 'bootstrap' as const,

  // Demo mode (defaults OFF)
  demoMode: false,

  // Whether threshold handle is currently being dragged
  isDraggingThreshold: false,

  // Threshold visualization state (for showing thresholds in table)
  thresholdVisualization: null,

  // Node selection for table filtering
  tableSelectedNodeIds: [],
  selectedSegment: null,

  // Sankey-to-Selection flow visualization state
  selectedSankeySegment: null,
  sankeyToSelectionFlows: null,

  // Stage table state
  activeStageNodeId: null,
  activeStageCategory: TAG_CATEGORY_FEATURE_SPLITTING,

  // Stage 1 revisiting state
  isRevisitingStage1: false,
  stage1FinalCommit: null,

  // Stage 2 revisiting state
  isRevisitingStage2: false,
  stage2FinalCommit: null,

  // Stage 3 revisiting state
  isRevisitingStage3: false,
  stage3FinalCommit: null,

  // Commit history state (centralized for SelectionPanel)
  stage1CommitHistory: [{id: 0, type: 'initial' as const}],
  stage1CurrentCommitIndex: 0,
  stage1CommitData: new Map(),
  stage2CommitHistory: [{id: 0, type: 'initial' as const}],
  stage2CurrentCommitIndex: 0,
  stage2CommitData: new Map(),
  stage3CommitHistory: [{id: 0, type: 'initial' as const}],
  stage3CurrentCommitIndex: 0,
  stage3CommitData: new Map(),

  // Cause classification state
  causeClassificationLoading: false,
  causeClassificationError: null,
  causeCommitteeVotes: null as Map<number, { svm_category: string; rf_category: string; mlp_category: string }> | null,

  // Stage 3 flip tracking (separate from tagAutomaticState.flipTracking)
  causeFlipTracking: null,
  causeLastClassificationSignature: null,

  // Cached diversity/representative IDs
  stage1DiversityPairIds: new Set<string>(),
  stage1DiversitySignature: null,
  stage2DiversityFeatureIds: new Set<number>(),
  stage2DiversitySignature: null,
  stage3DiversityFeatureIds: new Set<number>(),
  stage3DiversitySignature: null,

  // Feature selection state (used by QualityView)
  featureSelectionStates: new Map<number, 'selected' | 'rejected'>(),
  featureSelectionSources: new Map<number, 'click' | 'threshold' | 'predicted'>(),

  // Pair selection state (used by FeatureSplitView)
  pairSelectionStates: new Map<string, 'selected' | 'rejected'>(),
  pairSelectionSources: new Map<string, 'click' | 'threshold' | 'predicted'>(),

  // Cause category selection state (used by SelectionPanel for Stage 3)
  causeSelectionStates: new Map<number, 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'>(),
  causeSelectionSources: new Map<number, 'click' | 'threshold' | 'predicted'>(),
  causeMetricScores: new Map<number, CauseMetricScores>(),

  // activating examples cache
  activationExamples: {},
  activationLoading: new Set<number>(),
  activationLoadingState: false,

  // Consensus data (preloaded at startup)
  consensusData: {}
}

export const useStore = create<AppState>((set, get) => {
  // Create action groups
  const commonActions = createCommonActions(set, get)
  const featureSplitActions = createFeatureSplitActions(set, get)
  const qualityActions = createQualityActions(set, get)
  const causeActions = createCauseActions(set, get)

  // Create unified routing actions for similarity tagging (routes based on mode)
  const unifiedSimilarityActions = {
    applySimilarityTags: () => {
      const { tagAutomaticState } = get()
      if (!tagAutomaticState) return

      const { mode } = tagAutomaticState
      if (mode === 'feature') {
        return qualityActions.applySimilarityTags()
      } else if (mode === 'pair') {
        return featureSplitActions.applySimilarityTags()
      } else if (mode === 'cause') {
        return causeActions.applySimilarityTags()
      }
    },

    updateSimilarityThresholds: (selectThreshold: number) => {
      const { tagAutomaticState } = get()
      if (!tagAutomaticState) return

      const { mode } = tagAutomaticState
      if (mode === 'feature') {
        return qualityActions.updateSimilarityThresholds(selectThreshold)
      } else if (mode === 'pair') {
        return featureSplitActions.updateSimilarityThresholds(selectThreshold)
      } else if (mode === 'cause') {
        return causeActions.updateSimilarityThresholds(selectThreshold)
      }
    },

    updateBothSimilarityThresholds: (selectThreshold: number, rejectThreshold: number) => {
      const { tagAutomaticState } = get()

      // If no state exists yet, default to pair mode (Feature Split)
      if (!tagAutomaticState) {
        return featureSplitActions.updateBothSimilarityThresholds(selectThreshold, rejectThreshold)
      }

      const { mode } = tagAutomaticState
      if (mode === 'feature') {
        return qualityActions.updateBothSimilarityThresholds(selectThreshold, rejectThreshold)
      } else if (mode === 'pair') {
        return featureSplitActions.updateBothSimilarityThresholds(selectThreshold, rejectThreshold)
      } else if (mode === 'cause') {
        return causeActions.updateBothSimilarityThresholds(selectThreshold, rejectThreshold)
      }
    },

  }

  return {
  ...initialState,

  // Compose Sankey actions
  ...createSimplifiedSankeyActions(set, get),

  // Compose common actions (shared by all stages)
  ...commonActions,

  // Compose Feature Split actions (Stage 1 - Pairs)
  getFeatureSplittingCounts: featureSplitActions.getFeatureSplittingCounts,
  sortPairsBySimilarity: featureSplitActions.sortPairsBySimilarity,
  fetchAllClusterPairs: featureSplitActions.fetchAllClusterPairs,
  clearDistributedPairs: featureSplitActions.clearDistributedPairs,
  fetchSimilarityHistogram: featureSplitActions.fetchSimilarityHistogram,
  clearTagAutomaticHistogram: featureSplitActions.clearTagAutomaticHistogram,

  // Compose Quality actions (Stage 2 - Features)
  sortBySimilarity: qualityActions.sortBySimilarity,
  getQualityCounts: qualityActions.getQualityCounts,
  setTagAutomaticHistogramData: qualityActions.setTagAutomaticHistogramData,

  // Compose Cause actions (Stage 3 - Multi-class)
  getCauseCounts: causeActions.getCauseCounts,
  fetchCauseClassification: causeActions.fetchCauseClassification,
  clearCauseFlipTracking: causeActions.clearCauseFlipTracking,

  // Unified similarity tagging actions (route based on mode)
  ...unifiedSimilarityActions,

  // Compose activation actions
  ...createActivationActions(set, get),

  // Consensus data (preloaded at startup)
  fetchAllConsensus: async () => {
    // Module-level cache check
    if (consensusCache && Object.keys(consensusCache).length > 0) {
      set({ consensusData: consensusCache })
      return
    }

    // Deduplicate concurrent fetches
    if (consensusFetchPromise) {
      const data = await consensusFetchPromise
      set({ consensusData: data })
      return
    }

    consensusFetchPromise = api.getAllConsensus()

    try {
      const data = await consensusFetchPromise
      consensusCache = data
      set({ consensusData: data })
    } catch (error) {
      console.error('[Store.fetchAllConsensus] Failed:', error)
      throw error
    } finally {
      consensusFetchPromise = null
    }
  },

  // Threshold drag state action
  setWorkflowActiveStage: (stage: 'bootstrap' | 'learn' | 'apply') => set({ workflowActiveStage: stage }),
  setDemoMode: (enabled: boolean) => set({ demoMode: enabled }),
  setDraggingThreshold: (isDragging: boolean) => set({ isDraggingThreshold: isDragging }),

  // Cause margin threshold action
  setCauseMarginThreshold: (threshold: number) => set({ causeMarginThreshold: threshold }),

  // Diversity cache actions
  setStage1DiversityCache: (pairIds: Set<string>, signature: string) => {
    set({ stage1DiversityPairIds: pairIds, stage1DiversitySignature: signature })
  },
  setStage2DiversityCache: (featureIds: Set<number>, signature: string) => {
    set({ stage2DiversityFeatureIds: featureIds, stage2DiversitySignature: signature })
  },
  setStage3DiversityCache: (featureIds: Set<number>, signature: string) => {
    set({ stage3DiversityFeatureIds: featureIds, stage3DiversitySignature: signature })
  },

  // Stage 1 revisiting state actions
  setStage1FinalCommit: (commit: Stage1FinalCommit | null) => {
    set({ stage1FinalCommit: commit })
  },

  setIsRevisitingStage1: (value: boolean) => {
    set({ isRevisitingStage1: value })
  },

  // Stage 2 revisiting state actions
  setStage2FinalCommit: (commit: Stage2FinalCommit | null) => {
    set({ stage2FinalCommit: commit })
  },

  setIsRevisitingStage2: (value: boolean) => {
    set({ isRevisitingStage2: value })
  },

  // Stage 3 revisiting state actions
  setStage3FinalCommit: (commit: Stage3FinalCommit | null) => {
    set({ stage3FinalCommit: commit })
  },

  setIsRevisitingStage3: (value: boolean) => {
    set({ isRevisitingStage3: value })
  },

  restoreCauseSelectionStates: (states: Map<number, CauseCategory>, sources: Map<number, 'click' | 'threshold' | 'predicted'>) => {
    // Compute signature matching CauseRadViz's manualTagsSignature format
    const signature = computeCauseSignature(states as Map<number, string>, sources as Map<number, string>)

    set({
      causeSelectionStates: new Map(states),
      causeSelectionSources: new Map(sources),
      causeLastClassificationSignature: signature,
      lastClickTagAction: null
    })
  },

  // ============================================================================
  // COMMIT HISTORY ACTIONS
  // ============================================================================

  // Stage 1 commit actions
  addStage1Commit: (type: 'apply' | 'tagAll', counts?: CommitCounts, featureIds?: Set<number>) => {
    const state = get()
    const newId = state.stage1CommitHistory.length
    const newCommit = { id: newId, type, counts }
    const commitData = {
      states: new Map(state.pairSelectionStates),
      sources: new Map(state.pairSelectionSources),
      featureIds: featureIds ? new Set(featureIds) : undefined
    }

    const newHistory = [...state.stage1CommitHistory, newCommit]
    const newData = new Map(state.stage1CommitData)
    newData.set(newId, commitData)

    set({
      stage1CommitHistory: newHistory.length > 10 ? [newHistory[0], ...newHistory.slice(-9)] : newHistory,
      stage1CurrentCommitIndex: Math.min(state.stage1CurrentCommitIndex + 1, 9),
      stage1CommitData: newData
    })
  },

  setStage1CommitIndex: (index: number) => {
    set({ stage1CurrentCommitIndex: index })
  },

  restoreStage1Commit: (index: number) => {
    const state = get()
    if (index < 0 || index >= state.stage1CommitHistory.length) return

    const commitData = state.stage1CommitData.get(index)
    if (commitData) {
      set({
        pairSelectionStates: new Map(commitData.states),
        pairSelectionSources: new Map(commitData.sources),
        stage1CurrentCommitIndex: index
      })
    } else if (index === 0) {
      // Initial commit - clear state
      set({
        pairSelectionStates: new Map(),
        pairSelectionSources: new Map(),
        stage1CurrentCommitIndex: 0
      })
    }
  },

  clearStage1Commits: () => {
    set({
      stage1CommitHistory: [{id: 0, type: 'initial' as const}],
      stage1CurrentCommitIndex: 0,
      stage1CommitData: new Map()
    })
  },

  // Stage 2 commit actions
  addStage2Commit: (type: 'apply' | 'tagAll', counts?: QualityCommitCounts, featureIds?: Set<number>) => {
    const state = get()
    const newId = state.stage2CommitHistory.length
    const newCommit = { id: newId, type, counts }
    const commitData = {
      states: new Map(state.featureSelectionStates),
      sources: new Map(state.featureSelectionSources),
      featureIds: featureIds ? new Set(featureIds) : undefined
    }

    const newHistory = [...state.stage2CommitHistory, newCommit]
    const newData = new Map(state.stage2CommitData)
    newData.set(newId, commitData)

    set({
      stage2CommitHistory: newHistory.length > 10 ? [newHistory[0], ...newHistory.slice(-9)] : newHistory,
      stage2CurrentCommitIndex: Math.min(state.stage2CurrentCommitIndex + 1, 9),
      stage2CommitData: newData
    })
  },

  setStage2CommitIndex: (index: number) => {
    set({ stage2CurrentCommitIndex: index })
  },

  restoreStage2Commit: (index: number) => {
    const state = get()
    if (index < 0 || index >= state.stage2CommitHistory.length) return

    const commitData = state.stage2CommitData.get(index)
    if (commitData) {
      set({
        featureSelectionStates: new Map(commitData.states),
        featureSelectionSources: new Map(commitData.sources),
        stage2CurrentCommitIndex: index
      })
    } else if (index === 0) {
      set({
        featureSelectionStates: new Map(),
        featureSelectionSources: new Map(),
        stage2CurrentCommitIndex: 0
      })
    }
  },

  clearStage2Commits: () => {
    set({
      stage2CommitHistory: [{id: 0, type: 'initial' as const}],
      stage2CurrentCommitIndex: 0,
      stage2CommitData: new Map()
    })
  },

  // Stage 3 commit actions
  addStage3Commit: (type: 'apply' | 'tagAll', counts?: CauseCommitCounts, featureIds?: Set<number>) => {
    const state = get()
    const newId = state.stage3CommitHistory.length
    const newCommit = { id: newId, type, counts }
    const commitData = {
      states: new Map(state.causeSelectionStates),
      sources: new Map(state.causeSelectionSources),
      featureIds: featureIds ? new Set(featureIds) : undefined
    }

    const newHistory = [...state.stage3CommitHistory, newCommit]
    const newData = new Map(state.stage3CommitData)
    newData.set(newId, commitData)

    set({
      stage3CommitHistory: newHistory.length > 10 ? [newHistory[0], ...newHistory.slice(-9)] : newHistory,
      stage3CurrentCommitIndex: Math.min(state.stage3CurrentCommitIndex + 1, 9),
      stage3CommitData: newData
    })
  },

  setStage3CommitIndex: (index: number) => {
    set({ stage3CurrentCommitIndex: index })
  },

  restoreStage3Commit: (index: number) => {
    const state = get()
    if (index < 0 || index >= state.stage3CommitHistory.length) return

    const commitData = state.stage3CommitData.get(index)
    if (commitData) {
      const signature = computeCauseSignature(
        commitData.states as Map<number, string>,
        commitData.sources as Map<number, string>
      )
      set({
        causeSelectionStates: new Map(commitData.states),
        causeSelectionSources: new Map(commitData.sources),
        stage3CurrentCommitIndex: index,
        causeLastClassificationSignature: signature
      })
    } else if (index === 0) {
      set({
        causeSelectionStates: new Map(),
        causeSelectionSources: new Map(),
        stage3CurrentCommitIndex: 0,
        causeLastClassificationSignature: ''
      })
    }
  },

  clearStage3Commits: () => {
    set({
      stage3CommitHistory: [{id: 0, type: 'initial' as const}],
      stage3CurrentCommitIndex: 0,
      stage3CommitData: new Map()
    })
  },

  // Feature selection actions (used by TablePanel checkboxes)
  // Three-state toggle: null -> 'selected' -> 'rejected' -> null
  toggleFeatureSelection: (featureId: number) => {
    set((state) => {
      const newStates = new Map(state.featureSelectionStates)
      const newSources = new Map(state.featureSelectionSources)
      const currentState = newStates.get(featureId)

      if (currentState === undefined) {
        // null -> selected
        newStates.set(featureId, 'selected')
        newSources.set(featureId, 'click')
      } else if (currentState === 'selected') {
        // selected -> rejected
        newStates.set(featureId, 'rejected')
        newSources.set(featureId, 'click')
      } else {
        // rejected -> null (remove from map)
        newStates.delete(featureId)
        newSources.delete(featureId)
      }

      // Clear last sorted selection signature when selection changes
      // This re-enables the sort button
      return {
        featureSelectionStates: newStates,
        featureSelectionSources: newSources,
        lastSortedSelectionSignature: null,
        doneFeatureSelectionStates: null
      }
    })
  },

  // Pair selection actions (used by FeatureSplitView)
  // Three-state toggle: null -> 'selected' -> 'rejected' -> null
  togglePairSelection: (mainFeatureId: number, similarFeatureId: number) => {
    set((state) => {
      // IMPORTANT: Use canonical key format (smaller ID first) to match API and row keys
      const pairKey = mainFeatureId < similarFeatureId
        ? `${mainFeatureId}-${similarFeatureId}`
        : `${similarFeatureId}-${mainFeatureId}`
      const newStates = new Map(state.pairSelectionStates)
      const newSources = new Map(state.pairSelectionSources)
      const currentState = newStates.get(pairKey)

      if (currentState === undefined) {
        // null -> selected
        newStates.set(pairKey, 'selected')
        newSources.set(pairKey, 'click')
      } else if (currentState === 'selected') {
        // selected -> rejected
        newStates.set(pairKey, 'rejected')
        newSources.set(pairKey, 'click')
      } else {
        // rejected -> null (remove from map)
        newStates.delete(pairKey)
        newSources.delete(pairKey)
      }

      return {
        pairSelectionStates: newStates,
        pairSelectionSources: newSources,
        donePairSelectionStates: null
      }
    })
  },

  clearPairSelection: () => {
    set({
      pairSelectionStates: new Map<string, 'selected' | 'rejected'>(),
      pairSelectionSources: new Map<string, 'click' | 'threshold' | 'predicted'>(),
      featureSelectionStates: new Map<number, 'selected' | 'rejected'>()
    })
  },

  // Undo last click tag action (snapshots flip tracking for rollback on undo)
  setLastClickTagAction: (action) => {
    if (action) {
      const state = get()
      const previousFlipTracking = action.stage === 'cause'
        ? state.causeFlipTracking
        : state.tagAutomaticState?.flipTracking ?? null
      set({ lastClickTagAction: { ...action, previousFlipTracking } })
    } else {
      set({ lastClickTagAction: null })
    }
  },

  undoLastClickTag: () => {
    const state = get()
    const { lastClickTagAction } = state
    if (!lastClickTagAction) return

    const { stage, pairKey, featureId } = lastClickTagAction

    if (stage === 'pair' && pairKey) {
      const newStates = new Map(state.pairSelectionStates)
      const newSources = new Map(state.pairSelectionSources)
      newStates.delete(pairKey)
      newSources.delete(pairKey)

      // Compute post-undo signature to prevent SVM re-triggering
      const selectedKeys: string[] = []
      const rejectedKeys: string[] = []
      newStates.forEach((s, pk) => {
        const source = newSources.get(pk)
        if (source === 'click' || source === 'threshold') {
          if (s === 'selected') selectedKeys.push(pk)
          else if (s === 'rejected') rejectedKeys.push(pk)
        }
      })
      const signature = `selected:${selectedKeys.sort().join(',')}|rejected:${rejectedKeys.sort().join(',')}`

      set({
        pairSelectionStates: newStates,
        pairSelectionSources: newSources,
        lastClickTagAction: null,
        donePairSelectionStates: null,
        lastPairSortedSelectionSignature: signature,
        tagAutomaticState: state.tagAutomaticState ? {
          ...state.tagAutomaticState,
          flipTracking: lastClickTagAction.previousFlipTracking ?? null
        } : null
      })
    } else if (stage === 'feature' && featureId != null) {
      const newStates = new Map(state.featureSelectionStates)
      const newSources = new Map(state.featureSelectionSources)
      newStates.delete(featureId)
      newSources.delete(featureId)

      // Compute post-undo signature to prevent SVM re-triggering
      const selectedIds: number[] = []
      const rejectedIds: number[] = []
      newStates.forEach((s, fId) => {
        const source = newSources.get(fId)
        if (source === 'click' || source === 'threshold') {
          if (s === 'selected') selectedIds.push(fId)
          else if (s === 'rejected') rejectedIds.push(fId)
        }
      })
      const signature = `selected:${selectedIds.sort((a, b) => a - b).join(',')}|rejected:${rejectedIds.sort((a, b) => a - b).join(',')}`

      set({
        featureSelectionStates: newStates,
        featureSelectionSources: newSources,
        lastClickTagAction: null,
        doneFeatureSelectionStates: null,
        lastSortedSelectionSignature: signature,
        tagAutomaticState: state.tagAutomaticState ? {
          ...state.tagAutomaticState,
          flipTracking: lastClickTagAction.previousFlipTracking ?? null
        } : null
      })
    } else if (stage === 'cause' && featureId != null) {
      const newStates = new Map(state.causeSelectionStates)
      const newSources = new Map(state.causeSelectionSources)
      newStates.delete(featureId)
      newSources.delete(featureId)

      // Compute post-undo signature matching CauseRadViz's manualTagsSignature format
      const causeSignature = computeCauseSignature(
        newStates as Map<number, string>,
        newSources as Map<number, string>
      )

      set({
        causeSelectionStates: newStates,
        causeSelectionSources: newSources,
        lastClickTagAction: null,
        causeLastClassificationSignature: causeSignature,
        causeFlipTracking: lastClickTagAction.previousFlipTracking ?? null
      })
    }
  },

  restorePairSelectionStates: (states: Map<string, 'selected' | 'rejected'>, sources: Map<string, 'click' | 'threshold' | 'predicted'>) => {
    // Compute signature from restored states to prevent SVM re-training
    const selectedKeys: string[] = []
    const rejectedKeys: string[] = []
    states.forEach((state, pairKey) => {
      const source = sources.get(pairKey)
      if (source === 'click' || source === 'threshold') {
        if (state === 'selected') selectedKeys.push(pairKey)
        else if (state === 'rejected') rejectedKeys.push(pairKey)
      }
    })
    const signature = `selected:${selectedKeys.sort().join(',')}|rejected:${rejectedKeys.sort().join(',')}`

    set({
      pairSelectionStates: new Map(states),
      pairSelectionSources: new Map(sources),
      donePairSelectionStates: null,
      lastPairSortedSelectionSignature: signature,
      lastClickTagAction: null
    })
  },

  restoreFeatureSelectionStates: (states: Map<number, 'selected' | 'rejected'>, sources: Map<number, 'click' | 'threshold' | 'predicted'>) => {
    // Compute signature from restored states to prevent SVM re-training
    const selectedIds: number[] = []
    const rejectedIds: number[] = []
    states.forEach((state, featureId) => {
      const source = sources.get(featureId)
      if (source === 'click' || source === 'threshold') {
        if (state === 'selected') selectedIds.push(featureId)
        else if (state === 'rejected') rejectedIds.push(featureId)
      }
    })
    const signature = `selected:${selectedIds.sort((a, b) => a - b).join(',')}|rejected:${rejectedIds.sort((a, b) => a - b).join(',')}`

    set({
      featureSelectionStates: new Map(states),
      featureSelectionSources: new Map(sources),
      doneFeatureSelectionStates: null,
      lastSortedSelectionSignature: signature,
      lastClickTagAction: null
    })
  },

  // Cause category selection actions (used by SelectionPanel for Stage 3)
  clearCauseSelection: () => {
    set({
      causeSelectionStates: new Map<number, 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'>(),
      causeSelectionSources: new Map<number, 'click' | 'threshold' | 'predicted'>(),
      causeMetricScores: new Map<number, CauseMetricScores>()
    })
  },

  initializeCauseMetricScores: (featureIds: Set<number>) => {
    const state = get()
    const { tableData } = state

    // Calculate metric scores only (no tag assignment - features start as unsure)
    // Note: intra_feature_sim is now read directly from FeatureTableRow (backend-computed)
    const causeScores = calculateMetricScoresOnly(featureIds, tableData)

    // Clear existing selections and set only the scores
    set({
      causeSelectionStates: new Map(),  // Start with no tags (all unsure)
      causeSelectionSources: new Map(),
      causeMetricScores: causeScores
    })

  },

  setCauseCategory: (featureId: number, category: 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained' | null) => {
    set((state) => {
      const newStates = new Map(state.causeSelectionStates)
      const newSources = new Map(state.causeSelectionSources)

      if (category === null) {
        // Clear the selection
        newStates.delete(featureId)
        newSources.delete(featureId)
      } else {
        // Set the specific category
        newStates.set(featureId, category)
        newSources.set(featureId, 'click')
      }

      return {
        causeSelectionStates: newStates,
        causeSelectionSources: newSources
      }
    })
  },

  setCauseCategoriesBatch: (updates: Map<number, 'noisy-activation' | 'missed-N-gram' | 'missed-context' | 'well-explained'>) => {
    set((state) => {
      const newStates = new Map(state.causeSelectionStates)
      const newSources = new Map(state.causeSelectionSources)

      updates.forEach((category, featureId) => {
        newStates.set(featureId, category)
        newSources.set(featureId, 'threshold')
      })

      return {
        causeSelectionStates: newStates,
        causeSelectionSources: newSources,
        lastClickTagAction: null
      }
    })
  },

  // Data actions
  setFilters: (newFilters, panel = PANEL_LEFT) => {
    set((state) => ({
      [panel === PANEL_LEFT ? 'leftPanel' : 'rightPanel']: {
        ...state[panel === PANEL_LEFT ? 'leftPanel' : 'rightPanel'],
        filters: { ...state[panel === PANEL_LEFT ? 'leftPanel' : 'rightPanel'].filters, ...newFilters },
        histogramData: null
      }
    }))
  },

  setHistogramData: (data, panel = PANEL_LEFT, nodeId?: string) => {
    const panelKey = panel === PANEL_LEFT ? 'leftPanel' : 'rightPanel'
    set((state) => ({
      [panelKey]: {
        ...state[panelKey],
        // Merge new histogram data with existing data instead of replacing
        histogramData: data ? {
          ...state[panelKey].histogramData,
          // Transform data keys to include nodeId if provided
          ...Object.fromEntries(
            Object.entries(data).map(([metric, histData]) => {
              // Create composite key: "metric:nodeId" or just "metric" if no nodeId
              const key = nodeId ? `${metric}:${nodeId}` : metric
              return [key, histData]
            })
          )
        } : null
      }
    }))
  },

  // UI actions
  setLoading: (key, value) => {
    set((state) => ({
      loading: {
        ...state.loading,
        [key]: value
      }
    }))
  },

  setError: (key, error) => {
    set((state) => ({
      errors: {
        ...state.errors,
        [key]: error
      }
    }))
  },

  clearError: (key) => {
    set((state) => ({
      errors: {
        ...state.errors,
        [key]: null
      }
    }))
  },

  // API actions
  fetchFilterOptions: async () => {
    const state = get()
    state.setLoading('filters', true)
    state.clearError('filters')

    try {
      const filterOptions = await api.getFilterOptions()
      set(() => ({ filterOptions }))
      state.setLoading('filters', false)
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to fetch filter options'
      state.setError('filters', errorMessage)
      state.setLoading('filters', false)
    }
  },

  // Auto-initialization with default filters
  initializeWithDefaultFilters: async () => {
    const state = get()
    const { filterOptions } = state

    if (!filterOptions) {
      console.warn('Cannot initialize default filters: filterOptions not loaded')
      return
    }

    // Get LLM Explainers and Scorers
    const llmExplainers = filterOptions.llm_explainer || []
    const llmScorers = filterOptions.llm_scorer || []

    if (llmExplainers.length === 0) {
      console.warn('Cannot initialize default filters: no LLM Explainers available')
      return
    }

    // Set filters: Left panel gets ALL LLM explainers, right panel stays empty
    set((state) => ({
      leftPanel: {
        ...state.leftPanel,
        filters: {
          sae_id: [],
          explanation_method: [],
          llm_explainer: llmExplainers,  // Select ALL LLM Explainers
          llm_scorer: llmScorers  // Select ALL LLM Scorers
        }
      },
      rightPanel: {
        ...state.rightPanel,
        filters: {
          sae_id: [],
          explanation_method: [],
          llm_explainer: [],  // No explainer selected in right panel
          llm_scorer: llmScorers  // Select ALL LLM Scorers
        }
      }
    }))

    // OPTIMIZATION: Full parallel initialization with shared feature IDs
    // Step 1: Fetch all feature IDs first (single API call)
    const filters = {
      sae_id: [],
      explanation_method: [],
      llm_explainer: llmExplainers,
      llm_scorer: llmScorers
    }

    const rootResponse = await api.getFeatureGroups({
      filters,
      metric: 'root',
      thresholds: []
    })
    const groups = processFeatureGroupResponse(rootResponse)
    if (groups.length === 0) {
      console.error('No features returned from API')
      return
    }
    const allFeatureIds = Array.from(groups[0].featureIds)

    // Step 2: Run ALL data loading in parallel (using shared feature IDs)
    await Promise.all([
      get().fetchTableData(),
      get().buildSankeyFromFeatureIds(allFeatureIds, PANEL_LEFT),
      get().fetchAllActivationsCached(),  // Optimized: single request with msgpack+gzip
      get().fetchAllConsensus()           // Preload all consensus data
    ])

    // Activate Feature Splitting view by default
    await get().activateCategoryTable(TAG_CATEGORY_FEATURE_SPLITTING)
  }
}})

// Export for backward compatibility
export const useVisualizationStore = useStore
export const useAppStore = useStore

export default useStore
