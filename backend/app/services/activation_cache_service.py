"""
Activation Cache Service - Pre-computed MessagePack cache for fast activation data loading.

This service pre-computes all activation data at startup, serializes it to MessagePack,
and compresses with gzip. This reduces loading time from ~100s to ~15-25s.

Uses the pre-computed best n-gram fields in activation_display.
No longer requires pattern_utils.py.
"""

import gzip
import logging
import time
from typing import Optional

import msgpack

from .data_files import CACHE_DIR, dataset_exists, dataset_mtime, dataset_path, dataset_schema, read_dataset

logger = logging.getLogger(__name__)


class ActivationCacheService:
    """
    Pre-computed cache for all activation examples.

    At startup, loads all features from activation_display.parquet,
    serializes to MessagePack, compresses with gzip, and stores in memory.
    """

    def __init__(self, highlight_service=None):
        self.highlight_service = highlight_service

        # Pre-computed cache (msgpack + gzip compressed)
        self._cache: Optional[bytes] = None
        self._feature_count: int = 0
        self._cache_size_bytes: int = 0
        self._ready = False

    def _get_source_max_mtime(self) -> float:
        """Get the max mtime of all source files that affect the cache blob."""
        # Highlights affect the injected highlight data, so they count as a source too
        return max(dataset_mtime("activation_display"), dataset_mtime("activation_highlights"))

    async def initialize(self):
        """
        Initialize cache by loading all activation data from parquet,
        serializing to MessagePack, and compressing with gzip.

        Uses a disk cache to avoid recomputing on subsequent startups.
        The cache is invalidated when source parquet files change.

        Called at application startup.
        """
        start_time = time.time()

        if not dataset_exists("activation_display"):
            logger.warning(f"Activation display data not found: {dataset_path('activation_display')}")
            return

        # Try loading from disk cache
        cache_dir = CACHE_DIR
        cache_dir.mkdir(parents=True, exist_ok=True)
        cache_path = cache_dir / "activation_cache.blob"
        source_mtime = self._get_source_max_mtime()

        if cache_path.exists() and cache_path.stat().st_mtime >= source_mtime:
            try:
                self._cache = cache_path.read_bytes()
                self._cache_size_bytes = len(self._cache)
                # Count features from the blob header isn't practical, use a metadata file
                meta_path = cache_path.with_suffix(".meta")
                if meta_path.exists():
                    import json
                    meta = json.loads(meta_path.read_text())
                    self._feature_count = meta.get("feature_count", 0)
                self._ready = True
                logger.info(
                    f"[ActivationCacheService] ✅ Loaded from disk cache: "
                    f"{self._feature_count} features, {self._cache_size_bytes / 1024 / 1024:.2f} MB "
                    f"in {time.time() - start_time:.2f}s"
                )
                return
            except Exception as e:
                logger.warning(f"[ActivationCacheService] Failed to load disk cache, recomputing: {e}")

        try:
            logger.info(f"[ActivationCacheService] Loading activation data from {dataset_path('activation_display')}")

            # Load all features from parquet
            # pattern_type is pre-computed in parquet
            # First check which columns exist (backward compatibility)
            # Load only the columns we need (all pre-computed)
            all_columns = dataset_schema("activation_display")
            columns_to_load = [
                "feature_id",
                "quantile_examples",
                "semantic_similarity",
                "pattern_type",  # Pre-computed
                "best_ngram_type",  # Pre-computed
                "best_ngram_text",  # Pre-computed
                "best_ngram_size",  # Pre-computed
            ]

            # Filter to only columns that exist (backward compatibility)
            columns_to_load = [c for c in columns_to_load if c in all_columns]

            df = read_dataset("activation_display", columns=columns_to_load)

            load_time = time.time() - start_time
            logger.info(f"[ActivationCacheService] Loaded {len(df)} features in {load_time:.2f}s")
            logger.info(f"[ActivationCacheService] Columns loaded: {columns_to_load}")

            # Convert to dictionary format expected by frontend
            serialize_start = time.time()
            examples_dict = {}

            # ⚡ OPTIMIZATION: Use to_dicts() for faster bulk conversion
            rows = df.to_dicts()
            logger.info(f"[ActivationCacheService] Converted to dicts in {time.time() - serialize_start:.2f}s")

            process_start = time.time()
            has_best_ngram = "best_ngram_type" in columns_to_load
            logger.info(f"[ActivationCacheService] Using pre-computed best_ngram: {has_best_ngram}")

            for row in rows:
                feature_id = row["feature_id"]

                # Use pre-computed pattern_type
                pattern_type = row.get("pattern_type") or "None"

                # Use pre-computed best n-gram fields
                ngram_type = row.get("best_ngram_type")
                ngram_text = row.get("best_ngram_text")
                ngram_size = row.get("best_ngram_size") or 0

                # Compute ngram_length from ngram_text
                ngram_length = 0
                if ngram_text:
                    if ngram_type == "word":
                        ngram_length = len(ngram_text.split())
                    else:  # char
                        ngram_length = len(ngram_text)

                # quantile_examples already has ngram_positions pre-computed
                quantile_examples = row["quantile_examples"]

                # Inject per-component highlight data if available
                if self.highlight_service is not None:
                    for qe in quantile_examples:
                        data = self.highlight_service.get_scores(feature_id, qe.get("prompt_id", 0))
                        if data:
                            qe["highlights"] = data["highlights"]

                examples_dict[feature_id] = {
                    "quantile_examples": quantile_examples,
                    "semantic_similarity": row["semantic_similarity"],
                    "pattern_type": pattern_type,
                    # Pre-computed n-gram fields
                    "ngram_type": ngram_type,
                    "ngram_text": ngram_text,
                    "ngram_length": ngram_length,
                    "ngram_size": ngram_size,
                }

            logger.info(f"[ActivationCacheService] Processed {len(examples_dict)} features in {time.time() - process_start:.2f}s")
            self._feature_count = len(examples_dict)

            # Wrap in response format
            data = {"examples": examples_dict}

            serialize_time = time.time() - serialize_start
            logger.info(f"[ActivationCacheService] Converted to dict in {serialize_time:.2f}s")

            # Serialize to MessagePack
            msgpack_start = time.time()
            msgpack_data = msgpack.packb(data, use_bin_type=True)
            msgpack_size = len(msgpack_data)
            msgpack_time = time.time() - msgpack_start
            logger.info(f"[ActivationCacheService] MessagePack serialized: {msgpack_size / 1024 / 1024:.2f} MB in {msgpack_time:.2f}s")

            # Compress with gzip
            gzip_start = time.time()
            self._cache = gzip.compress(msgpack_data, compresslevel=6)
            self._cache_size_bytes = len(self._cache)
            gzip_time = time.time() - gzip_start

            compression_ratio = (1 - self._cache_size_bytes / msgpack_size) * 100
            logger.info(f"[ActivationCacheService] Gzip compressed: {self._cache_size_bytes / 1024 / 1024:.2f} MB in {gzip_time:.2f}s ({compression_ratio:.1f}% reduction)")

            self._ready = True
            total_time = time.time() - start_time
            logger.info(f"[ActivationCacheService] ✅ Cache ready: {self._feature_count} features, {self._cache_size_bytes / 1024 / 1024:.2f} MB in {total_time:.2f}s")

            # Save blob to disk for next startup
            try:
                cache_path.write_bytes(self._cache)
                import json
                meta_path = cache_path.with_suffix(".meta")
                meta_path.write_text(json.dumps({"feature_count": self._feature_count}))
                logger.info(f"[ActivationCacheService] Saved disk cache: {self._cache_size_bytes / 1024 / 1024:.2f} MB")
            except Exception as e:
                logger.warning(f"[ActivationCacheService] Failed to save disk cache: {e}")

        except Exception as e:
            logger.error(f"[ActivationCacheService] Failed to initialize cache: {e}", exc_info=True)
            self._ready = False

    def is_ready(self) -> bool:
        """Check if cache is ready."""
        return self._ready and self._cache is not None

    def get_cached_blob(self) -> Optional[bytes]:
        """
        Get the pre-computed compressed blob.

        Returns:
            Gzip-compressed MessagePack data, or None if not ready.
        """
        if not self.is_ready():
            return None
        return self._cache

    def get_stats(self) -> dict:
        """Get cache statistics."""
        return {
            "ready": self._ready,
            "feature_count": self._feature_count,
            "cache_size_mb": self._cache_size_bytes / 1024 / 1024 if self._cache_size_bytes else 0
        }


# Global singleton instance
activation_cache_service = ActivationCacheService()
