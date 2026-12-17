// ============================================================================
// FILTER AND DATA TYPES
// ============================================================================

export interface Filters {
  sae_id?: string[]
  explanation_method?: string[]
  llm_explainer?: string[]
  llm_scorer?: string[]
}

// ============================================================================
// THRESHOLD SYSTEM
// ============================================================================

import {
  CATEGORY_ROOT, CATEGORY_DECODER_SIMILARITY, CATEGORY_SEMANTIC_SIMILARITY,
  METRIC_DECODER_SIMILARITY, METRIC_SEMANTIC_SIMILARITY,
  METRIC_SCORE_FUZZ, METRIC_SCORE_DETECTION, METRIC_SCORE_EMBEDDING,
  PANEL_LEFT, PANEL_RIGHT
} from './lib/constants'

// ============================================================================
// NEW TREE-BASED THRESHOLD SYSTEM (Feature Group + Intersection)
// ============================================================================

/**
 * Stage Definition - Simplified stage configuration for new system
 */
/**
 * Feature Group - Group of features within threshold range
 */
export interface FeatureGroup {
  groupIndex: number
  rangeLabel: string
  featureIds: Set<number>
  featureCount: number
}

// ============================================================================
// SANKEY TREE NODE (Used by hierarchical-colors.ts and tag-system.ts for color assignment)
// ============================================================================

/**
 * Sankey Tree Node - Used by color/tag systems to build virtual trees for badge color assignment.
 * Not used for Sankey rendering (which uses SimplifiedSankeyNode below).
 */
export interface SankeyTreeNode {
  id: string                          // Unique node ID (e.g., "root", "stage0_group1", etc.)
  parentId: string | null             // Parent node ID (null for root)
  metric: string | null               // Metric used for this node's stage (null for root)
  thresholds: number[]                // Threshold values for this node (metric values)
  percentiles?: number[]              // Percentile positions (0-1) for visual splitting (e.g., [0.4, 0.8])
  thresholdSource?: 'percentile' | 'metric'  // How thresholds were set: visual (percentile) or exact (metric)
  depth: number                       // Depth in tree (0 for root)
  stage?: number                      // Explicit stage override (for terminal nodes at rightmost position)
  children: string[]                  // Child node IDs
  featureIds: Set<number>             // Feature IDs at this node
  featureCount: number                // Count of features
  rangeLabel: string                  // Display label (e.g., "< 0.5", "0.5-0.8", "> 0.8")
  percentileToMetricMap?: Map<number, number>  // Cached exact percentile to metric mappings
  color?: { L: number; a: number; b: number }  // CIELAB color for hierarchical coloring
  colorHex?: string                   // Cached hex color (converted from LAB)
}

// ============================================================================
// FIXED 3-STAGE SANKEY NODE TYPES (Simplified Architecture)
// ============================================================================

/**
 * Sankey node type for fixed 3-stage architecture
 */
export type SankeyNodeType = 'regular' | 'segment' | 'terminal'

/**
 * Node segment for progressive reveal - represents a hidden child in a segment node
 */
export interface NodeSegment {
  tagName: string         // Tag name (e.g., "Coherent Separation", "Incoherent Splitting")
  featureIds: Set<number> // Features in this segment
  featureCount: number    // Number of features
  color: string          // Hex color for this tag
  height: number         // Visual height (0-1, proportional)
  yPosition: number      // Y position (0-1, normalized)
}

/**
 * Base properties for all Sankey nodes
 */
export interface BaseSankeyNode {
  id: string
  type: SankeyNodeType
  featureIds: Set<number>
  featureCount: number
  parentId: string | null
  depth: number
  tagName?: string
  color?: string
}

/**
 * Regular Sankey node - standard rectangle
 */
export interface RegularSankeyNode extends BaseSankeyNode {
  type: 'regular'
}

/**
 * Terminal Sankey node - solid vertical bar at rightmost position (no further expansion)
 */
export interface TerminalSankeyNode extends BaseSankeyNode {
  type: 'terminal'
  position: 'rightmost'
}

/**
 * Segment Sankey node - single vertical bar with colored segments representing hidden children
 */
export interface SegmentSankeyNode extends BaseSankeyNode {
  type: 'segment'
  metric: string | null
  threshold: number | null
  segments: NodeSegment[]
}

