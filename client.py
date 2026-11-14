"""
Run filtered call-level JSONL records through the existing LLM pipeline in parallel.

Features:
- Multi-threaded parallel LLM execution with user-configurable workers.
- Robust checkpointing and resume support (skips completed calls safely on rerun).
- Graceful shutdown handling (Ctrl+C / SIGINT keeps all prior outputs intact).
- Thread-safe file writes with immediate flushing.
- Exponential backoff retry on transient network / rate-limit failures.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import importlib.util
import json
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Callable

from dotenv import load_dotenv


# ------------------------------------------------------------------
# Paths and configuration
# ------------------------------------------------------------------

PIPELINE_DIR = Path(
    r"C:\Users\nchau74\Downloads\spt-ds-522-sales-planning-performance"
    r"\end_to_end_pipeline_mvp1"
)

RUN_DIR = PIPELINE_DIR / "call2_post_normalization_run"
LLM_DIR = PIPELINE_DIR / "llm_inference_pipeline"

INPUT_JSONL = (
    RUN_DIR
    / "prompt"
    / "filtered_events_with_mappings.jsonl"
)

PROMPT_PATH = PIPELINE_DIR / "prompt.py"

OUTPUT_JSONL = (
    RUN_DIR
    / "prompt"
    / "llm_run_output.jsonl"
)

ERROR_JSONL = (
    RUN_DIR
    / "prompt"
    / "llm_run_errors.jsonl"
)

MODEL = "gpt41"

# Concurrency & Execution defaults (can also be passed via CLI)
DEFAULT_MAX_WORKERS = int(os.getenv("MAX_WORKERS", "8"))
TEST_CALL_LIMIT: int | None = 15  # Set to None to process all calls
MAX_RETRIES = 3                   # Retries per prompt on transient errors
RETRY_FAILED_ON_RESUME = True     # Whether to retry calls logged in error_file on rerun


# ------------------------------------------------------------------
# Logging
# ------------------------------------------------------------------

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)

logger = logging.getLogger(__name__)


# ------------------------------------------------------------------
# Load existing LLM pipeline
# ------------------------------------------------------------------

load_dotenv(LLM_DIR / "secrets" / ".env")

os.environ["CONFIG_PATH"] = str(
    LLM_DIR / "conf" / "config.yaml"
)

sys.path.insert(0, str(PIPELINE_DIR))

try:
    from llm_inference_pipeline.src.llm_client import (  # noqa: E402
        build_client,
        chat,
    )
except ImportError:
    # Fallback placeholders for local syntax/lint checks when pipeline dir is remote
    build_client = None  # type: ignore
    chat = None          # type: ignore


# ------------------------------------------------------------------
# Load prompt.py
# ------------------------------------------------------------------

def load_prompt_generator(
    prompt_path: Path,
) -> Callable[[dict], str]:
    if not prompt_path.is_file():
        raise FileNotFoundError(
            f"Prompt file not found: {prompt_path}"
        )

    spec = importlib.util.spec_from_file_location(
        "call_prompt",
        prompt_path,
    )

    if spec is None or spec.loader is None:
        raise ImportError(
            f"Could not load prompt file: {prompt_path}"
        )

    prompt_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(prompt_module)

    prompt_generator = getattr(
        prompt_module,
        "prompt_generator",
        None,
    )

    if not callable(prompt_generator):
        raise AttributeError(
            "prompt.py must contain a callable "
            "prompt_generator(prompt_inputs) function"
        )

    return prompt_generator


# ------------------------------------------------------------------
# Prepare prompt inputs
# ------------------------------------------------------------------

def build_prompt_inputs(record: dict) -> dict:
    mapping = record.get("mapping", {})

    product_mapping = mapping.get("product", {})
    competitor_mapping = mapping.get("competitor", {})

    product_mapping_lines = []

    for proxy, original_term in product_mapping.items():
        product_mapping_lines.append(
            f"{original_term} -> {proxy}"
        )

    competitor_mapping_lines = []

    for proxy, canonical_name in competitor_mapping.items():
        canonical_text = str(canonical_name or "")

        competitor_mapping_lines.append(
            f"{canonical_text} -> {proxy} -> "
            f"{canonical_text.casefold()} -> "
            f"{canonical_text}"
        )

    formatted_product_mapping = "\n".join(
        product_mapping_lines
    )

    formatted_competitor_mapping = "\n".join(
        competitor_mapping_lines
    )

    return {
        "formatted_mappings": (
            formatted_product_mapping
            or "(No product mappings required)"
        ),
        "formatted_competitor_mappings": (
            formatted_competitor_mapping
            or "(No competitor mappings required)"
        ),
        "events": record.get("events", []),
        "transcript": "",
        "at_work_canonical_name": "Amex @Work",
    }


# ------------------------------------------------------------------
# Parse model response
# ------------------------------------------------------------------

def parse_model_response(response: str) -> dict:
    cleaned_response = str(response or "").strip()

    # Remove Markdown fences if returned by the model.
    cleaned_response = re.sub(
        r"^```(?:json)?\s*|\s*```$",
        "",
        cleaned_response,
        flags=re.IGNORECASE,
    )

    parsed_response = json.loads(cleaned_response)

    if not isinstance(parsed_response, dict):
        raise ValueError(
            "Model response must be a JSON object"
        )

    return parsed_response


# ------------------------------------------------------------------
# Checkpointing: scan existing outputs safely
# ------------------------------------------------------------------

def load_completed_call_ids(
    output_path: Path,
    error_path: Path | None = None,
    retry_errors: bool = True,
) -> set[str]:
    """
    Read output file to identify calls that have already succeeded.
    Safely ignores broken/partial lines if a previous run was abruptly halted.
    """
    completed_ids: set[str] = set()

    if output_path.is_file():
        with output_path.open("r", encoding="utf-8-sig") as f:
            for line_no, line in enumerate(f, start=1):
                clean_line = line.strip()
                if not clean_line:
                    continue
                try:
                    record = json.loads(clean_line)
                    if isinstance(record, dict) and "call_id" in record:
                        completed_ids.add(str(record["call_id"]))
                except json.JSONDecodeError:
                    logger.warning(
                        "Corrupted line %d in %s detected. Skipping it so it will be re-processed.",
                        line_no,
                        output_path,
                    )

    if not retry_errors and error_path and error_path.is_file():
        with error_path.open("r", encoding="utf-8-sig") as f:
            for line in f:
                clean_line = line.strip()
                if not clean_line:
                    continue
                try:
                    record = json.loads(clean_line)
                    if isinstance(record, dict) and "call_id" in record:
                        completed_ids.add(str(record["call_id"]))
                except Exception:
                    continue

    return completed_ids


# ------------------------------------------------------------------
# Worker function: isolated execution per thread
# ------------------------------------------------------------------

def process_single_record(
    record: dict,
    line_number: int,
    prompt_generator: Callable[[dict], str],
    model_name: str,
) -> tuple[bool, dict, float]:
    """
    Process one record with isolated client lifecycle and exponential backoff retry.
    Returns: (success: bool, result_payload: dict, execution_time: float)
    """
    start_time = time.perf_counter()
    call_id = record.get("call_id", f"unknown_line_{line_number}")

    # Build an isolated client instance for this thread
    client, model_config = build_client(model_name)

    prompt_inputs = build_prompt_inputs(record)
    prompt = prompt_generator(prompt_inputs)

    if not isinstance(prompt, str) or not prompt.strip():
        elapsed = time.perf_counter() - start_time
        return False, {
            "line_number": line_number,
            "call_id": call_id,
            "error": "ValueError: prompt_generator returned an empty prompt",
        }, elapsed

    last_error: Exception | None = None

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            response, _ = chat(
                model_name,
                prompt,
                client=client,
                model_cfg=model_config,
            )

            parsed_response = parse_model_response(response)
            output_record = {
                "call_id": call_id,
                **parsed_response,
            }

            elapsed = time.perf_counter() - start_time
            return True, output_record, elapsed

        except Exception as error:
            last_error = error
            is_policy_error = "violate company policy" in str(error).casefold()

            if is_policy_error or attempt == MAX_RETRIES:
                break

            # Exponential backoff with jitter
            backoff_sec = (2 ** (attempt - 1)) + (time.time() % 1)
            logger.warning(
                "Call %s attempt %d failed: %s. Retrying in %.2fs...",
                call_id,
                attempt,
                error,
                backoff_sec,
            )
            time.sleep(backoff_sec)

            # Re-initialize client for connection recovery
            try:
                client, model_config = build_client(model_name)
            except Exception as build_err:
                logger.warning("Could not rebuild client: %s", build_err)

    elapsed = time.perf_counter() - start_time
    error_record = {
        "line_number": line_number,
        "call_id": call_id,
        "error": f"{type(last_error).__name__}: {last_error}",
    }
    return False, error_record, elapsed


# ------------------------------------------------------------------
# Main runner with parallel pool and robust checkpointing
# ------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Parallel LLM Call Processor with Resume & Checkpointing"
    )
    parser.add_argument(
        "--workers",
        "-w",
        type=int,
        default=DEFAULT_MAX_WORKERS,
        help=f"Number of parallel worker threads (default: {DEFAULT_MAX_WORKERS})",
    )
    parser.add_argument(
        "--test-limit",
        "-t",
        type=int,
        default=TEST_CALL_LIMIT,
        help="Limit number of calls to process (for testing). Use 0 or negative for all.",
    )
    parser.add_argument(
        "--model",
        "-m",
        type=str,
        default=MODEL,
        help=f"LLM model identifier (default: {MODEL})",
    )
    parser.add_argument(
        "--ignore-checkpoint",
        action="store_true",
        help="Ignore existing output checkpoint and reprocess from start.",
    )

    args = parser.parse_args()
    max_workers = max(1, args.workers)
    test_limit = None if (args.test_limit is not None and args.test_limit <= 0) else args.test_limit
    model_name = args.model

    if not INPUT_JSONL.is_file():
        raise FileNotFoundError(f"Input JSONL not found: {INPUT_JSONL}")

    prompt_generator = load_prompt_generator(PROMPT_PATH)

    # 1. Checkpoint validation
    OUTPUT_JSONL.parent.mkdir(parents=True, exist_ok=True)

    completed_ids: set[str] = set()
    if not args.ignore_checkpoint:
        completed_ids = load_completed_call_ids(
            OUTPUT_JSONL,
            ERROR_JSONL,
            retry_errors=RETRY_FAILED_ON_RESUME,
        )
        if completed_ids:
            logger.info(
                "Checkpoint loaded: %d calls already completed. Skipping those.",
                len(completed_ids),
            )

    # 2. Read and filter tasks to execute
    tasks_to_run: list[tuple[int, dict]] = []
    total_file_lines = 0

    with INPUT_JSONL.open("r", encoding="utf-8-sig") as input_file:
        for line_number, line in enumerate(input_file, start=1):
            if not line.strip():
                continue
            total_file_lines += 1

            try:
                record = json.loads(line)
                if not isinstance(record, dict):
                    continue
                call_id = str(record.get("call_id", ""))
                if call_id and call_id in completed_ids:
                    continue

                tasks_to_run.append((line_number, record))

                if test_limit is not None and len(tasks_to_run) >= test_limit:
                    break
            except Exception as e:
                logger.error("Failed to parse input line %d: %s", line_number, e)

    total_pending = len(tasks_to_run)
    logger.info(
        "Total input lines: %d | Already completed: %d | Pending to process: %d | Workers: %d",
        total_file_lines,
        len(completed_ids),
        total_pending,
        max_workers,
    )

    if total_pending == 0:
        logger.info("No pending calls to process. Pipeline is up to date!")
        return

    # 3. Thread-safe execution and atomic file appending
    write_lock = threading.Lock()
    processed_count = 0
    failed_count = 0
    total_events = 0
    run_start = time.perf_counter()

    # Open files in append mode ('a') so existing checkpoints are preserved
    with OUTPUT_JSONL.open("a", encoding="utf-8", newline="\n") as output_file, \
         ERROR_JSONL.open("a", encoding="utf-8", newline="\n") as error_file:

        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as executor:
            future_to_info = {
                executor.submit(
                    process_single_record,
                    record,
                    line_no,
                    prompt_generator,
                    model_name,
                ): (line_no, record)
                for line_no, record in tasks_to_run
            }

            try:
                for future in concurrent.futures.as_completed(future_to_info):
                    line_no, record = future_to_info[future]
                    call_id = record.get("call_id", f"line_{line_no}")
                    events = record.get("events", [])

                    try:
                        success, result_payload, call_time = future.result()
                    except Exception as exc:
                        success = False
                        result_payload = {
                            "line_number": line_no,
                            "call_id": call_id,
                            "error": f"UnhandledFutureException: {exc}",
                        }
                        call_time = 0.0

                    # Write under thread lock to guarantee complete lines without interleaving
                    with write_lock:
                        if success:
                            processed_count += 1
                            total_events += len(events)
                            output_file.write(
                                json.dumps(
                                    result_payload,
                                    ensure_ascii=False,
                                    default=str,
                                )
                                + "\n"
                            )
                            output_file.flush()

                            logger.info(
                                "[%d/%d] Success call_id=%s | events=%d | time=%.2fs",
                                processed_count + failed_count,
                                total_pending,
                                call_id,
                                len(events),
                                call_time,
                            )
                        else:
                            failed_count += 1
                            error_file.write(
                                json.dumps(
                                    result_payload,
                                    ensure_ascii=False,
                                )
                                + "\n"
                            )
                            error_file.flush()

                            logger.warning(
                                "[%d/%d] FAILED call_id=%s | time=%.2fs | error=%s",
                                processed_count + failed_count,
                                total_pending,
                                call_id,
                                call_time,
                                result_payload.get("error"),
                            )

            except KeyboardInterrupt:
                logger.warning(
                    "\nPipeline manually stopped (KeyboardInterrupt). "
                    "Safely shutting down workers... All completed calls are saved in checkpoint!"
                )
                executor.shutdown(wait=False, cancel_futures=True)

    total_time = time.perf_counter() - run_start
    logger.info("--------------------------------------------------")
    logger.info("Run finished in %.2f seconds", total_time)
    logger.info("Successfully processed this run: %d", processed_count)
    logger.info("Failed this run: %d", failed_count)
    logger.info("Total output records now in file: %d", len(completed_ids) + processed_count)
    logger.info("Output file: %s", OUTPUT_JSONL)
    logger.info("Error file: %s", ERROR_JSONL)
    logger.info("--------------------------------------------------")


if __name__ == "__main__":
    main()
