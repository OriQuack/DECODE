// ============================================================================
// COLOR UTILITIES - Centralized color logic for all components
// Merged from constants.ts and table-color-utils.ts for clear separation
// ============================================================================

import {
  METRIC_DECODER_SIMILARITY,
  METRIC_QUALITY_SCORE,
  METRIC_SCORE_EMBEDDING,
  METRIC_SCORE_FUZZ,
  METRIC_SCORE_DETECTION,
  METRIC_COLORS,
  TAG_CATEGORY_QUALITY,
  TAG_CATEGORY_FEATURE_SPLITTING,
  TAG_CATEGORY_CAUSE,
  UNSURE_GRAY
} from './constants'
import chroma from 'chroma-js'
import { getBadgeColors, getTagColor } from './tag-system'

// ============================================================================
// METRIC COLOR UTILITIES (from constants.ts)
// ============================================================================

/**
 * Get the base 6-digit hex color for a metric (without alpha channel)
 * Handles both simple colors and gradient objects
 *
 * Single source of truth for metric colors - change colors in METRIC_COLORS
 * and all visualizations update automatically
 *
 * @param metric - Metric type
 * @returns 6-digit hex color string (e.g., '#0072B2')
 */
export function getMetricBaseColor(metric: string): string {
  switch (metric) {
    case METRIC_DECODER_SIMILARITY:
      return METRIC_COLORS.DECODER_SIMILARITY
    case 'semantic_similarity':
      return METRIC_COLORS.SEMANTIC_SIMILARITY
    case METRIC_SCORE_EMBEDDING:
      // Extract base color from HIGH value (strip 'FF' alpha)
      return METRIC_COLORS.SCORE_EMBEDDING.HIGH.slice(0, 7)
    case METRIC_SCORE_FUZZ:
      return METRIC_COLORS.SCORE_FUZZ.HIGH.slice(0, 7)
    case METRIC_SCORE_DETECTION:
      return METRIC_COLORS.SCORE_DETECTION.HIGH.slice(0, 7)
    case METRIC_QUALITY_SCORE:
      return METRIC_COLORS.QUALITY_SCORE_COLORS.HIGH.slice(0, 7)
    default:
      return '#6b7280'  // Default gray
  }
}

// ============================================================================
// SELECTION STATE COLORS
// ============================================================================

/**
 * Get stage-specific selection colors based on tag colors
 *
 * @param stage - The stage ('stage1' | 'stage2' | 'stage3')
 * @returns Object mapping selection categories to hex colors
 */
export function getSelectionColors(stage: TableStage): {
  confirmed: string
  autoSelected: string
  rejected: string
  autoRejected: string
  unsure: string
} {

  if (stage === 'stage1') {
    // Stage 1: Feature Splitting (pairs)
    const colors = getBadgeColors(TAG_CATEGORY_FEATURE_SPLITTING)
    return {
      confirmed: colors['Incoherent Splitting'] || '#F0E442',          // Yellow
      autoSelected: colors['Incoherent Splitting'] || '#F0E442',       // Yellow (stripe added in render)
      rejected: colors['Coherent Separation'] || '#999999',         // Gray
      autoRejected: colors['Coherent Separation'] || '#999999',     // Gray (stripe added in render)
      unsure: UNSURE_GRAY
    }
  } else if (stage === 'stage2') {
    // Stage 2: Quality Assessment (features)
    const colors = getBadgeColors(TAG_CATEGORY_QUALITY)
    return {
      confirmed: colors['Well-Explained'] || '#009E73',      // Green
      autoSelected: colors['Well-Explained'] || '#009E73',   // Green (stripe added in render)
      rejected: colors['Need Revision'] || '#999999',        // Gray
      autoRejected: colors['Need Revision'] || '#999999',    // Gray (stripe added in render)
      unsure: UNSURE_GRAY
    }
  } else {
    // Stage 3: Cause Analysis
    const colors = getBadgeColors(TAG_CATEGORY_CAUSE)
    return {
      confirmed: colors['Noisy Activation'] || '#CC79A7',    // Purple
      autoSelected: colors['Missed Syntax'] || '#E69F00',    // Orange (stripe added in render)
      rejected: colors['Missed Context'] || '#D55E00',       // Vermillion
      autoRejected: colors['Missed Context'] || '#D55E00',   // Vermillion
      unsure: UNSURE_GRAY
    }
  }
}

// ============================================================================
// TABLE COLOR UTILITIES (from table-color-utils.ts)
// ============================================================================

