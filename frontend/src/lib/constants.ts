// ============================================================================
// CATEGORY TYPES - Must match backend data_constants.py
// Used across: types.ts, utils.ts, threshold-utils.ts, d3-sankey-utils.ts, split-rule-builders.ts (5+ files)
// ============================================================================
export const CATEGORY_ROOT = "root"
export const CATEGORY_DECODER_SIMILARITY = "decoder_similarity"
export const CATEGORY_SEMANTIC_SIMILARITY = "semantic_similarity"

// ============================================================================
// METRIC TYPES - Must match backend data_constants.py
// Used across: types.ts, utils.ts, threshold-utils.ts, store.ts (5+ files)
// ============================================================================
export const METRIC_DECODER_SIMILARITY = "decoder_similarity"
export const METRIC_SEMANTIC_SIMILARITY = "semantic_similarity"
export const METRIC_SCORE_FUZZ = "score_fuzz"
export const METRIC_SCORE_DETECTION = "score_detection"
export const METRIC_SCORE_EMBEDDING = "score_embedding"

// Computed metric
export const METRIC_QUALITY_SCORE = "quality_score"

// ============================================================================
// PANEL CONFIGURATION
// Used across: types.ts, SankeyDiagram.tsx, store.ts (3+ files)
// ============================================================================
export const PANEL_LEFT = "left"
export const PANEL_RIGHT = "right"

// ============================================================================
// TAG CATEGORY SYSTEM - Fixed 4-stage Sankey structure
// Configuration for tag-based feature categorization
// ============================================================================

/** Color assignment mode for tag categories */
export type TagColorMode = 'hierarchical' | 'constant' | 'treecolors'

// Tag Category IDs
export const TAG_CATEGORY_FEATURE_SPLITTING = "feature_splitting" as const
export const TAG_CATEGORY_QUALITY = "quality" as const
export const TAG_CATEGORY_CAUSE = "cause" as const
export const TAG_CATEGORY_SUMMARY = "summary" as const

// Tag Category Configuration Interface
export interface TagCategoryConfig {
  /** Unique identifier for this category */
  id: string
  /** Display name shown in UI */
  label: string
  /** Stage order in the fixed Sankey structure (1-3) */
  stageOrder: number
  /** Primary metric used for grouping features (null for pre-defined groups) */
  metric: string | null
  /** Default thresholds for metric-based splitting */
  defaultThresholds: number[]
  /** Whether to show histogram visualization on Sankey nodes */
  showHistogram: boolean
  /** Tag values for this category */
  tags: string[]
  /** Related metrics for reference and future analysis */
  relatedMetrics: string[]
  /** Description of what this category represents */
  description: string
  /** Which tag from this category is parent of all next stage tags (null if none) */
  parentTagForNextStage: string | null
  /** User-facing instruction text displayed in the UI */
  instruction: string
  /** Pre-computed colors for each tag (tag name → hex color) */
  tagColors: Record<string, string>
  /** Parent tag from previous stage (null for stage 1) */
  parentTag: string | null
}

/**
 * TAG CATEGORIES - Complete configuration for the 4-stage Sankey structure
 * Colors are populated at runtime by tag-system.ts
 */
