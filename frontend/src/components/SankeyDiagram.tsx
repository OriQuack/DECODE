import React, { useState, useCallback, useMemo } from 'react'
import { useVisualizationStore } from '../store/index'
import {
  DEFAULT_ANIMATION,
  calculateSankeyLayout,
  validateSankeyData,
  validateDimensions,
  getLinkColor,
  getSankeyPath,
  applyRightToLeftTransform,
  RIGHT_SANKEY_MARGIN
} from '../lib/sankey-utils'
import { calculateVerticalBarNodeLayout } from '../lib/sankey-utils'
import { useResizeObserver } from '../lib/utils'
import type { D3SankeyNode, D3SankeyLink } from '../types'
import {
  PANEL_LEFT,
  PANEL_RIGHT,
  TAG_CATEGORY_FEATURE_SPLITTING,
  TAG_CATEGORY_QUALITY,
  SANKEY_COLORS,
  UNSURE_GRAY,
  METRIC_DISPLAY_NAMES
} from '../lib/constants'
import { getTagColor } from '../lib/tag-system'
import { STRIPE_PATTERN, addOpacityToHex } from '../lib/color-utils'
import { SankeyOverlay } from './SankeyOverlay'
// SankeyInlineSelector removed - no longer needed with fixed 3-stage auto-expansion
import '../styles/SankeyDiagram.css'

// ==================== HELPER FUNCTIONS ====================
/**
 * Check if a segment tag represents a terminal (end-of-pipeline) state
 * Terminal segments get striped pattern overlay
 */
const isTerminalSegment = (tagName: string): boolean => {
  const terminalTags = ['Incoherent Splitting', 'Well-Explained']
  return terminalTags.includes(tagName)
}

// ==================== COMPONENT-SPECIFIC TYPES ====================
interface SankeyDiagramProps {
  width?: number
  height?: number
  className?: string
  animationDuration?: number
  flowDirection?: 'left-to-right' | 'right-to-left'
  panel?: typeof PANEL_LEFT | typeof PANEL_RIGHT
  onSegmentRefsReady?: (refs: Map<string, SVGRectElement>) => void  // Callback for exposing segment refs (key: "{nodeId}_{segmentIndex}")
}

// ==================== HELPER COMPONENTS ====================
const ErrorMessage: React.FC<{ message: string }> = ({ message }) => (
  <div className="sankey-error">
    {message}
  </div>
)

/**
 * Reusable label component with white outline and black text
 * Used for all Sankey node and segment labels
 */
const OutlinedLabel: React.FC<{
  x: number
  y: number
  text: string
  fontSize: number
  textAnchor: 'start' | 'end' | 'middle'
  isHovered: boolean
  transition?: string
}> = ({ x, y, text, fontSize, textAnchor, isHovered, transition = 'all 300ms ease-out' }) => (
  <>
    {/* White stroke outline */}
    <text
      x={x}
      y={y}
      dy="0.35em"
      fontSize={fontSize}
      fill={SANKEY_COLORS.LABEL_OUTLINE}
      stroke={SANKEY_COLORS.LABEL_OUTLINE}
      strokeWidth={3}
      opacity={1}
      fontWeight={isHovered ? 700 : 600}
      textAnchor={textAnchor}
      style={{
        pointerEvents: 'none',
        transition
      }}
    >
      {text}
    </text>
    {/* Black text on top */}
    <text
      x={x}
      y={y}
      dy="0.35em"
      fontSize={fontSize}
      fill={SANKEY_COLORS.LABEL_TEXT}
      opacity={1}
      fontWeight={isHovered ? 700 : 600}
      textAnchor={textAnchor}
      style={{
        pointerEvents: 'none',
        transition
      }}
    >
      {text}
    </text>
  </>
)

const SankeyNode: React.FC<{
  node: D3SankeyNode
  onMouseEnter: (e: React.MouseEvent) => void
  onMouseLeave: () => void
  isSelected?: boolean
}> = ({
  node,
  onMouseEnter,
  onMouseLeave,
  isSelected = false
}) => {
  if (node.x0 === undefined || node.x1 === undefined || node.y0 === undefined || node.y1 === undefined) {
    return null
  }

  const width = node.x1 - node.x0
  const height = node.y1 - node.y0

  // Get fill color based on node type
  // Use node's colorHex if available (set from tag colors), otherwise fall back to ROOT_FILL
  const getFillColor = () => {
    if (node.colorHex) {
      return node.colorHex
    }
    return SANKEY_COLORS.ROOT_FILL
  }

  return (
    <g className="sankey-node">
      <rect
        x={node.x0}
        y={node.y0}
        width={width}
        height={height}
        rx={2}
        fill={getFillColor()}
        fillOpacity={SANKEY_COLORS.NODE_OPACITY}
        stroke={isSelected ? SANKEY_COLORS.NODE_BORDER_SELECTED : SANKEY_COLORS.NODE_BORDER}
        strokeWidth={isSelected ? 3 : 1}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      />
    </g>
  )
}

