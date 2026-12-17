#!/usr/bin/env python3
"""
Start the DECODE backend server.

Usage:
    python start.py [--host HOST] [--port PORT] [--reload] [--log-level LEVEL] [--log-file PATH]

Example:
    python start.py --port 8003 --reload
"""

import argparse
import logging
import sys
from pathlib import Path

import uvicorn

# Make the `app` package importable regardless of the working directory
BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR))

from app.services.data_files import OUTPUT_DIR, dataset_exists, dataset_path  # noqa: E402

REQUIRED_DATASETS = [
    "features",
    "activation_display",
    "activation_highlights",
    "interfeature_similarity",
    "svm_feature_metrics",
    "svm_pair_metrics",
    "explanation_consensus",
]


def setup_logging(log_level: str = "info", log_file: str = None):
    """Configure root logging to stdout and, optionally, a file."""
    handlers = [logging.StreamHandler(sys.stdout)]
    if log_file:
        file_handler = logging.FileHandler(log_file, mode="a")
        file_handler.setFormatter(
            logging.Formatter("%(asctime)s - %(name)s - %(levelname)s - %(message)s")
        )
        handlers.append(file_handler)

    logging.basicConfig(
        level=getattr(logging, log_level.upper()),
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        handlers=handlers,
        force=True,
    )


def missing_data_files():
    """Return the paths of required data files that are missing."""
    missing = [dataset_path(name) for name in REQUIRED_DATASETS if not dataset_exists(name)]
    linkage = OUTPUT_DIR / "clustering_linkage.npy"
    if not linkage.exists():
        missing.append(linkage)
    return missing


def main():
    parser = argparse.ArgumentParser(description="Start the DECODE backend server")
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind to")
    parser.add_argument("--port", type=int, default=8003, help="Port to bind to")
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload for development")
    parser.add_argument("--log-level", default="info", choices=["debug", "info", "warning", "error"],
                        help="Log level")
    parser.add_argument("--log-file", type=str, help="Log file path (optional)")
    args = parser.parse_args()

    setup_logging(args.log_level, args.log_file)

    missing = missing_data_files()
    if missing:
        print("Missing data files:")
        for path in missing:
            print(f"  {path}")
        print("See the Data section of README.md.")
        sys.exit(1)

    print(f"Serving data from {OUTPUT_DIR}")
    print(f"API docs: http://{args.host}:{args.port}/docs")

    log_config = uvicorn.config.LOGGING_CONFIG
    log_config["formatters"]["default"]["fmt"] = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    log_config["formatters"]["access"]["fmt"] = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"

    uvicorn.run(
        "app.main:app",
        app_dir=str(BACKEND_DIR),
        host=args.host,
        port=args.port,
        reload=args.reload,
        reload_dirs=[str(BACKEND_DIR / "app")] if args.reload else None,
        log_level=args.log_level,
        log_config=log_config,
        access_log=True,
    )


if __name__ == "__main__":
    main()
