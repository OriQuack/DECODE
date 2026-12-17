"""Locations of the precomputed data files served by the backend.

Every dataset lives in ``data/output/`` at the repository root, either as a
single ``<name>.parquet`` file or as a ``<name>/`` directory of parquet shards
(used for files that exceed GitHub's per-file size limit). Shards are read
back in file-name order and concatenated into one table.

Set ``DECODE_DATA_DIR`` to serve data from another location.
"""

import os
from pathlib import Path
from typing import Dict, List

import polars as pl

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = Path(os.environ.get("DECODE_DATA_DIR", PROJECT_ROOT / "data"))
OUTPUT_DIR = DATA_DIR / "output"
CACHE_DIR = DATA_DIR / "cache"


def dataset_path(name: str) -> Path:
    """Return the shard directory of a dataset if it exists, else its single file."""
    shard_dir = OUTPUT_DIR / name
    return shard_dir if shard_dir.is_dir() else OUTPUT_DIR / f"{name}.parquet"


def dataset_files(name: str) -> List[Path]:
    """Return the parquet files that make up a dataset (empty if missing)."""
    path = dataset_path(name)
    if path.is_dir():
        return sorted(path.glob("*.parquet"))
    return [path] if path.exists() else []


def dataset_exists(name: str) -> bool:
    return bool(dataset_files(name))


def dataset_mtime(name: str) -> float:
    """Latest modification time across a dataset's files (0.0 if missing)."""
    return max((f.stat().st_mtime for f in dataset_files(name)), default=0.0)


def _require_files(name: str) -> List[Path]:
    files = dataset_files(name)
    if not files:
        raise FileNotFoundError(f"Required data file not found: {dataset_path(name)}")
    return files


def read_dataset(name: str, **kwargs) -> pl.DataFrame:
    """Read a whole dataset into memory; kwargs are passed to ``pl.read_parquet``."""
    frames = [pl.read_parquet(f, **kwargs) for f in _require_files(name)]
    return frames[0] if len(frames) == 1 else pl.concat(frames)


def scan_dataset(name: str) -> pl.LazyFrame:
    """Lazily scan a dataset."""
    frames = [pl.scan_parquet(f) for f in _require_files(name)]
    return frames[0] if len(frames) == 1 else pl.concat(frames)


def dataset_schema(name: str) -> Dict[str, pl.DataType]:
    """Column schema of a dataset (all shards share one schema)."""
    return pl.read_parquet_schema(_require_files(name)[0])