/**
 * Union type for all node types
 */
export type SimplifiedSankeyNode = RegularSankeyNode | TerminalSankeyNode | SegmentSankeyNode

/**
 * Simplified Sankey structure for fixed 3-stage system
 */
export interface SankeyStructure {
  nodes: SimplifiedSankeyNode[]
  links: SankeyLink[]
  currentStage: 1 | 2 | 3 | 4
}

export interface FilterOptions {
  sae_id: string[]
  explanation_method: string[]
  llm_explainer: string[]
  llm_scorer: string[]
}

// ============================================================================
// API REQUEST TYPES
// ============================================================================

/**
 * Threshold path constraint - represents one step in the path from root to node
 * Each constraint filters features by a metric range from parent nodes
 */
export interface ThresholdPathConstraint {
  metric: string      // Metric name (e.g., "decoder_similarity", "quality_score")
  rangeLabel: string  // Display label (e.g., "[0, 0.3)", ">= 0.5", "< 0.5")
}

export interface HistogramDataRequest {
  filters: Filters
  metric: string
  bins?: number
  nodeId?: string
  fixedDomain?: [number, number]  // Optional fixed domain for histogram bins, e.g., [0.0, 1.0]
  thresholdPath?: ThresholdPathConstraint[]  // Optional array of parent node constraints for filtering
}

// ============================================================================
// API RESPONSE TYPES
// ============================================================================

export interface HistogramData {
  metric: string
  histogram: {
    bins: number[]
    counts: number[]
    bin_edges: number[]
  }
  statistics: {
    min: number
    max: number
    mean: number
    median: number
    std: number
  }
  total_features: number
}

export interface SankeyNode {
  id: string
  name: string
  stage: number
  depth?: number  // Tree depth (for sorting terminal nodes at same stage)
  feature_count: number
  category: NodeCategory
  metric?: string | null  // Metric used for this node's stage (null for root)
  feature_ids?: number[]
  node_type?: 'standard' | 'vertical_bar'
  colorHex?: string  // Hierarchical color (from HierarchicalColorAssigner)
}

export interface D3SankeyNode extends SankeyNode {
  x0?: number
  x1?: number
  y0?: number
  y1?: number
  depth?: number
  height?: number
  index?: number
  originalIndex?: number
  sourceLinks?: D3SankeyLink[]
  targetLinks?: D3SankeyLink[]
  featureIds?: Set<number>  // Converted from feature_ids for easier lookup in scroll indicator
}

export interface SankeyLink {
  source: string
  target: string
  value: number
}

export interface D3SankeyLink {
  source: D3SankeyNode | number
  target: D3SankeyNode | number
  value: number
  width?: number
  y0?: number
  y1?: number
}

// ============================================================================
// UI AND STATE TYPES
// ============================================================================

export interface LoadingStates {
  filters: boolean
  histogram: boolean
  sankey: boolean
  sankeyLeft: boolean
  sankeyRight: boolean
  comparison: boolean
  table: boolean
}

export interface ErrorStates {
  filters: string | null
  histogram: string | null
  sankey: string | null
  sankeyLeft: string | null
  sankeyRight: string | null
  comparison: string | null
  table: string | null
}

export type PanelSide = typeof PANEL_LEFT | typeof PANEL_RIGHT

export type MetricType =
  | typeof METRIC_DECODER_SIMILARITY
  | typeof METRIC_SEMANTIC_SIMILARITY
  | typeof METRIC_SCORE_FUZZ
  | typeof METRIC_SCORE_DETECTION
  | typeof METRIC_SCORE_EMBEDDING

export type NodeCategory =
  | typeof CATEGORY_ROOT
  | typeof CATEGORY_DECODER_SIMILARITY
  | typeof CATEGORY_SEMANTIC_SIMILARITY

// ============================================================================
// VISUALIZATION TYPES
// ============================================================================

export interface HistogramBin {
  x0: number
  x1: number
  count: number
  density: number
}

export interface HistogramChart {
  bins: HistogramBin[]
  xScale: any // D3 scale function
  yScale: any // D3 scale function
  width: number
  height: number
  margin: LayoutMargin
  metric: string
  yOffset: number
  chartTitle: string
}

export interface HistogramLayout {
  charts: HistogramChart[]
  totalWidth: number
  totalHeight: number
  spacing: number
}