export const TAG_CATEGORIES: Record<string, TagCategoryConfig> = {
  [TAG_CATEGORY_FEATURE_SPLITTING]: {
    id: TAG_CATEGORY_FEATURE_SPLITTING,
    label: "Structural Soundness",
    stageOrder: 1,
    metric: METRIC_DECODER_SIMILARITY,
    defaultThresholds: [0.4],
    showHistogram: true,
    tags: [
      "Coherent Separation",       // Group 0 (< 0.4, LOW decoder similarity)
      "Incoherent Splitting"    // Group 1 (≥ 0.4, HIGH decoder similarity)
    ],
    relatedMetrics: [
      METRIC_DECODER_SIMILARITY,
      "inter_feature_similarity"
    ],
    description: "Identifies whether a feature represents a single semantic concept or multiple overlapping concepts",
    parentTagForNextStage: "Coherent Separation",
    instruction: "Q: Is there any activating example from one feature that is indistinguishable from the concept of the other feature?",
    tagColors: {},  // Populated by tag-system.ts
    parentTag: null  // Stage 1 has no parent
  },

  [TAG_CATEGORY_QUALITY]: {
    id: TAG_CATEGORY_QUALITY,
    label: "Explanation Adequacy",
    stageOrder: 2,
    metric: METRIC_QUALITY_SCORE,
    defaultThresholds: [0.35],
    showHistogram: true,
    tags: [
      "Need Revision",       // Group 0 (< threshold, LOW quality score)
      "Well-Explained"       // Group 1 (≥ threshold, HIGH quality score)
    ],
    relatedMetrics: [
      METRIC_SCORE_EMBEDDING,
      METRIC_SCORE_FUZZ,
      METRIC_SCORE_DETECTION,
      METRIC_QUALITY_SCORE,
      METRIC_SEMANTIC_SIMILARITY,
    ],
    description: "Assesses the overall quality of the feature explanation based on multiple scoring metrics",
    parentTagForNextStage: "Need Revision",
    instruction: "Q: Do the explanations account for every\nactivating example?",
    tagColors: {},  // Populated by tag-system.ts
    parentTag: "Coherent Separation"  // Children of Coherent Separation from stage 1
  },

  [TAG_CATEGORY_CAUSE]: {
    id: TAG_CATEGORY_CAUSE,
    label: "Failure Attribution",
    stageOrder: 3,
    metric: 'decision_margin',  // Uses Stage 2 SVM decision margin for threshold-based splitting
    defaultThresholds: [],
    showHistogram: true,
    tags: [
      "Well-Explained",
      "Missed Syntax",
      "Missed Context",
      "Noisy Activation"
    ],
    relatedMetrics: [
      // Noisy Activation indicators
      "intra_feature_similarity",
      METRIC_SEMANTIC_SIMILARITY,
      // Missed Context indicators
      METRIC_SCORE_DETECTION,
      METRIC_SCORE_EMBEDDING,
      // Missed N-gram indicators
      METRIC_SCORE_FUZZ
    ],
    description: "Diagnose the root cause of misinterpretation for features that need revision",
    parentTagForNextStage: null,
    instruction: "Q: Why do the explanations fail to account for some or all activating examples?",
    tagColors: {},  // Populated by tag-system.ts
    parentTag: "Need Revision"  // Children of Need Revision from stage 2
  },

  [TAG_CATEGORY_SUMMARY]: {
    id: TAG_CATEGORY_SUMMARY,
    label: "Summary",
    stageOrder: 4,
    metric: null,
    defaultThresholds: [],
    showHistogram: false,
    tags: [],
    relatedMetrics: [],
    description: "Summary of labeling results across all stages",
    parentTagForNextStage: null,
    instruction: "Review labeling results and statistics",
    tagColors: {},
    parentTag: null
  }
} as const

// ============================================================================
// STAGE CONFIGURATION - Fixed 3-Stage Sankey structure
// Derived from TAG_CATEGORIES above for the fixed stage progression
// ============================================================================

export interface StageConfig {
  stageNumber: 1 | 2 | 3 | 4
  categoryId: string
  label: string
  metric: string | null
  defaultThreshold: number | null
  tags: string[]
  parentTag: string | null  // Which tag from previous stage continues
  terminalTags: string[]     // Which tags terminate (don't continue to next stage)
}

// Helper to get default threshold from TAG_CATEGORIES
const getDefaultThreshold = (categoryId: string): number | null => {
  const category = TAG_CATEGORIES[categoryId]
  if (!category || !category.defaultThresholds || category.defaultThresholds.length === 0) {
    return null
  }
  return category.defaultThresholds[0]
}

/**
 * Fixed stage configurations for the 3-stage Sankey progression
 * Values derived from TAG_CATEGORIES above
 */
