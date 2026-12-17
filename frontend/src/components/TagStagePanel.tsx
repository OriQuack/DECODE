import React, { useMemo } from 'react';
import {
  getTagCategoriesInOrder,
  getTagColor,
} from '../lib/tag-system';
import { type TagCategoryConfig, TAG_CATEGORY_SUMMARY } from '../lib/constants';
import { useVisualizationStore } from '../store/index';
import '../styles/TagStagePanel.css';

interface TagCategoryPanelProps {
  selectedCategory?: string | null;
  onCategoryClick?: (categoryId: string) => void;
}

interface TagNode {
  id: string;
  categoryId: string;
  tag: string;
  color: string;
  count: number;
  stageOrder: number;
}

/** Flow annotations for all stages: suffix for flow indicators */
const FLOW_ANNOTATIONS: Record<string, { suffix?: string }> = {
  'Coherent Separation':          { suffix: 'To next stage →' },
  'Need Revision':         { suffix: 'To next stage →' },
};

const TagCategoryPanel: React.FC<TagCategoryPanelProps> = ({
  selectedCategory,
  onCategoryClick
}) => {
  // Get all stages in order
  // The summary stage is shown in the Sankey after export, not as a tab
  const stages = useMemo(() => getTagCategoriesInOrder().filter(s => s.id !== TAG_CATEGORY_SUMMARY), []);

  // Get store getters for consistent counts with SelectionBar
  const getFeatureSplittingCounts = useVisualizationStore(state => state.getFeatureSplittingCounts);
  const getQualityCounts = useVisualizationStore(state => state.getQualityCounts);
  const getCauseCounts = useVisualizationStore(state => state.getCauseCounts);

  // Subscribe to selection states to trigger re-render when tagging changes
  const pairSelectionStates = useVisualizationStore(state => state.pairSelectionStates);
  const featureSelectionStates = useVisualizationStore(state => state.featureSelectionStates);
  const causeSelectionStates = useVisualizationStore(state => state.causeSelectionStates);

  // Get sankeyStructure for threshold-filtered counts (auto-considered features)
  const sankeyStructure = useVisualizationStore(state => state.leftPanel.sankeyStructure);

  // Check if threshold preview is active
  const thresholdVisualization = useVisualizationStore(state => state.thresholdVisualization);
  const isPreviewActive = thresholdVisualization?.visible ?? false;

  // Helper: Get node feature count from sankeyStructure
  const getNodeFeatureCount = (nodeId: string): number => {
    if (!sankeyStructure?.nodes) return 0;
    const node = sankeyStructure.nodes.find((n: any) => n.id === nodeId);
    return node?.featureCount || 0;
  };

  // Helper: Get segment counts from sankeyStructure for a stage
  const getSegmentCounts = (stageNodeId: string): Record<string, number> => {
    if (!sankeyStructure?.nodes) return {};

    const segmentNode = sankeyStructure.nodes.find(n => n.id === stageNodeId);
    if (!segmentNode || segmentNode.type !== 'segment') return {};

    const counts: Record<string, number> = {};
    for (const seg of segmentNode.segments) {
      counts[seg.tagName] = seg.featureCount || 0;
    }
    return counts;
  };

  /**
   * Calculate tag counts with hierarchical structure:
   * - Below threshold (continuation tag) = explicitly tagged + ALL features in segment (auto-considered)
   * - Above threshold (terminal tag) = ONLY explicitly tagged
   */
  const getTagCounts = (category: TagCategoryConfig): Record<string, number> => {
    if (category.id === 'feature_splitting') {
      const fsCounts = getFeatureSplittingCounts();
      const segmentCounts = getSegmentCounts('stage1_segment');
      const hasSegments = Object.keys(segmentCounts).length > 0;

      if (hasSegments) {
        // Stage 1 active: Coherent Separation segment (below threshold) is auto-considered
        return {
          'Incoherent Splitting': fsCounts.fragmented,
          'Coherent Separation': fsCounts.coherentSeparation + (segmentCounts['Coherent Separation'] || 0)
        };
      } else {
        // Stage 2+: stage 1 completed, use fixed node counts only
        // Don't add fsCounts because when revisiting Stage 1, getSelectedNodeFeatures()
        // returns restored feature IDs, causing double-counting
        return {
          'Incoherent Splitting': getNodeFeatureCount('fragmented_terminal'),
          'Coherent Separation': getNodeFeatureCount('coherent_separation')
        };
      }
    }

    if (category.id === 'quality') {
      const qCounts = getQualityCounts();
      const segmentCounts = getSegmentCounts('stage2_segment');
      const hasSegments = Object.keys(segmentCounts).length > 0;

      if (hasSegments) {
        // Stage 2 active: Need Revision segment (below threshold) is auto-considered
        return {
          'Well-Explained': qCounts.wellExplained,
          'Need Revision': qCounts.needRevision + (segmentCounts['Need Revision'] || 0)
        };
      } else {
        // Stage 3+: stage 2 completed, use fixed node counts only
        // Don't add qCounts because getSelectedNodeFeatures() returns current stage's features (need_revision),
        // not Stage 2's features, causing double-counting of features that have 'rejected' state
        return {
          'Well-Explained': getNodeFeatureCount('well_explained_terminal'),
          'Need Revision': getNodeFeatureCount('need_revision')
        };
      }
    }

    if (category.id === 'cause') {
      // Use cause counts from causeSelectionStates for all cause categories
      const cCounts = getCauseCounts();
      return {
        'Missed Syntax': cCounts.missedNgram,
        'Missed Context': cCounts.missedContext,
        'Noisy Activation': cCounts.noisyActivation,
        'Well-Explained': cCounts.wellExplained
      };
    }

    // Stage 4 (summary) or unknown: return empty counts
    const counts: Record<string, number> = {};
    category.tags.forEach((tag) => {
      counts[tag] = 0;
    });
    return counts;
  };

  // Check if a stage is completed (comes before selected stage)
  const isStageCompleted = (stageOrder: number): boolean => {
    if (!selectedCategory) return false;
    const selectedStage = stages.find(s => s.id === selectedCategory);
    return selectedStage ? stageOrder < selectedStage.stageOrder : false;
  };

  // Check if a stage is in the future (comes after selected stage, not yet clicked)
  const isStageFuture = (stageOrder: number): boolean => {
    if (!selectedCategory) return true; // All stages are future if none selected
    const selectedStage = stages.find(s => s.id === selectedCategory);
    return selectedStage ? stageOrder > selectedStage.stageOrder : true;
  };

  // Compute tag counts for ALL stages with hierarchical structure
  const allTagCounts = useMemo(() => {
    const counts: Record<string, Record<string, number>> = {};
    for (const stage of stages) {
      counts[stage.id] = getTagCounts(stage);
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages, getFeatureSplittingCounts, getQualityCounts, getCauseCounts, pairSelectionStates, featureSelectionStates, causeSelectionStates, sankeyStructure]);

  // Compute tag nodes for each stage
  const nodesByStage = useMemo(() => {
    const grouped: Record<number, TagNode[]> = { 1: [], 2: [], 3: [], 4: [] };

    for (const stage of stages) {
      const counts = allTagCounts[stage.id] || {};

      stage.tags.forEach((tag) => {
        // Skip "Well-Explained" in cause category (stage 3)
        if (stage.id === 'cause' && tag === 'Well-Explained') return;

        grouped[stage.stageOrder]?.push({
          id: `${stage.id}:${tag}`,
          categoryId: stage.id,
          tag,
          color: getTagColor(stage.id, tag) || '#94a3b8',
          count: counts[tag] || 0,
          stageOrder: stage.stageOrder,
        });
      });
    }
    return grouped;
  }, [stages, allTagCounts]);

  // Get activateCategoryTable action from store
  const activateCategoryTable = useVisualizationStore(state => state.activateCategoryTable);
  const demoMode = useVisualizationStore(state => state.demoMode);

  // Handle stage click
  const handleStageClick = (categoryId: string) => {
    // Disable clicking when threshold preview is active or demo mode is off
    if (isPreviewActive || !demoMode) return;

    // Activate the category table (this will also set the selected node)
    activateCategoryTable(categoryId);

    // Also notify parent component if callback provided
    if (onCategoryClick) {
      onCategoryClick(categoryId);
    }
  };

  return (
    <div className={`tag-category-panel${!demoMode ? ' tag-category-panel--no-demo' : ''}`}>
      {/* Main content: Stage tabs with inline tags */}
      <div className="tag-category-panel__main-content">
        {stages.map((stage) => {
          const isActive = selectedCategory === stage.id;
          const isCompleted = isStageCompleted(stage.stageOrder);
          const isFuture = isStageFuture(stage.stageOrder);
          const stageTags = nodesByStage[stage.stageOrder] || [];

          return (
              <button
                key={stage.id}
                className={`stage-tab ${
                  isActive ? 'stage-tab--active' : ''
                } ${
                  isCompleted ? 'stage-tab--completed' : ''
                } ${
                  isFuture ? 'stage-tab--future' : ''
                } ${
                  isPreviewActive ? 'stage-tab--disabled' : ''
                }`}
                onClick={() => handleStageClick(stage.id)}
                disabled={isPreviewActive}
                title={isPreviewActive ? "Close threshold preview to switch stages" : stage.description}
              >
                <div className="stage-tab__info">
                  <div className="stage-tab__header">
                    <div className="stage-tab__number" data-stage-number={stage.stageOrder}>
                      {isCompleted ? '✓' : stage.stageOrder}
                    </div>
                    <div className="stage-tab__label">{stage.label}</div>
                  </div>
                  {stage.instruction && (
                    <span className="stage-tab__instruction">{stage.instruction}</span>
                  )}
                </div>
                {stageTags.length > 0 && (
                  <div className="stage-tab__tags">
                    {stageTags.map((node) => {
                      const annotation = FLOW_ANNOTATIONS[node.tag];
                      return (
                        <div key={node.id} className={`stage-tag-row${annotation?.suffix ? ' stage-tag-row--flow' : ''}`}>
                          <div
                            data-node-id={node.id}
                            className="stage-tag-badge"
                            style={{ backgroundColor: node.color, borderColor: node.color }}
                            title={`${node.tag}: ${node.count.toLocaleString()} features`}
                          >
                            <span className="stage-tag-badge__label">{node.tag}</span>
                            <span className="stage-tag-badge__count">{node.count.toLocaleString()}</span>
                          </div>
                          {annotation?.suffix && (
                            <span className="stage-tag-row__suffix">{annotation.suffix}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </button>
          );
        })}
      </div>
    </div>
  );
};

export default TagCategoryPanel;