export interface LayoutMargin {
  top: number
  right: number
  bottom: number
  left: number
}

export interface SankeyLayout {
  nodes: D3SankeyNode[]
  links: D3SankeyLink[]
  width: number
  height: number
  margin: LayoutMargin
}

// ============================================================================
// TABLE TYPES (Feature-Level Table with 824 rows)
// ============================================================================

export interface ScorerScoreSet {
  s1: number | null
  s2: number | null
  s3: number | null
}

export interface ExplainerScoreData {
  embedding: number | null
  quality_score: number | null
  fuzz: ScorerScoreSet
  detection: ScorerScoreSet
  explanation_text?: string | null  // Explanation text for this explainer
  semantic_similarity?: Record<string, number> | null  // Pairwise cosine similarity to other explainers (e.g., {"qwen": 0.931, "openai": 0.871})
}

// Inter-feature similarity information for decoder-similar features
export interface InterFeatureSimilarityInfo {
  pattern_type: 'Semantic' | 'Lexical' | 'Both' | 'None'
  semantic_similarity?: number | null
  char_jaccard?: number | null
  word_jaccard?: number | null
  // Unified n-gram fields (word preferred over char)
  best_ngram_type?: 'word' | 'char' | null
  best_ngram_text?: string | null
  main_ngram_positions?: Array<{prompt_id: number, positions: Array<{token_position: number, char_offset?: number}>}> | null
  similar_ngram_positions?: Array<{prompt_id: number, positions: Array<{token_position: number, char_offset?: number}>}> | null
}

// Decoder similar feature with inter-feature similarity info
export interface DecoderSimilarFeature {
  feature_id: number
  cosine_similarity: number
  inter_feature_similarity?: InterFeatureSimilarityInfo
}

export interface FeatureTableRow {
  feature_id: number
  decoder_similarity?: Array<DecoderSimilarFeature> | null  // List of top similar features with cosine similarity scores
  intra_feature_sim?: number  // max(intra_ngram_jaccard, intra_semantic_sim) from backend
  frac_nonzero?: number  // fraction of non-zero activations (0 to 1)
  consensus_score?: number  // consensus score from HDBSCAN phrase clustering
  explainers: Record<string, ExplainerScoreData>
  // NEW: activating examples (lazy loaded)
  activation_examples?: ActivationExamples
}

// ============================================================================
// ACTIVATION EXAMPLE TYPES
// ============================================================================

/**
 * activating examples for a feature with unified n-gram pattern analysis
 * Backend decides word vs char n-gram - frontend just renders it
 */
export interface ActivationExamples {
  quantile_examples: QuantileExample[]  // 4 quantiles (Q1-Q4)
  semantic_similarity: number           // Average pairwise semantic similarity (0-1)
  pattern_type: string                 // Pattern categorization: 'None' | 'Semantic' | 'Lexical' | 'Both'
  // Unified n-gram (backend decides word vs char, prefers word)
  ngram_type: 'word' | 'char' | null   // Backend decision: word preferred over char
  ngram_text: string | null            // Text to display
  ngram_length: number                 // chars for char-ngram, words for word-ngram
  ngram_size: number                   // k value (e.g., 3 for trigram)
}

/**
 * Single activation example from a quantile
 */
export interface QuantileExample {
  quantile_index: number               // 0-3 (Q1-Q4)
  prompt_id: number
  prompt_tokens: string[]              // All tokens (127)
  activation_pairs: Array<{
    token_position: number
    activation_value: number
  }>
  max_activation: number
  max_activation_position: number      // Where to center highlighting
  // Unified n-gram positions (char_offset is null for word n-grams)
  ngram_positions: Array<{
    token_position: number             // Token index containing the n-gram
    char_offset: number | null         // Character offset (null = highlight entire token for word n-grams)
  }>
  // Highlight data: set-based syntax + span-based context + per-token disc_idf
  highlights?: {
    // Context
    context_spans?: ContextSpan[]
    context_centroid_spans?: ContextSpan[]   // One best centroid span per example (set_index=0)
    disc_idf?: [number, number][]           // [[position, score], ...]
    // Syntax (set-based, cross-example hover via set_index)
    syntax_ngram_sets?: SyntaxNgramSet[]
    syntax_dep_sets?: SyntaxParseSet[]
    syntax_ast_sets?: SyntaxParseSet[]
  }
}