export const STAGE_CONFIGS: StageConfig[] = [
  {
    stageNumber: 1,
    categoryId: TAG_CATEGORY_FEATURE_SPLITTING,
    label: TAG_CATEGORIES[TAG_CATEGORY_FEATURE_SPLITTING].label,
    metric: TAG_CATEGORIES[TAG_CATEGORY_FEATURE_SPLITTING].metric,
    defaultThreshold: getDefaultThreshold(TAG_CATEGORY_FEATURE_SPLITTING),
    tags: TAG_CATEGORIES[TAG_CATEGORY_FEATURE_SPLITTING].tags as unknown as string[],
    parentTag: TAG_CATEGORIES[TAG_CATEGORY_FEATURE_SPLITTING].parentTag,
    terminalTags: ['Incoherent Splitting']  // Incoherent Splitting doesn't continue
  },
  {
    stageNumber: 2,
    categoryId: TAG_CATEGORY_QUALITY,
    label: TAG_CATEGORIES[TAG_CATEGORY_QUALITY].label,
    metric: TAG_CATEGORIES[TAG_CATEGORY_QUALITY].metric,
    defaultThreshold: getDefaultThreshold(TAG_CATEGORY_QUALITY),
    tags: TAG_CATEGORIES[TAG_CATEGORY_QUALITY].tags as unknown as string[],
    parentTag: TAG_CATEGORIES[TAG_CATEGORY_QUALITY].parentTag,
    terminalTags: ['Well-Explained']  // Well-Explained doesn't continue
  },
  {
    stageNumber: 3,
    categoryId: TAG_CATEGORY_CAUSE,
    label: TAG_CATEGORIES[TAG_CATEGORY_CAUSE].label,
    metric: TAG_CATEGORIES[TAG_CATEGORY_CAUSE].metric,
    defaultThreshold: getDefaultThreshold(TAG_CATEGORY_CAUSE),
    tags: TAG_CATEGORIES[TAG_CATEGORY_CAUSE].tags as unknown as string[],
    parentTag: TAG_CATEGORIES[TAG_CATEGORY_CAUSE].parentTag,
    terminalTags: []  // Cause tags continue to Stage 4
  },
  {
    stageNumber: 4,
    categoryId: TAG_CATEGORY_SUMMARY,
    label: TAG_CATEGORIES[TAG_CATEGORY_SUMMARY].label,
    metric: null,
    defaultThreshold: null,
    tags: [],
    parentTag: 'Need Revision',  // Continues from need_revision node
    terminalTags: []  // All cause category nodes are terminal in Stage 4
  }
]

/**
 * Get configuration for a specific stage
 */
export function getStageConfig(stageNumber: 1 | 2 | 3 | 4): StageConfig {
  return STAGE_CONFIGS[stageNumber - 1]
}

// ============================================================================
// CAUSE TAG METRICS - Configuration for auto-tagging in Stage 3
// Maps each cause category to its metrics, thresholds, and aggregation rules
// ============================================================================

export interface CauseTagMetricConfig {
  /** Metric field names used for this cause category */
  metrics: string[]
  /** How to aggregate multiple metrics: 'average', 'max', or 'single' */
  aggregation: 'average' | 'max' | 'single'
  /** Threshold value for assignment (only for threshold-based tags) */
  threshold?: number
  /** If true, tag is assigned when score < threshold (lower is worse) */
  belowThreshold?: boolean
  /** If true, this is the default/fallback category */
  isDefault?: boolean
}