const SankeyLink: React.FC<{
  link: D3SankeyLink
  onMouseEnter: (e: React.MouseEvent) => void
  onMouseLeave: () => void
  isHovered: boolean
}> = ({ link, onMouseEnter, onMouseLeave, isHovered }) => {
  const sourceNode = typeof link.source === 'object' ? link.source : null
  if (!sourceNode) return null

  const path = getSankeyPath(link)
  // Use pre-computed light color with opacity 1.0 (color already includes visual opacity)
  const color = getLinkColor(link)

  return (
    <path
      d={path}
      fill="none"
      stroke={color}
      strokeOpacity={isHovered ? 0.8 : 1.0}
      strokeWidth={Math.max(1, link.width || 0)}
      style={{
        transition: `all 500ms cubic-bezier(0.4, 0.0, 0.2, 1)`
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    />
  )
}

const VerticalBarSankeyNode: React.FC<{
  node: D3SankeyNode
  scrollState: { scrollTop: number; scrollHeight: number; clientHeight: number } | null
  onMouseEnter?: (e: React.MouseEvent) => void
  onMouseLeave?: () => void
  isSelected?: boolean
  isHovered?: boolean
  featureSelectionStates?: Map<number, 'selected' | 'rejected'>
  tableSortedFeatureIds?: number[]
  sankeyStructure?: any | null  // V2: simplified structure
  selectedSegment?: { nodeId: string; segmentIndex: number } | null  // V2: segment selection
  optimisticSegments?: any[]  // V2: preview segments during threshold drag
  segmentRefs?: React.MutableRefObject<Map<string, SVGRectElement>>  // Ref map for segments
}> = ({ node, scrollState, onMouseEnter, onMouseLeave, isSelected = false, isHovered = false, featureSelectionStates, tableSortedFeatureIds, sankeyStructure, selectedSegment, optimisticSegments, segmentRefs }) => {
  const layout = calculateVerticalBarNodeLayout(node, scrollState, featureSelectionStates, tableSortedFeatureIds)

  // Check if this is a placeholder node
  const isPlaceholder = node.id === 'placeholder_vertical_bar'

  // V2: Get segments from sankeyStructure (with optimistic preview support)
  const stageSegments = useMemo(() => {
    if (!sankeyStructure) return []

    const structureNode = sankeyStructure.nodes.find((n: any) => n.id === node.id)
    if (!structureNode || structureNode.type !== 'segment') return []

    // Use optimistic segments if available (during threshold drag), otherwise use committed segments
    const segments = optimisticSegments || structureNode.segments

    // Convert segments to rendering format
    return segments.map((seg: any) => ({
      y: node.y0! + seg.yPosition * ((node.y1! - node.y0!) || 0),
      height: seg.height * ((node.y1! - node.y0!) || 0),
      color: seg.color,
      label: seg.tagName,
      featureCount: seg.featureCount
    }))
  }, [sankeyStructure, node, optimisticSegments])

  // Calculate bounding box for selection border
  const boundingBox = layout.subNodes.length > 0 ? {
    x: Math.min(...layout.subNodes.map(sn => sn.x)),
    y: Math.min(...layout.subNodes.map(sn => sn.y)),
    width: layout.totalWidth,
    height: Math.max(...layout.subNodes.map(sn => sn.y + sn.height)) - Math.min(...layout.subNodes.map(sn => sn.y))
  } : null

  return (
    <g
      className={`sankey-vertical-bar-node ${isSelected ? 'sankey-vertical-bar-node--selected' : ''} ${isHovered ? 'sankey-vertical-bar-node--hovered' : ''}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {/* Render vertical bar with stage segments or as single unified rectangle */}
      {stageSegments.length > 0 ? (
        // Render segmented bar (progressive reveal)
        stageSegments.map((segment: any, index: number) => {
          const isTerminal = isTerminalSegment(segment.label)
          const segmentKey = `${node.id}_${index}`
          return (
            <g key={`segment-${index}`}>
              {/* Base rectangle - gray for terminal, colored for non-terminal */}
              <rect
                ref={(el) => {
                  if (el && segmentRefs) {
                    segmentRefs.current.set(segmentKey, el)
                  } else if (!el && segmentRefs) {
                    segmentRefs.current.delete(segmentKey)
                  }
                }}
                className="sankey-vertical-bar-segment"
                x={node.x0}
                y={segment.y}
                width={(node.x1 || 0) - (node.x0 || 0)}
                height={segment.height}
                rx={2}
                fill={isTerminal ? UNSURE_GRAY : segment.color}
                opacity={SANKEY_COLORS.NODE_OPACITY}
                stroke={SANKEY_COLORS.SEGMENT_STROKE}
                strokeWidth={1}
                style={{
                  transition: 'all 300ms ease-out'
                }}
              >
                <title>{`${segment.label}\n${segment.featureCount} features`}</title>
              </rect>
              {/* Stripe overlay for terminal segments - colored stripes on gray */}
              {isTerminal && (
                <rect
                  className="sankey-vertical-bar-segment-stripes"
                  x={node.x0}
                  y={segment.y}
                  width={(node.x1 || 0) - (node.x0 || 0)}
                  height={segment.height}
                  rx={2}
                  fill={segment.label === 'Incoherent Splitting'
                    ? 'url(#terminal-stripes-fragmented)'
                    : 'url(#terminal-stripes-well-explained)'}
                  stroke="none"
                  pointerEvents="none"
                  style={{
                    transition: 'all 300ms ease-out'
                  }}
                />
              )}
            </g>
          )
        })
      ) : (
        // Render solid bar (terminal node or LLM explainer bars)
        // Use node's colorHex if available, otherwise fall back to ROOT_FILL
        layout.subNodes.length > 0 && (
          <rect
            ref={(el) => {
              // Register segment ref for flow overlay (using segmentIndex = 0 for unsegmented nodes)
              const segmentKey = `${node.id}_0`
              if (el && segmentRefs) {
                segmentRefs.current.set(segmentKey, el)
              } else if (!el && segmentRefs) {
                segmentRefs.current.delete(segmentKey)
              }
            }}
            className="sankey-vertical-bar-rect"
            x={layout.subNodes[0].x}
            y={Math.min(...layout.subNodes.map(sn => sn.y))}
            width={layout.totalWidth}
            height={Math.max(...layout.subNodes.map(sn => sn.y + sn.height)) - Math.min(...layout.subNodes.map(sn => sn.y))}
            rx={2}
            fill={node.colorHex || SANKEY_COLORS.ROOT_FILL}
            opacity={SANKEY_COLORS.NODE_OPACITY}
            stroke="none"
            strokeDasharray={isPlaceholder ? "3,3" : undefined}
          />
        )
      )}

      {/* Selection border - either on specific segment or entire bar */}
      {isSelected && (() => {
        // V2: If a specific segment is selected for this node, highlight only that segment
        // Exception: stage3_segment always shows entire bar selection (whole node selection for Stage 3)
        const isStage3WholeNode = node.id === 'stage3_segment'
        if (!isStage3WholeNode && selectedSegment && selectedSegment.nodeId === node.id && stageSegments.length > 0) {
          const segment = stageSegments[selectedSegment.segmentIndex]
          if (segment) {
            return (
              <rect
                x={(node.x0 || 0) - 2}
                y={segment.y - 2}
                width={((node.x1 || 0) - (node.x0 || 0)) + 4}
                height={segment.height + 4}
                rx={2}
                fill="none"
                stroke={SANKEY_COLORS.SELECTION_BORDER}
                strokeWidth={3}
                pointerEvents="none"
                style={{
                  transition: 'all 300ms ease-out'
                }}
              />
            )
          }
        }

        // Default: highlight entire bar
        if (!boundingBox) return null
        return (
          <rect
            x={boundingBox.x - 2}
            y={boundingBox.y - 2}
            width={boundingBox.width + 4}
            height={boundingBox.height + 4}
            fill="none"
            stroke={SANKEY_COLORS.SELECTION_BORDER}
            strokeWidth={4}
            rx={2}
            style={{
              pointerEvents: 'none',
              transition: `all 500ms cubic-bezier(0.4, 0.0, 0.2, 1)`
            }}
          />
        )
      })()}

      {/* Global scroll indicator */}
      {layout.scrollIndicator && layout.subNodes.length > 0 && (
        <rect
          x={layout.subNodes[0].x}
          y={layout.scrollIndicator.y}
          width={layout.totalWidth}
          height={layout.scrollIndicator.height}
          rx={2}
          fill={SANKEY_COLORS.SCROLL_INDICATOR_FILL}
          stroke={SANKEY_COLORS.SCROLL_INDICATOR_STROKE}
          strokeWidth={1}
          style={{
            pointerEvents: 'none',
            transition: `all 500ms cubic-bezier(0.4, 0.0, 0.2, 1)`
          }}
        />
      )}
    </g>
  )
}

// ==================== MAIN COMPONENT ====================
export const SankeyDiagram: React.FC<SankeyDiagramProps> = ({
  width = 800,
  height = 800,
  className = '',
  animationDuration = DEFAULT_ANIMATION.duration,
  flowDirection = 'left-to-right',
  panel = PANEL_LEFT,
  onSegmentRefsReady
}) => {
  const panelKey = panel === PANEL_LEFT ? 'leftPanel' : 'rightPanel'
  const loadingKey = panel === PANEL_LEFT ? 'sankeyLeft' : 'sankeyRight'
  const errorKey = panel === PANEL_LEFT ? 'sankeyLeft' : 'sankeyRight'

  // Get data from store - V2 SIMPLIFIED SYSTEM
  const d3Layout = useVisualizationStore(state => state[panelKey].d3Layout)
  const sankeyStructure = useVisualizationStore(state => state[panelKey].sankeyStructure)
  const filters = useVisualizationStore(state => state[panelKey].filters)
  const histogramData = useVisualizationStore(state => state[panelKey].histogramData)
  const loading = useVisualizationStore(state => state.loading[loadingKey])
  const error = useVisualizationStore(state => state.errors[errorKey])
  const tableScrollState = useVisualizationStore(state => state.tableScrollState)
  const tableSelectedNodeIds = useVisualizationStore(state => state.tableSelectedNodeIds)
  const selectedSegment = useVisualizationStore(state => state.selectedSegment)
  const featureSelectionStates = useVisualizationStore(state => state.featureSelectionStates)
  const tableData = useVisualizationStore(state => state.tableData)
  const {
    updateStageThreshold
  } = useVisualizationStore()

  // Store refs to segment rectangles for external access (e.g., flow overlays)
  const segmentRefs = React.useRef<Map<string, SVGRectElement>>(new Map())

  // Extract sorted feature IDs from table data (for vertical bar feature line ordering)
  const tableSortedFeatureIds = useMemo(() => {
    if (!tableData || !tableData.features) {
      return null
    }
    return tableData.features.map((f: any) => f.feature_id)
  }, [tableData])

  // V2 SIMPLIFIED SYSTEM: use d3Layout directly
  const data = useMemo(() => {
    if (!d3Layout || !sankeyStructure) {
      return null
    }

    // Return D3 layout in SankeyData format
    return {
      nodes: d3Layout.nodes,
      links: d3Layout.links,
      metadata: {
        total_features: d3Layout.nodes.find((n: any) => n.id === 'root')?.feature_count || 0,
        applied_filters: filters
      }
    }
  }, [d3Layout, sankeyStructure, filters])

  // Track previous data for smooth transitions
  const [displayData, setDisplayData] = useState(data)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [hoveredLinkIndex, setHoveredLinkIndex] = useState<number | null>(null)
  const [optimisticSegments, setOptimisticSegments] = useState<Record<string, any[]>>({})
  const [optimisticThresholds, setOptimisticThresholds] = useState<Record<string, number>>({})

  // Note: onSegmentRefsReady notification is done after layout calculation below

  // Resize observer hook with minimal debounce for responsiveness
  const containerElementRef = React.useRef<HTMLDivElement | null>(null)
  // useResizeObserver now returns hasMeasured which is true only after the async state update completes
  const { ref: containerRef, size: containerSize, hasMeasured } = useResizeObserver<HTMLDivElement>({
    defaultWidth: width,
    defaultHeight: height,
    debounceMs: 16,  // ~60fps for smooth resizing
    debugId: panel
  })

  // Combined ref callback to support both resize observer and direct access
  const setContainerRef = React.useCallback((node: HTMLDivElement | null) => {
    containerElementRef.current = node
    containerRef(node)
  }, [containerRef])

  // Update display data when loading completes
  React.useEffect(() => {
    if (!loading && data) {
      setDisplayData(data)
    }
  }, [data, loading])

  // Calculate layout with memoization
  const { layout, validationErrors } = useMemo(() => {
    const errors = validateDimensions(containerSize.width, containerSize.height)

    if (displayData) {
      errors.push(...validateSankeyData(displayData))
    }

    if (errors.length > 0 || !displayData) {
      return { layout: null, validationErrors: errors }
    }

    try {
      // Use different margins for right panel
      const margin = flowDirection === 'right-to-left' ? RIGHT_SANKEY_MARGIN : undefined
      let calculatedLayout = calculateSankeyLayout(displayData, containerSize.width, containerSize.height, margin)

      if (flowDirection === 'right-to-left' && calculatedLayout) {
        calculatedLayout = applyRightToLeftTransform(calculatedLayout, containerSize.width)
      }

      return { layout: calculatedLayout, validationErrors: [] }
    } catch (error) {
      console.error('Sankey layout calculation failed:', error)
      return {
        layout: null,
        validationErrors: [`Layout error: ${error instanceof Error ? error.message : 'Unknown error'}`]
      }
    }
  }, [displayData, containerSize.width, containerSize.height, flowDirection])

  // Notify parent when segment refs are ready
  // Must run AFTER:
  // 1. Container has been measured (hasMeasured flag)
  // 2. Layout has been calculated
  // 3. CSS transitions complete (segments animate with 300ms transition)
  React.useEffect(() => {
    if (!hasMeasured) return

    if (onSegmentRefsReady && segmentRefs.current.size > 0 && layout) {
      // Wait for CSS transition to complete (300ms) plus a small buffer
      // The segment rects have `transition: 'all 300ms ease-out'`
      // If we read getBoundingClientRect() during animation, we get mid-transition positions
      const TRANSITION_DURATION = 350

      const timeoutId = setTimeout(() => {
        requestAnimationFrame(() => {
          if (segmentRefs.current.size > 0) {
            onSegmentRefsReady(new Map(segmentRefs.current))
          }
        })
      }, TRANSITION_DURATION)

      return () => clearTimeout(timeoutId)
    }
  }, [onSegmentRefsReady, displayData, layout, containerSize.width, containerSize.height, panel, hasMeasured])

  // Scroll indicator is now shown only on selected nodes (removed winner-takes-all logic)
  // This prevents the indicator from jumping around when thresholds change

  // Stage labels removed - metric labels now shown on links

  const handleThresholdUpdate = useCallback((nodeId: string, newThreshold: number) => {

    // V2: Determine which stage this node belongs to
    // Note: stage3_segment uses cause categories, not threshold-based segmentation
    if (nodeId === 'stage1_segment') {
      updateStageThreshold(1, newThreshold, panel)
    } else if (nodeId === 'stage2_segment') {
      updateStageThreshold(2, newThreshold, panel)
    }
  }, [updateStageThreshold, panel])

  // Render
  if (error) {
    return <ErrorMessage message={error} />
  }

  if (validationErrors.length > 0) {
    return (
      <div>
        {validationErrors.map((err, i) => (
          <ErrorMessage key={i} message={err} />
        ))}
      </div>
    )
  }

  if (!displayData && !loading) {
    return (
      <div className={`sankey-diagram ${className}`}>
        <div className="sankey-diagram__empty">
          <div className="sankey-diagram__empty-icon">📊</div>
          <div className="sankey-diagram__empty-title">No Data Available</div>
          <div className="sankey-diagram__empty-description">
            Select filters to generate the Sankey diagram
          </div>
        </div>
      </div>
    )
  }

  if (!layout || !displayData) {
    return null
  }

  // Get tag color and name for header badge based on current stage
  const currentStage = sankeyStructure?.currentStage || 1
  let tagCategory, tagName
  if (currentStage >= 2) {
    tagCategory = TAG_CATEGORY_QUALITY
    tagName = 'Well-Explained'
  } else {
    tagCategory = TAG_CATEGORY_FEATURE_SPLITTING
    tagName = 'Incoherent Splitting'
  }
  const tagColor = getTagColor(tagCategory, tagName) || (currentStage >= 2 ? SANKEY_COLORS.FALLBACK_TAG_STAGE2 : SANKEY_COLORS.FALLBACK_TAG_STAGE1)

  // Stage 4 shows "Overview" title only, Stage 3 shows "Filter" without instruction, Stages 1-2 show "Filter" with instructions
  const isStage4 = currentStage === 4
  const isStage3 = currentStage === 3

  return (
    <div className={`sankey-diagram ${className}`}>
      <div className="view-header">
        {isStage4 ? (
          <span className="view-title">Overview</span>
        ) : isStage3 ? (
          <>
            <span className="view-title">Overview</span>
            <span className="view-description">
              All{' '}
              <span
                className="view-tag-badge"
                style={{ backgroundColor: getTagColor(TAG_CATEGORY_QUALITY, 'Need Revision') || '' }}
              >
                Need Revision
              </span>
              {' '}features are passed to the Failure Attribution stage
            </span>
          </>
        ) : (
          <>
            <span className="view-title">Overview</span>
            <span className="view-description">
              Drag the{' '}
              <svg
                className="view-threshold-icon"
                width="24"
                height="16"
                viewBox="0 0 24 16"
                style={{ verticalAlign: 'middle', marginRight: '0px' }}
              >
                <rect
                  x="1"
                  y="1"
                  width="22"
                  height="14"
                  rx="3"
                  fill={SANKEY_COLORS.THRESHOLD_ICON_FILL}
                  stroke={SANKEY_COLORS.THRESHOLD_ICON_STROKE}
                  strokeWidth="1.5"
                />
                <line x1="6" y1="5" x2="18" y2="5" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
                <line x1="6" y1="8" x2="18" y2="8" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
                <line x1="6" y1="11" x2="18" y2="11" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
              </svg>
              {' '}to set a threshold for potential{' '}
              <span
                className="view-tag-badge"
                style={{ backgroundColor: tagColor }}
              >
                {tagName}
              </span>
              {' '}features
            </span>
          </>
        )}
      </div>
      <div
        ref={setContainerRef}
        className="sankey-diagram__container"
        style={{ width: '100%', height: '100%', position: 'relative' }}
      >
        {/* Background SVG layer: Links only (below flow overlay) */}
        <svg width={containerSize.width} height={containerSize.height} className="sankey-diagram__svg sankey-diagram__svg--background">
          <rect width={containerSize.width} height={containerSize.height} fill={SANKEY_COLORS.BACKGROUND} />
          <g transform={`translate(${layout.margin.left},${layout.margin.top})`}>
            {/* Links */}
            <g className="sankey-diagram__links">
              {layout.links.map((link, index) => (
                <SankeyLink
                  key={`link-${index}`}
                  link={link}
                  onMouseEnter={() => setHoveredLinkIndex(index)}
                  onMouseLeave={() => setHoveredLinkIndex(null)}
                  isHovered={hoveredLinkIndex === index}
                />
              ))}
            </g>
          </g>
        </svg>

        {/* Foreground SVG layer: Nodes, histograms, labels (above flow overlay) */}
        <svg width={containerSize.width} height={containerSize.height} className="sankey-diagram__svg sankey-diagram__svg--foreground">
          <defs>
            {/* Stripe patterns for terminal segments - colored stripes on gray background */}
            {/* Uses STRIPE_PATTERN constants for unified styling */}
            {/* SVG patternTransform uses negative rotation to match CSS gradient visually */}
            {/* Pattern for Incoherent Splitting (Stage 1 terminal) */}
            <pattern
              id="terminal-stripes-fragmented"
              patternUnits="userSpaceOnUse"
              width={STRIPE_PATTERN.width}
              height={STRIPE_PATTERN.height}
              patternTransform={`rotate(${-STRIPE_PATTERN.rotation})`}
            >
              <rect
                width={STRIPE_PATTERN.stripeWidth}
                height={STRIPE_PATTERN.height}
                fill={addOpacityToHex(getTagColor(TAG_CATEGORY_FEATURE_SPLITTING, 'Incoherent Splitting') || '#F0E442', STRIPE_PATTERN.opacity)}
              />
            </pattern>
            {/* Pattern for Well-Explained (Stage 2 terminal) */}
            <pattern
              id="terminal-stripes-well-explained"
              patternUnits="userSpaceOnUse"
              width={STRIPE_PATTERN.width}
              height={STRIPE_PATTERN.height}
              patternTransform={`rotate(${-STRIPE_PATTERN.rotation})`}
            >
              <rect
                width={STRIPE_PATTERN.stripeWidth}
                height={STRIPE_PATTERN.height}
                fill={addOpacityToHex(getTagColor(TAG_CATEGORY_QUALITY, 'Well-Explained') || '#009E73', STRIPE_PATTERN.opacity)}
              />
            </pattern>
            {/* Generic pattern for SankeyOverlay (unsure gray stripes on transparent) */}
            <pattern
              id="terminal-stripes"
              patternUnits="userSpaceOnUse"
              width={STRIPE_PATTERN.width}
              height={STRIPE_PATTERN.height}
              patternTransform={`rotate(${-STRIPE_PATTERN.rotation})`}
            >
              <rect
                width={STRIPE_PATTERN.stripeWidth}
                height={STRIPE_PATTERN.height}
                fill={UNSURE_GRAY}
                opacity={STRIPE_PATTERN.opacity}
              />
            </pattern>
          </defs>

          <g transform={`translate(${layout.margin.left},${layout.margin.top})`}>
            {/* Nodes */}
            <g className="sankey-diagram__nodes">
              {(() => {
                return layout.nodes.map((node) => {
                  const isSelected = panel === PANEL_LEFT && tableSelectedNodeIds.includes(node.id)

                  // Check if this is a vertical bar node
                  if (node.node_type === 'vertical_bar') {
                    // Only show scroll indicator on selected nodes (not winner-takes-all)
                    // This prevents jumping when thresholds change
                    const shouldShowIndicator = isSelected

                    return (
                      <g key={node.id}>
                        <VerticalBarSankeyNode
                          node={node}
                          scrollState={shouldShowIndicator ? tableScrollState : null}
                          onMouseEnter={() => setHoveredNodeId(node.id)}
                          onMouseLeave={() => setHoveredNodeId(null)}
                          isSelected={isSelected}
                          isHovered={hoveredNodeId === node.id}
                          featureSelectionStates={featureSelectionStates}
                          tableSortedFeatureIds={tableSortedFeatureIds || undefined}
                          sankeyStructure={sankeyStructure}
                          selectedSegment={selectedSegment}
                          optimisticSegments={optimisticSegments[node.id || '']}
                          segmentRefs={segmentRefs}
                        />
                      </g>
                    )
                  }

                  // Otherwise render standard node
                  return (
                    <SankeyNode
                      key={node.id}
                      node={node}
                      isSelected={isSelected}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                    />
                  )
                })
              })()}
            </g>

            {/* Sankey Overlay - histograms and threshold sliders (V2) */}
            <SankeyOverlay
              layout={layout}
              histogramData={histogramData}
              animationDuration={animationDuration}
              sankeyStructure={sankeyStructure}
              onThresholdUpdate={handleThresholdUpdate}
              tableData={tableData}
              onOptimisticSegmentsChange={setOptimisticSegments}
              onOptimisticThresholdsChange={setOptimisticThresholds}
            />

            {/* Node Labels - rendered after histograms to appear in front */}
            <g className="sankey-diagram__node-labels">
              {(() => {
                // Calculate maxStage once for label font sizing
                const maxStage = Math.max(...layout.nodes.map((n: any) => n.stage))

                return layout.nodes.map((node) => {
                const isRightToLeft = flowDirection === 'right-to-left'

                // Check if this is a vertical bar node
                if (node.node_type === 'vertical_bar') {
                  // Skip placeholder nodes
                  if (node.id === 'placeholder_vertical_bar') return null

                  const textAnchor = isRightToLeft ? 'start' : 'end'
                  const isHovered = hoveredNodeId === node.id

                  // Get segments for this node (with optimistic preview support)
                  const structureNode = sankeyStructure?.nodes.find((n: any) => n.id === node.id)
                  const segments = structureNode?.type === 'segment'
                    ? (optimisticSegments[node.id || ''] || structureNode.segments || [])
                    : []

                  // Render labels for each segment
                  if (segments.length > 0) {
                    return (
                      <g key={`label-${node.id}`}>
                        {segments.map((segment: any, segmentIndex: number) => {
                          // Calculate segment position
                          const segmentY = (node.y0 || 0) + segment.yPosition * ((node.y1 || 0) - (node.y0 || 0))
                          const segmentHeight = segment.height * ((node.y1 || 0) - (node.y0 || 0))
                          const segmentCenterY = segmentY + segmentHeight / 2

                          // Prepare label lines (tag name + metric comparison + feature count)
                          // Only segment nodes have metric and threshold
                          const metric = structureNode?.type === 'segment' ? structureNode.metric : null
                          // Use optimistic threshold during drag, otherwise use committed threshold
                          const committedThreshold = structureNode?.type === 'segment' ? structureNode.threshold : null
                          const threshold = optimisticThresholds[node.id || ''] ?? committedThreshold
                          const comparison = segmentIndex === 0 ? '<' : '≥'
                          // Use display name from constants, falling back to formatted metric name
                          const metricDisplay = metric ? (METRIC_DISPLAY_NAMES[metric] ?? metric.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())) : ''

                          // Add "?" suffix for terminal segments (with stripe pattern) to show unsure status
                          const displayTagName = isTerminalSegment(segment.tagName)
                            ? `${segment.tagName}?`
                            : segment.tagName

                          // Terminal segments from previous stages get smaller fonts
                          // Use node depth to determine if this is a previous stage (not tag names, since Stage 3 reuses tag names)
                          const nodeDepth = structureNode?.depth ?? 0
                          const isPreviousStageSegment = nodeDepth < maxStage

                          // Check if user is dragging threshold for this node AND this is the selected segment
                          const isDraggingThreshold = optimisticThresholds[node.id || ''] !== undefined
                          const isSelectedSegment = selectedSegment?.nodeId === node.id && selectedSegment?.segmentIndex === segmentIndex
                          const shouldEnlargeLabel = isDraggingThreshold && isSelectedSegment

                          const labelLines = [
                            displayTagName,
                            metricDisplay && threshold !== null ? `${metricDisplay} ${comparison} ${threshold.toFixed(2)}` : '',
                            `(${segment.featureCount.toLocaleString()})`
                          ].filter(line => line !== '') // Remove empty metric line if no metric

                          // Calculate vertical offset to center label group
                          // Use larger line height for selected segment during drag
                          const lineHeight = shouldEnlargeLabel ? 20 : 16
                          const totalHeight = labelLines.length * lineHeight
                          const verticalOffset = -totalHeight / 2 + lineHeight / 2

                          // Calculate font sizes - bigger for selected segment during drag
                          const getBaseFontSize = (lineIndex: number) => {
                            if (isPreviousStageSegment) {
                              return lineIndex === 0 ? 13 : 10
                            }
                            if (shouldEnlargeLabel) {
                              return lineIndex === 0 ? 20 : 14  // Bigger for selected segment
                            }
                            return lineIndex === 0 ? 16 : 12
                          }

                          // Increase gap for selected/enlarged labels to prevent overlap with segment
                          // Check both segment-level selection (Stage 1/2) and node-level selection (Stage 3)
                          const isNodeSelected = tableSelectedNodeIds.includes(node.id || '')
                          const labelGap = (isNodeSelected || isSelectedSegment || shouldEnlargeLabel) ? 6 : 4
                          const segmentLabelX = isRightToLeft && node.x1 !== undefined ? node.x1 + labelGap : (node.x0 !== undefined ? node.x0 - labelGap : 0)

                          return (
                            <g key={`segment-label-${segmentIndex}`}>
                              {labelLines.map((line: string, lineIndex: number) => (
                                <g key={lineIndex}>
                                  <OutlinedLabel
                                    x={segmentLabelX}
                                    y={segmentCenterY + verticalOffset + (lineIndex * lineHeight)}
                                    text={line}
                                    fontSize={getBaseFontSize(lineIndex)}
                                    textAnchor={textAnchor}
                                    isHovered={isHovered}
                                  />
                                </g>
                              ))}
                            </g>
                          )
                        })}
                      </g>
                    )
                  }

                  // Fallback: if no segments, render simple label
                  // For stage3_segment with no segments yet, show "Unsure" as initial state
                  const fallbackIsNodeSelected = tableSelectedNodeIds.includes(node.id || '')
                  const fallbackGap = fallbackIsNodeSelected ? 6 : 4
                  const fallbackLabelX = isRightToLeft ? node.x1! + fallbackGap : node.x0! - fallbackGap
                  const fallbackTextAnchor = isRightToLeft ? 'start' : 'end'
                  const fallbackIsHovered = hoveredNodeId === node.id
                  const fallbackNodeCenterY = ((node.y0 ?? 0) + (node.y1 ?? 0)) / 2

                  // For stage3_segment without segments, show "Unsure" as fallback
                  const isStage3SegmentFallback = node.id === 'stage3_segment' && structureNode?.type === 'segment'
                  const fallbackDisplayName = isStage3SegmentFallback ? 'Unsure' : node.name
                  const fallbackNameLines = fallbackDisplayName.split('\n')
                  const fallbackAllLines = [...fallbackNameLines, `(${node.feature_count.toLocaleString()})`]

                  // Check if this is a previous stage node using depth
                  // For stage3_segment fallback, it's current stage (not previous)
                  const fallbackNodeDepth = structureNode?.depth ?? node.stage ?? 0
                  const fallbackIsPreviousStage = !isStage3SegmentFallback && fallbackNodeDepth < maxStage

                  const fallbackLineHeight = 16
                  const fallbackTotalHeight = fallbackAllLines.length * fallbackLineHeight
                  const fallbackVerticalOffset = -fallbackTotalHeight / 2 + fallbackLineHeight / 2

                  return (
                    <g key={`label-${node.id}`}>
                      {fallbackAllLines.map((line: string, lineIndex: number) => (
                        <g key={lineIndex}>
                          <OutlinedLabel
                            x={fallbackLabelX}
                            y={fallbackNodeCenterY + fallbackVerticalOffset + (lineIndex * fallbackLineHeight)}
                            text={line}
                            fontSize={fallbackIsPreviousStage
                              ? (lineIndex === fallbackAllLines.length - 1 ? 10 : 13)
                              : (lineIndex === fallbackAllLines.length - 1 ? 12 : 16)}
                            textAnchor={fallbackTextAnchor}
                            isHovered={fallbackIsHovered}
                          />
                        </g>
                      ))}
                    </g>
                  )
                }

                // Regular nodes
                // Check if this is root node with/without children
                let labelX: number
                let textAnchor: 'start' | 'end' | 'middle'
                let showLabel = true

                // V2: Check if root has children in sankeyStructure
                if (node.id === 'root' && sankeyStructure) {
                  const hasChildren = sankeyStructure.links.some((l: any) => l.source === 'root')
                  if (!hasChildren) {
                    labelX = node.x1! + 4
                    textAnchor = 'start'
                  } else {
                    showLabel = false
                    labelX = node.x0! - 4
                    textAnchor = 'end'
                  }
                } else {
                  labelX = isRightToLeft ? node.x1! + 4 : node.x0! - 4
                  textAnchor = isRightToLeft ? 'start' : 'end'
                }

                if (!showLabel) return null

                const isHovered = hoveredNodeId === node.id

                // Split name into lines and add feature count on separate line
                const nameLines = node.name.split('\n')
                const allLines = [...nameLines, `(${node.feature_count.toLocaleString()})`]

                // Check if this is a previous stage terminal node
                // Stage 1 terminals (Incoherent Splitting, Coherent Separation) → smaller at Stage 2+
                // Stage 2 terminals (Well-Explained, Need Revision) → smaller at Stage 3+
                const regularIsStage1Terminal = node.name.includes('Incoherent Splitting') || node.name.includes('Coherent Separation')
                const regularIsStage2Terminal = node.name.includes('Well-Explained') || node.name.includes('Need Revision')
                const regularIsPreviousStageTerminal =
                  (regularIsStage1Terminal && maxStage >= 2) ||
                  (regularIsStage2Terminal && maxStage >= 3)

                // Calculate vertical offset to center entire label group
                const lineHeight = 16
                const nodeCenterY = ((node.y0 ?? 0) + (node.y1 ?? 0)) / 2

                return (
                  <g key={`label-${node.id}`}>
                    {allLines.map((line, index) => (
                      <g key={index}>
                        <OutlinedLabel
                          x={labelX}
                          y={nodeCenterY + lineHeight / 2 + (index * lineHeight)}
                          text={line}
                          fontSize={regularIsPreviousStageTerminal ? (index === 0 ? 13 : 10) : (index === 0 ? 16 : 12)}
                          textAnchor={textAnchor}
                          isHovered={isHovered}
                          transition="all 500ms cubic-bezier(0.4, 0.0, 0.2, 1)"
                        />
                      </g>
                    ))}
                  </g>
                )
              })
              })()}
            </g>
          </g>
        </svg>
      </div>
    </div>
  )
}

export default SankeyDiagram