/** A span region matched across multiple examples via tree-search. */
export interface ContextSpan {
  start: number
  end: number
  score: number       // Average pairwise similarity within span set
  span_size: number   // Number of tokens (3 = char_span, 11 = word_span)
  set_index: number
}

/** An n-gram set matched across multiple examples. */
export interface SyntaxNgramSet {
  ngram: string
  type: 'word' | 'char'
  ngram_size: number
  jaccard: number     // Per-k Jaccard similarity
  set_index: number
  spans: Array<{ prompt_id: number, start: number, end: number }>
}

/** A structural parse relation set matched across multiple examples. */
export interface SyntaxParseSet {
  relation: string    // e.g., "nsubj", "child_of"
  direction: string   // "head"/"dep" for dep, node_type for AST
  rate: number        // Fraction of successful parses with this relation
  set_index: number
  spans: Array<{ prompt_id: number, start: number, end: number }>
}

export interface TableDataRequest {
  filters: Filters
}

export interface MetricNormalizationStats {
  min: number
  max: number
}

export interface FeatureTableDataResponse {
  features: FeatureTableRow[]
  total_features: number
  explainer_ids: string[]
  scorer_ids: string[]
  global_stats: Record<string, MetricNormalizationStats>
}

// ============================================================================
// SIMILARITY SORT TYPES
// ============================================================================

/**
 * Tag Source - How a tag was created
 * 'click' = Direct user click (full weight in SVM)
 * 'threshold' = Applied via threshold batch (reduced weight in SVM)
 * 'predicted' = SVM prediction (not sent to backend)
 */
export type TagSource = 'click' | 'threshold' | 'predicted'

/**
 * Weighted Feature ID - Feature ID with source for SVM sample weighting
 */
export interface WeightedFeatureId {
  id: number
  source: 'click' | 'threshold'  // Only 'click' and 'threshold' sent to backend
}

/**
 * Weighted Pair Key - Pair key with source for SVM sample weighting
 */
export interface WeightedPairKey {
  key: string
  source: 'click' | 'threshold'  // Only 'click' and 'threshold' sent to backend
}

/**
 * Cause Selection Item - Cause category with source for SVM sample weighting
 */
export interface CauseSelectionItem {
  category: string
  source: 'click' | 'threshold'  // Only 'click' and 'threshold' sent to backend
}

/**
 * Similarity Sort Request - Request for similarity-based feature sorting
 */
export interface SimilaritySortRequest {
  selected_items: WeightedFeatureId[]    // Feature items marked as selected (✓)
  rejected_items: WeightedFeatureId[]    // Feature items marked as rejected (✗)
  feature_ids: number[]                  // All feature IDs in current table view
}

/**
 * Feature Score - Feature ID with similarity score
 */
export interface FeatureScore {
  feature_id: number
  score: number  // Higher = more similar to selected, less similar to rejected
}

/**
 * Similarity Sort Response - Response from similarity sort API
 */
export interface SimilaritySortResponse {
  sorted_features: FeatureScore[]
  total_features: number
  weights_used: number[]  // Normalized weights for each metric
}

/**
 * Pair Similarity Sort Request - Sort pairs by similarity
 * Uses 19-dimensional vectors: 9 metrics (main) + 9 metrics (similar) + 1 pair metric
 */
export interface PairSimilaritySortRequest {
  selected_items: WeightedPairKey[]  // Pair items marked as selected (✓)
  rejected_items: WeightedPairKey[]  // Pair items marked as rejected (✗)
  pair_keys: string[]                // All pair keys in current table view
}

/**
 * Pair Score - Pair key with similarity score
 */
export interface PairScore {
  pair_key: string  // Format: "main_id-similar_id"
  score: number     // Higher = more similar to selected, less similar to rejected
}

/**
 * Pair Similarity Sort Response - Response from pair similarity sort API
 */
export interface PairSimilaritySortResponse {
  sorted_pairs: PairScore[]
  total_pairs: number
  weights_used: number[]  // 10 weights: 9 feature metrics (applied to both) + 1 pair metric
}

// ============================================================================
// SIMILARITY HISTOGRAM TYPES (for automatic tagging)
// ============================================================================

/**
 * Histogram Data Structure
 */