export const CAUSE_TAG_METRICS: Record<string, CauseTagMetricConfig> = {
  'noisy-activation': {
    // Noisy Activation: High intra-feature similarity + high explanation semantic similarity
    // intra_feature_sim = max(intra_ngram_jaccard, intra_semantic_sim) from backend
    // explanation_semantic_sim = Avg(pairwise semantic_similarity) from ExplainerScoreData
    // Final score = average of the two components
    metrics: ['intra_feature_similarity', 'explanation_semantic_similarity'],
    aggregation: 'average',
    isDefault: true  // Fallback category when others don't match
  },
  'missed-context': {
    // Missed Context: Low embedding and detection scores
    // Score = Avg(embedding, detection) from ExplainerScoreData
    metrics: [METRIC_SCORE_EMBEDDING, METRIC_SCORE_DETECTION],
    aggregation: 'average',
    threshold: 0.5,
    belowThreshold: true  // Tag assigned when score < 0.5
  },
  'missed-N-gram': {
    // Missed N-gram: Low fuzz score
    // Score = fuzz from ExplainerScoreData
    metrics: [METRIC_SCORE_FUZZ],
    aggregation: 'single',
    threshold: 0.5,
    belowThreshold: true  // Tag assigned when score < 0.5
  }
} as const

// ============================================================================
// DISPLAY NAMES - Centralized UI string mappings
// Used across: utils.ts, HistogramPopover.tsx, and other UI components (3+ files)
// ============================================================================
export const METRIC_DISPLAY_NAMES: Record<string, string> = {
  [METRIC_DECODER_SIMILARITY]: "Decoder Similarity",
  [METRIC_SEMANTIC_SIMILARITY]: "Semantic Similarity",
  [METRIC_SCORE_FUZZ]: "Fuzz Score",
  [METRIC_SCORE_DETECTION]: "Detection Score",
  [METRIC_SCORE_EMBEDDING]: "Embedding Score",
  [METRIC_QUALITY_SCORE]: "Avg. Metric Score",
  'decision_margin': "Decision Margin"
}

// ============================================================================
// D3 COLOR SCHEMES
// Standard D3.js categorical color schemes for data visualization
// ============================================================================

/**
 * D3 Tableau10 color scheme - 10 categorical colors
 * Matches d3.schemeTableau10 from d3-scale-chromatic
 */
export const D3_SCHEME_TABLEAU10 = {
  BLUE: '#4e79a7',
  ORANGE: '#f28e2c',
  RED: '#e15759',
  TEAL: '#76b7b2',
  GREEN: '#59a14f',
  YELLOW: '#edc949',
  PURPLE: '#af7aa1',
  PINK: '#ff9da7',
  BROWN: '#9c755f',
  GRAY: '#bab0ab'
} as const

// ============================================================================
// ACADEMIC VISUALIZATION COLOR SCHEMES (EuroVIS/IEEE VIS Standards)
// Colorblind-friendly palettes for research papers and conference demonstrations
// ============================================================================
export const OKABE_ITO_PALETTE = {
  BLACK: '#000000',
  ORANGE: '#E69F00',
  SKY_BLUE: '#56B4E9',
  BLUISH_GREEN: '#009E73',
  YELLOW: '#F0E442',
  BLUE: '#0072B2',
  VERMILLION: '#D55E00',
  REDDISH_PURPLE: '#CC79A7',
  GRAY: '#999999'
} as const

export const PAUL_TOL_BRIGHT = {
  BLUE: '#4477AA',
  CYAN: '#66CCEE',
  GREEN: '#228833',
  YELLOW: '#CCBB44',
  RED: '#EE6677',
  PURPLE: '#AA3377',
  GRAY: '#BBBBBB'
} as const

/**
 * EuroVIS Research Palette (Custom for this project)
 * Based on colorblind-friendly principles using Okabe-Ito and Paul Tol colors
 */
export const EUROVIS_PALETTE = {
  // Primary colors from Okabe-Ito
  PRIMARY_BLUE: OKABE_ITO_PALETTE.BLUE,           // #0072B2
  PRIMARY_ORANGE: OKABE_ITO_PALETTE.ORANGE,       // #E69F00
  PRIMARY_GREEN: OKABE_ITO_PALETTE.BLUISH_GREEN,  // #009E73
  PRIMARY_PURPLE: OKABE_ITO_PALETTE.REDDISH_PURPLE, // #CC79A7

  // Secondary colors from Paul Tol
  SECONDARY_CYAN: PAUL_TOL_BRIGHT.CYAN,           // #66CCEE
  SECONDARY_YELLOW: PAUL_TOL_BRIGHT.YELLOW,       // #CCBB44
  SECONDARY_RED: PAUL_TOL_BRIGHT.RED,             // #EE6677

  // Neutral colors
  NEUTRAL_GRAY: OKABE_ITO_PALETTE.GRAY,           // #999999
  NEUTRAL_BLACK: OKABE_ITO_PALETTE.BLACK          // #000000
} as const