/**
 * Table stage types
 * - stage1: Feature Splitting (pairs)
 * - stage2: Quality Assessment (features)
 * - stage3: Cause Analysis (features)
 * - stage4: Summary
 */
export type TableStage = 'stage1' | 'stage2' | 'stage3' | 'stage4'

/**
 * Selection state types
 */
export type SelectionState = 'selected' | 'rejected' | null | undefined

/**
 * Selection source types
 */
export type SelectionSource = 'manual' | 'auto' | null | undefined

/**
 * Get row background color based on selection state and source using stage-specific tag colors
 *
 * Color Rules:
 * - Confirmed (manual selected): Stage-specific confirmed color (tag color)
 * - AutoSelected (auto selected): Stage-specific autoSelected color (same as confirmed, stripe added via CSS)
 * - Rejected (manual rejected): Stage-specific rejected color (tag color)
 * - Auto-Rejected: Stage-specific auto-rejected color (same as rejected, stripe added via CSS)
 * - Unsure: null (no background color)
 *
 * @param selectionState - The selection state ('selected', 'rejected', or null)
 * @param selectionSource - The source ('manual', 'auto', or null)
 * @param stage - The table stage ('stage1', 'stage2', or 'stage3')
 * @returns The hex color string or null if unsure
 */
export function getRowBackgroundColor(
  selectionState: SelectionState,
  selectionSource: SelectionSource,
  stage: TableStage
): string | null {
  const colors = getSelectionColors(stage)

  if (selectionState === 'selected') {
    // Manual or auto selected
    if (selectionSource === 'auto') {
      return colors.autoSelected
    } else {
      return colors.confirmed
    }
  } else if (selectionState === 'rejected') {
    // Manual or auto rejected
    if (selectionSource === 'auto') {
      return colors.autoRejected
    } else {
      return colors.rejected
    }
  }

  // Unsure state - no background color
  return null
}

/**
 * Add opacity to a hex color
 * Converts #RRGGBB to #RRGGBBAA (hex with alpha)
 *
 * @param hex - The hex color string (e.g., '#3b82f6')
 * @param opacity - Opacity value 0-1 (e.g., 0.3 for 30%)
 * @returns Hex color with alpha channel (e.g., '#3b82f64D')
 */
export function addOpacityToHex(hex: string, opacity: number): string {
  // Remove '#' if present
  const cleanHex = hex.startsWith('#') ? hex.slice(1) : hex

  // Convert opacity (0-1) to hex (00-FF)
  const alpha = Math.round(opacity * 255)
  const alphaHex = alpha.toString(16).padStart(2, '0').toUpperCase()

  return `#${cleanHex}${alphaHex}`
}

/**
 * Generate CSS custom properties for row styling
 * Used to set both border color (full opacity) and background color (30% opacity)
 *
 * @param color - The base hex color (e.g., '#3b82f6')
 * @returns Object with CSS custom property values
 */
export function getRowStyleProperties(color: string | null): {
  '--row-color': string
  '--row-bg-color': string
} {
  if (!color) {
    // No color - return transparent
    return {
      '--row-color': 'transparent',
      '--row-bg-color': 'transparent'
    }
  }

  return {
    '--row-color': color,                      // Full opacity for borders
    '--row-bg-color': addOpacityToHex(color, 0.3)  // 30% opacity for background
  }
}

/**
 * Get CSS class name for row based on selection state
 *
 * @param selectionState - The selection state
 * @param selectionSource - The source
 * @returns CSS class name (e.g., 'table-panel__sub-row--confirmed')
 */
export function getRowCategoryClass(
  selectionState: SelectionState,
  selectionSource: SelectionSource
): string {
  if (selectionState === 'selected') {
    return selectionSource === 'auto'
      ? 'table-panel__sub-row--autoSelected'
      : 'table-panel__sub-row--confirmed'
  } else if (selectionState === 'rejected') {
    return selectionSource === 'auto'
      ? 'table-panel__sub-row--autoRejected'
      : 'table-panel__sub-row--rejected'
  }
  return ''  // No class for unsure state
}

// ============================================================================
// METRIC SCORE COLOR SCALE (sequential single-hue: white → WE)
// ============================================================================

const WE_COLOR = getTagColor('quality', 'Well-Explained') ?? '#59a14f'
const METRIC_SCALE = chroma.scale(['white', WE_COLOR]).mode('lab')