export interface SimilarityHistogramData {
  bins: number[]       // Bin centers
  counts: number[]     // Count in each bin
  bin_edges: number[]  // Bin edge values (length = bins.length + 1)
}

/**
 * Histogram Statistics
 */
export interface SimilarityHistogramStatistics {
  min: number
  max: number
  mean: number
  median: number
}

/**
 * Committee Vote Info - Vote information from Query by Committee (QBC) approach
 */
export interface CommitteeVoteInfo {
  svm_prediction: 0 | 1         // SVM prediction (0 or 1)
  rf_prediction: 0 | 1          // Random Forest prediction (0 or 1)
  mlp_prediction: 0 | 1         // MLP prediction (0 or 1)
}

/**
 * Similarity Score Histogram Response - Distribution of similarity scores
 */
export interface SimilarityScoreHistogramResponse {
  scores: Record<string, number>  // Map of feature_id/pair_key to similarity score
  histogram: SimilarityHistogramData
  statistics: SimilarityHistogramStatistics
  total_items: number
  committee_votes?: Record<string, CommitteeVoteInfo> | null  // Vote info from RF/MLP committee (QBC)
}

/**
 * Flip Tracking Info - Tracks decision boundary stability over tagging iterations
 */
export interface FlipTrackingInfo {
  flipHistory: Array<{
    flipRate: number
    isBatch: boolean
    iteration: number
    predictionCounts?: Record<string, number>  // { selected: 450, rejected: 120 } or cause categories
    flipTransitions?: Record<string, number>   // { 'selected→rejected': 10, 'rejected→selected': 5 }
  }>  // max 10 iterations
  totalIterations: number       // Total iterations so far (for x-axis after window slides)
  flippedBins: Set<number>      // Bin indices with flips (current iteration)
  previousPredictions: Map<number | string, string>  // For next flip calc ('selected'|'rejected' for Stage 1/2, cause categories for Stage 3)
}

/**
 * Similarity Histogram Request - Request for feature similarity histogram
 */
export interface SimilarityHistogramRequest {
  selected_items: WeightedFeatureId[]  // Feature items marked as selected (✓)
  rejected_items: WeightedFeatureId[]  // Feature items marked as rejected (✗)
  feature_ids: number[]                // All feature IDs to compute scores for
}

/**
 * Pair Similarity Histogram Request - Request for pair similarity histogram
 */
export interface PairSimilarityHistogramRequest {
  selected_items: WeightedPairKey[]  // Pair items marked as selected (✓)
  rejected_items: WeightedPairKey[]  // Pair items marked as rejected (✗)
  // Legacy flow: explicit pair keys
  pair_keys?: string[]          // All pair keys to compute scores for
  // Simplified flow: feature IDs + threshold to generate pairs server-side
  feature_ids?: number[]        // Feature IDs (backend generates pairs)
  threshold?: number            // Clustering threshold for pair generation
}

// ============================================================================
// CAUSE SIMILARITY TYPES (Multi-class One-vs-Rest SVM)
// ============================================================================
// SANKEY TO SELECTION FLOW TYPES (Flow visualization from Sankey segments to SelectionBar)
// ============================================================================

/**
 * Sankey Segment Selection - Identifies a selected segment in the Sankey diagram
 */
export interface SankeySegmentSelection {
  nodeId: string          // Sankey node ID
  segmentIndex: number    // Index of segment within node (0-based)
  panel: typeof PANEL_LEFT | typeof PANEL_RIGHT  // Which panel the segment is from
}

/**
 * Selection Category Type - Categories in the SelectionBar
 * - confirmed: manually selected
 * - autoSelected: auto-selected via threshold (preview only, becomes manual after Apply)
 * - rejected: manually rejected
 * - autoRejected: auto-rejected via threshold (preview only, becomes manual after Apply)
 * - unsure: not tagged
 */
export type SelectionCategory = 'confirmed' | 'autoSelected' | 'rejected' | 'autoRejected' | 'unsure'

/**
 * Sankey To Selection Flow - Represents a flow from a Sankey segment to a SelectionBar category
 */
export interface SankeyToSelectionFlow {
  id: string                        // Unique flow ID: "{nodeId}_{segmentIndex}_to_{category}"
  sourceNodeId: string             // Source Sankey node ID
  sourceSegmentIndex: number       // Source segment index
  targetCategory: SelectionCategory  // Target SelectionBar category
  featureCount: number             // Number of features flowing
  featureIds: number[]             // Feature IDs in this flow
  color: string                    // Flow color (from segment color)
  opacity: number                  // Flow opacity (0-1)
}