export const NEUTRAL_ICON_COLORS = {
  // Icon fills and strokes
  ICON_FILL: '#6b7280',        // Medium gray - main icon color
  ICON_STROKE: '#475569',      // Dark gray - icon outlines
  ICON_LIGHT: '#94a3b8',       // Light gray - secondary elements

  // Backgrounds
  BACKGROUND_LIGHT: '#f8fafc', // Very light gray - icon backgrounds
  BACKGROUND_MEDIUM: '#f1f5f9', // Light gray - card backgrounds

  // Borders
  BORDER_LIGHT: '#e2e8f0',     // Light gray - subtle borders
  BORDER_MEDIUM: '#cbd5e1',    // Medium gray - default borders

  // Badges and labels
  BADGE_BACKGROUND: '#475569', // Dark gray - badge backgrounds
  BADGE_TEXT: '#ffffff',       // White - badge text

  // Text
  TEXT_PRIMARY: '#1f2937',     // Near black - primary text
  TEXT_SECONDARY: '#64748b'    // Medium gray - secondary text
} as const

/**
 * Centralized unsure/untagged color used across all components
 * Used for: badges, buttons, bars, tags, table states
 */
export const UNSURE_GRAY = '#e0e0e0'

/**
 * Selection Blue - Primary interactive color palette
 * Matches CSS custom properties in base.css :root
 * Used for: stage symbols, selection indicators, active tabs, buttons, highlights
 */
export const SELECTION_BLUE = {
  DEFAULT: '#3b82f6',
  HOVER: '#2563eb',
  ACTIVE: '#1d4ed8',
  LIGHT: '#bfdbfe',
  LIGHTER: '#dbeafe',
  TEXT: '#1e40af',
  HIGHLIGHT: 'rgba(59, 130, 246, 0.12)',
  HIGHLIGHT_STROKE: 'rgba(59, 130, 246, 0.65)',
} as const

// ============================================================================
// SANKEY DIAGRAM COLORS - Centralized color definitions for Sankey visualization
// Easy to modify in one place for consistent styling across the diagram
// ============================================================================
export const SANKEY_COLORS = {
  // Background
  BACKGROUND: '#ffffff',              // White background

  // Node colors
  NODE_BORDER: '#d1d5db',             // Gray border for nodes (--border-thick)
  NODE_BORDER_SELECTED: SELECTION_BLUE.HOVER,    // Blue border for selected nodes
  ROOT_FILL: '#e0e0e0',               // Root node fill (same as UNSURE_GRAY without alpha)
  NODE_OPACITY: 1,                 // Slightly transparent for softer appearance

  // Link colors (used for Sankey links and flow overlays)
  // Light gray for links - solid color with opacity 1.0 for clean rendering
  LINK_COLOR: '#eff1f2ff',              // Very light gray for all sankey links

  // Segment colors
  SEGMENT_STROKE: '#ffffff',          // White stroke between segments

  // Selection indicator
  SELECTION_BORDER: SELECTION_BLUE.HOVER,        // Blue selection highlight

  // Scroll indicator
  SCROLL_INDICATOR_FILL: 'rgba(30, 41, 59, 0.25)',
  SCROLL_INDICATOR_STROKE: '#4b5563',

  // Labels
  LABEL_TEXT: '#000000',              // Black text for labels
  LABEL_OUTLINE: '#ffffff',           // White outline for label readability

  // Y-axis (histogram) - adaptive colors based on node background
  AXIS_COLOR_DARK: '#4b5563',         // Dark gray for light backgrounds (e.g., root)
  AXIS_COLOR_LIGHT: '#f3f4f6',        // Light gray for dark backgrounds (e.g., coherent separation)

  // Random baseline (quality score stage)
  RANDOM_BASELINE: '#B22222',         // Firebrick red for random baseline

  // Fallback colors
  FALLBACK_BAR: '#94a3b8',            // Fallback histogram bar color
  FALLBACK_TAG_STAGE1: '#56B4E9',     // Fallback for stage 1 tag (sky blue)
  FALLBACK_TAG_STAGE2: '#009E73',     // Fallback for stage 2 tag (green)

  // Header icon
  THRESHOLD_ICON_FILL: '#0072B2',     // Blue for threshold drag icon
  THRESHOLD_ICON_STROKE: '#ffffff',   // White stroke for icon
} as const

