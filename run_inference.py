"""
Main entry point for batch inference.

Steps:

Load secrets/.env (CONFIG_PATH, INFERENCE_CONFIG_PATH, IDaaS creds).
Delegate to src.inference_runner.run().

Usage:
python run_inference.py
"""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

from src.inference_runner import run

def main() -> int:
    env_path = Path(__file__).parent / "secrets" / ".env"
    load_dotenv(dotenv_path=env_path)

    # Fail fast with a clear message if the .env is missing keys.
    missing = [v for v in ("CONFIG_PATH", "CIBIS_CONSUMER_INTEGRATION_ID",
                           "CIBIS_CONSUMER_SECRET") if not os.environ.get(v)]
    if missing:
        print(f"FATAL: missing env vars: {missing}. "
              f"Populate secrets/.env (see secrets/.env.example).", file=sys.stderr)
        return 2

    return run()

if __name__ == "__main__":
    raise SystemExit(main())