/** Map a score in [0,1] to a sequential color: white (0) → WE green (1) */
export function scoreToColor(score: number): string {
  const t = Math.min(1, Math.max(0, score))
  return METRIC_SCALE(t).hex()
}

// Gradient CSS for legends (linear white → WE)
export const METRIC_GRADIENT = `linear-gradient(to right, ${METRIC_SCALE(0).hex()} 0%, ${METRIC_SCALE(1).hex()} 100%)`

// Teal metric scale (sequential single-hue: white → Teal) - used for metric scores in cross-metric views
const TEAL_METRIC_SCALE = chroma.scale(['white', '#76b7b2']).mode('lab')

/** Map a score in [0,1] to a sequential teal color */
export function metricToTealColor(score: number): string {
  const t = Math.min(1, Math.max(0, score))
  return TEAL_METRIC_SCALE(t).hex()
}

export const TEAL_METRIC_GRADIENT = `linear-gradient(to right, ${TEAL_METRIC_SCALE(0).hex()} 0%, ${TEAL_METRIC_SCALE(1).hex()} 100%)`

/** Return readable text color (black or white) for a given background */
export function textColorForBackground(bgHex: string): string {
  return chroma(bgHex).luminance() > 0.4 ? '#000' : '#fff'
}

// ============================================================================
// STRIPE PATTERN UTILITIES - Single source of truth for all stripe patterns
// Used across: SankeyDiagram, SelectionBar, ScrollableItemList, Indicators,
//              DecisionMarginHistogram, SankeyHistogramPopover, base.css
// ============================================================================

/**
 * Stripe pattern configuration - unified settings for all stripe patterns
 *
 * Standard pattern: For large components (Sankey, SelectionBar, histograms)
 * Small pattern: For small UI elements (12x12 legend swatches)
 */
export const STRIPE_PATTERN = {
  // Standard pattern dimensions (for large components)
  width: 12,
  height: 12,
  stripeWidth: 6,      // 6px stripes (equal to gap)
  gapWidth: 6,         // 6px gaps (equal to stripe)
  rotation: -45,       // Negative 45° for CSS gradients (\ direction)

  // Opacity for stripe color overlay
  opacity: 0.5,       // Balanced visibility

  // Small variant (for 12x12px legend swatches in ThresholdTaggingPanel)
  small: {
    width: 4,
    stripeWidth: 2,
    gapWidth: 2,
  }
}

/**
 * Generate CSS repeating-linear-gradient for stripe patterns
 * Used by: SelectionBar, ScrollableItemList, Indicators (TagBadge)
 *
 * Color scheme: Tag-colored stripes on gray/unsure background
 *
 * @param stripeColor - Color for the stripe lines (typically tag color)
 * @param gapColor - Color for the gap between stripes (defaults to UNSURE_GRAY)
 * @param variant - 'standard' for large components, 'small' for legend swatches
 * @returns CSS repeating-linear-gradient string
 */
export function getStripeGradient(
  stripeColor: string,
  gapColor: string = UNSURE_GRAY,
  variant: 'standard' | 'small' = 'standard'
): string {
  const { rotation, opacity } = STRIPE_PATTERN
  const dims = variant === 'small' ? STRIPE_PATTERN.small : STRIPE_PATTERN
  const stripeColorWithOpacity = addOpacityToHex(stripeColor, opacity)

  return `repeating-linear-gradient(
    ${rotation}deg,
    ${gapColor},
    ${gapColor} ${dims.gapWidth}px,
    ${stripeColorWithOpacity} ${dims.gapWidth}px,
    ${stripeColorWithOpacity} ${dims.width}px
  )`
}

/**
 * Get stripe gradient with opacity applied to the stripe color
 * Useful when you need transparent/semi-transparent stripes
 *
 * @param stripeColor - Base color for stripes (will have opacity applied)
 * @param gapColor - Color for gaps (defaults to UNSURE_GRAY)
 * @param opacity - Opacity for stripe color (0-1, defaults to STRIPE_PATTERN.opacity)
 * @param variant - 'standard' or 'small'
 * @returns CSS repeating-linear-gradient string
 */
export function getStripeGradientWithOpacity(
  stripeColor: string,
  gapColor: string = UNSURE_GRAY,
  opacity: number = STRIPE_PATTERN.opacity,
  variant: 'standard' | 'small' = 'standard'
): string {
  const stripeColorWithOpacity = addOpacityToHex(stripeColor, opacity)
  return getStripeGradient(stripeColorWithOpacity, gapColor, variant)
}