// ============================================================================
// METRIC-SPECIFIC COLORS - Opacity-based gradients for score metrics
// Based on Okabe-Ito colorblind-safe palette
// Uses same opacity pattern as consistency colors: white (low) → color (high)
//
// NOTE: With hierarchical color system, these are now primarily used as fallback colors.
// Sankey nodes and histogram segments use colors from HierarchicalColorAssigner.
// Still used for: threshold lines, node borders, and when hierarchical colors unavailable.
// ============================================================================
export const METRIC_COLORS = {
  DECODER_SIMILARITY: PAUL_TOL_BRIGHT.BLUE,

  SEMANTIC_SIMILARITY: PAUL_TOL_BRIGHT.GREEN,

  // Embedding Score: Blue gradient (Okabe-Ito Blue)
  SCORE_EMBEDDING: {
    LOW: PAUL_TOL_BRIGHT.PURPLE + '00',    // 0% opacity (transparent/white)
    MEDIUM: PAUL_TOL_BRIGHT.PURPLE + '80', // 50% opacity (light blue)
    HIGH: PAUL_TOL_BRIGHT.PURPLE + 'FF'    // 100% opacity (full blue #0072B2)
  },

  // Fuzz Score: Orange-Red gradient (Okabe-Ito Vermillion)
  SCORE_FUZZ: {
    LOW: PAUL_TOL_BRIGHT.YELLOW + '00',    // 0% opacity (transparent/white)
    MEDIUM: PAUL_TOL_BRIGHT.YELLOW + '80', // 50% opacity (light orange-red)
    HIGH: PAUL_TOL_BRIGHT.YELLOW + 'FF'    // 100% opacity (full vermillion #D55E00)
  },

  // Detection Score: Green gradient (Paul Tol Green)
  SCORE_DETECTION: {
    LOW: PAUL_TOL_BRIGHT.CYAN + '00',    // 0% opacity (transparent/white)
    MEDIUM: PAUL_TOL_BRIGHT.CYAN + '80', // 50% opacity (light green)
    HIGH: PAUL_TOL_BRIGHT.CYAN + 'FF'    // 100% opacity (full green #228833)
  },

  QUALITY_SCORE_COLORS: {
    LOW: PAUL_TOL_BRIGHT.GRAY + '00',    // 0% opacity (transparent/white) - 0.0 score
    MEDIUM: PAUL_TOL_BRIGHT.GRAY + '80', // 50% opacity (medium gray) - 0.5 score
    HIGH: PAUL_TOL_BRIGHT.GRAY + 'FF'   // 100% opacity (dark gray) - 1.0 score
  }
} as const

// ============================================================================
// COMPONENT TYPE COLORS - Centralized color mapping for SAE components
// Updated to use neutral grayscale for UI elements (Explainer, Scorer)
// Vibrant colors reserved for data encoding only
// ============================================================================
export const COMPONENT_COLORS = {
  // Metric-specific colors (full opacity)
  DECODER_SIMILARITY: METRIC_COLORS.DECODER_SIMILARITY,
  SEMANTIC_SIMILARITY: METRIC_COLORS.SEMANTIC_SIMILARITY,
  SCORE_EMBEDDING: METRIC_COLORS.SCORE_EMBEDDING.HIGH,     // Full blue
  SCORE_FUZZ: METRIC_COLORS.SCORE_FUZZ.HIGH,               // Full orange-red
  SCORE_DETECTION: METRIC_COLORS.SCORE_DETECTION.HIGH,     // Full green
  QUALITY_SCORE: METRIC_COLORS.QUALITY_SCORE_COLORS.HIGH,  // Full dark gray
} as const