/**
 * Flow Path Data - Contains calculated path and position data for rendering
 */
export interface FlowPathData extends SankeyToSelectionFlow {
  pathD: string                    // SVG path data (d attribute)
  strokeWidth: number              // Calculated stroke width based on feature count
  sourceX: number                  // Source position X (in overlay coordinates)
  sourceY: number                  // Source position Y (in overlay coordinates)
  targetX: number                  // Target position X (in overlay coordinates)
  targetY: number                  // Target position Y (in overlay coordinates)
}

// ============================================================================
// UMAP PROJECTION TYPES
// ============================================================================

/**
 * Position for a single explainer (for detail view)
 */
export interface ExplainerPosition {
  explainer: string
  x: number
  y: number
  nearest_anchor?: string
  score_embedding?: number
  score_fuzz?: number
  score_detection?: number
  avg_score?: number
  is_best: boolean
}

/**
 * UMAP Point - Single point in UMAP 2D projection (best explainer position)
 */
export interface UmapPoint {
  feature_id: number
  x: number  // Best explainer X
  y: number  // Best explainer Y
  cluster_id: number  // HDBSCAN cluster ID (-1 for noise)
  decision_margin?: number  // Min distance to decision boundary (only for SVM classification)
  nearest_anchor?: string   // Nearest anchor of best explainer
  explainer_positions?: ExplainerPosition[]  // All explainer positions (for detail view)
}

/**
 * Cause Classification Request - Classify features using OvR SVM
 */
export interface CauseClassificationRequest {
  feature_ids: number[]
  cause_selections: Record<number, string>  // Map of feature_id to cause category (manual tags only)
}

/**
 * Cause Classification Result - SVM classification for a single feature
 */
export interface CauseClassificationResult {
  feature_id: number
  predicted_category: string
  decision_margin: number
  decision_scores: Record<string, number>  // per-category SVM decision function values
}

/**
 * Cause Classification Response - Classification results for features
 */
export interface CauseClassificationResponse {
  results: CauseClassificationResult[]
  total_features: number
  category_counts: Record<string, number>
  // Committee votes for disagreement highlighting (optional - only returned if QBC is enabled)
  committee_votes?: Record<number, {
    svm_category: string
    rf_category: string
    mlp_category: string
  }>
}

// ============================================================================
// CONSENSUS TYPES (for explanation consensus visualization)
// ============================================================================

/**
 * Single phrase within a cluster
 */
export interface ClusterPhrase {
  text: string
  explainer: string
  phrase_weight: number           // Weight of this phrase (1/n where n = phrases from same explainer)
  quality_score?: number          // avg(detection, fuzz, embedding) for the explainer
  distance_to_medoid: number
  activation_similarity: number
  start_char?: number             // Character offset start in source explanation (legacy)
  end_char?: number               // Character offset end in source explanation (legacy)
  char_offsets?: { start: number; end: number }[]  // Multi-range offsets (new pipeline)
}

/**
 * Single item in consensus results (medoid or outlier)
 */
export interface ConsensusItem {
  cluster_id: number              // -1 for outliers
  phrase: string
  explainer: string
  activation_similarity: number
  quality_score?: number          // For outliers: explainer's quality score
  avg_quality_score?: number      // For clusters: average quality of all phrases
  is_outlier: boolean
  phrase_weight?: number          // Only for outliers (individual phrase weight)
  start_char?: number             // Character offset start in source explanation (legacy)
  end_char?: number               // Character offset end in source explanation (legacy)
  char_offsets?: { start: number; end: number }[]  // Multi-range offsets (new pipeline)
  cluster_size?: number           // Only for clusters
  cluster_score?: number          // Sum of phrase weights in cluster (max ~1.0 per cluster)
  cluster_coherence?: number      // Only for clusters
  cluster_phrases?: ClusterPhrase[]  // Only for clusters
}

/**
 * Response from feature consensus API
 */
export interface ConsensusResponse {
  feature_id: number
  consensus_score: number
  num_clusters: number
  num_outliers: number
  items: ConsensusItem[]
}