/**
 * Selection category type definition
 * - confirmed: manually selected
 * - autoSelected: auto-selected via threshold (preview only, becomes manual after Apply)
 * - rejected: manually rejected
 * - autoRejected: auto-rejected via threshold (preview only, becomes manual after Apply)
 * - unsure: not tagged
 */
export type SelectionCategory = 'confirmed' | 'autoSelected' | 'rejected' | 'autoRejected' | 'unsure'

// ============================================================================
// TAG TOOLTIPS - Structured hover descriptions for tag buttons
// Keyed by "categoryId:tagName" to disambiguate tags reused across stages
// ============================================================================
export interface TagTooltipInfo {
  verdict: 'positive' | 'negative' | 'neutral'
  flow?: string        // e.g. "Continues to Stage 2" or "Terminal" (omit for Stage 3 / Unsure)
  description: string  // what the tag means
  example?: string     // e.g. "morphological patterns, positional patterns, part-of-speech"
}

export const TAG_TOOLTIPS: Record<string, TagTooltipInfo> = {
  // Stage 1: Structural Soundness
  [`${TAG_CATEGORY_FEATURE_SPLITTING}:Coherent Separation`]: {
    verdict: 'neutral', flow: 'Further inspected in Stage 2', description: 'Concepts between the two features are clearly separable, or at least one feature lacks a distinctive concept that encompasses all its activating examples',
    example: 'If neither feature is Noisy, shuffled activating examples can be separated into the original features they belong to'
  },
  [`${TAG_CATEGORY_FEATURE_SPLITTING}:Incoherent Splitting`]: {
    verdict: 'negative', flow: 'Finalized at Stage 1', description: 'Both features possess distinctive concepts that encompass their activating examples, but the boundary between them is ambiguous',
    example: 'You cannot separate shuffled activating examples into original features they belong to'
  },

  // Stage 2: Explanation Adequacy
  [`${TAG_CATEGORY_QUALITY}:Well-Explained`]: {
    verdict: 'positive', flow: 'Finalized at Stage 2', description: 'Explanations successfully capture all the activating examples'
  },
  [`${TAG_CATEGORY_QUALITY}:Need Revision`]: {
    verdict: 'negative', flow: 'Further inspected in Stage 3', description: 'Explanations fail to capture all the activating examples'
  },

  // Stage 3: Failure Attribution
  [`${TAG_CATEGORY_CAUSE}:Well-Explained`]: {
    verdict: 'positive', description: 'Explanation is sufficiently faithful despite low scores'
  },
  [`${TAG_CATEGORY_CAUSE}:Missed Syntax`]: {
    verdict: 'negative', description: 'Explainer omitted shared surface-form patterns across activating examples from the explanation',
    example: 'e.g. suffix, prefix, position within words/sentences, before/after specific tokens, sentence components, repetition'
  },
  [`${TAG_CATEGORY_CAUSE}:Missed Context`]: {
    verdict: 'negative', description: 'Explainer omitted shared semantic and contextual patterns across activating examples from the explanation',
    example: 'e.g. context, domain, topic, sentiment, tone, types, language'
  },
  [`${TAG_CATEGORY_CAUSE}:Noisy Activation`]: {
    verdict: 'negative', description: 'Activates on heterogeneous examples with no consistent pattern',
    example: 'e.g. unrelated activation contexts, no shared lexical or semantic patterns, polysemantic'
  },

  // Shared
  'Unsure': {
    verdict: 'neutral', description: 'Skip and revisit later'
  },
}