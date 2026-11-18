"""
Batch inference orchestrator.

Flow:

Load inference config (paths, batch size, model alias).
Load CSV, filter out already-processed IDs via checkpoint.
For each batch:
render prompt
call LLM (single client, token reused)
append JSONL result
append trace row
mark checkpointFlush checkpoint at end of each batch (durability vs. IO trade-off).
Graceful KeyboardInterrupt: flush checkpoint before exit."""

from __future__ import annotations

import json
import logging
import signal
import time
from pathlib import Path
from typing import Iterable

import pandas as pd

from .checkpoint_manager import Checkpoint
from .config_loader import get_model_config, load_inference_config
from .llm_client import TokenAcquisitionError, build_client, chat
from .logger_setup import TraceWriter, setup_logging
from .prompt_manager import load_template, render_prompt
from .utils.processor import discover_unstructured

logger = logging.getLogger(__name__)

def _iter_batches(df: pd.DataFrame, batch_size: int) -> Iterable[pd.DataFrame]:
    for start in range(0, len(df), batch_size):
        yield df.iloc[start:start + batch_size]

def _append_jsonl(path: Path, row: dict) -> None:
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")

def run(inference_file_run: str = "inference.yaml") -> int:
    cfg = load_inference_config(inference_file_run).inference
    setup_logging(cfg.logs_path, debug=bool(cfg.debug_mode))
    logger.info("=== Inference run starting ===")
    logger.info(
    "model=%s | data=%s | out=%s | batch_size=%s | start_index=%s | debug=%s",
    cfg.model, cfg.data_path, cfg.output_path, cfg.batch_size,
    cfg.starting_index, cfg.debug_mode,
    )

    # ---- Load data ----
    data_path = Path(cfg.data_path)
    if not data_path.is_file():
        raise FileNotFoundError(f"Input CSV not found: {data_path}")
    df = pd.read_csv(data_path)
    for col in (cfg.id_column, cfg.text_column):
        if col not in df.columns:
            raise ValueError(f"Missing required column '{col}' in {data_path}")
    prompt_field_columns = dict(getattr(cfg, "prompt_fields", {}) or {})
    for placeholder, column in prompt_field_columns.items():
        if column not in df.columns:
            raise ValueError(
                f"Prompt field '{placeholder}' needs missing column '{column}' in {data_path}"
            )
    df = df.iloc[int(cfg.starting_index):].reset_index(drop=True)
    logger.info("Loaded %d rows from %s (after starting_index=%s)",
                len(df), data_path, cfg.starting_index)

    # ---- Prompt template ----
    template = load_template(cfg.prompt_template)

    # ---- Checkpoint + trace ----
    ckpt = Checkpoint(cfg.checkpoint_path)
    trace = TraceWriter(cfg.trace_path)
    Path(cfg.output_path).parent.mkdir(parents=True, exist_ok=True)

    # ---- One client for the whole run (avoid token thrash) ----
    try:
        client, model_cfg = build_client(cfg.model)
    except TokenAcquisitionError as exc:
        logger.error("Cannot start run - token acquisition failed: %s", exc)
        return 2

    # Ensure Ctrl+C flushes state.
    def _flush_and_exit(signum, frame):
        logger.warning("Signal %s received - flushing checkpoint and exiting.", signum)
        ckpt.flush()
        raise SystemExit(130)
    signal.signal(signal.SIGINT, _flush_and_exit)
    signal.signal(signal.SIGTERM, _flush_and_exit)

    # ---- Batch loop ----
    total_ok = total_fail = total_skipped = 0
    output_path = Path(cfg.output_path)
    t_run = time.perf_counter()

    for batch_idx, batch in enumerate(_iter_batches(df, int(cfg.batch_size)), start=1):
        logger.info("--- Batch %d (rows %d..%d) ---",
                    batch_idx, batch.index.min(), batch.index.max())

        for local_idx, row in batch.iterrows():
            call_id = str(row[cfg.id_column])
            text = str(row[cfg.text_column])

            if ckpt.is_done(call_id):
                total_skipped += 1
                logger.debug("Skipping already-processed call_id=%s", call_id)
                continue
        
            t0 = time.perf_counter()
            # print(text)
            text = discover_unstructured(text)
            elapsed = time.perf_counter() - t0
            logger.info("PII Redaction (%.2fs)", elapsed)
            # print(text)

            prompt_fields = {"text": text}
            for placeholder, column in prompt_field_columns.items():
                value = row[column]
                prompt_fields[str(placeholder)] = "" if pd.isna(value) else str(value)
            prompt = render_prompt(template, **prompt_fields)

            # print("retry mechanism")
            max_attempts = int(getattr(cfg, "max_retries", 3))
            reply = meta = None
            last_exc: Exception | None = None

            for attempt in range(1, max_attempts + 1):
                try:
                    reply, meta = chat(cfg.model, prompt, client=client, model_cfg=model_cfg)
                    if attempt > 1:
                        logger.info("call_id=%s succeeded on attempt %d/%d",
                                    call_id, attempt, max_attempts)
                    break  # success - leave the retry loop
                except Exception as exc:
                    last_exc = exc
                    logger.warning(
                        "chat failed for call_id=%s (attempt %d/%d): %s: %s",
                        call_id, attempt, max_attempts, type(exc).__name__, exc,
                    )
                    if attempt < max_attempts:
                        # Rebuild the client (fresh token) before the next try.
                        backoff = 2 ** (attempt - 1)  # 1s, 2s, 4s, ...
                        logger.info("Rebuilding client and retrying in %ds ...", backoff)
                        time.sleep(backoff)
                        try:
                            client, model_cfg = build_client(cfg.model)
                        except TokenAcquisitionError as build_exc:
                            # Token rebuild itself failed - record & keep trying.
                            last_exc = build_exc
                            logger.warning(
                                "Client rebuild failed for call_id=%s (attempt %d/%d): %s",
                                call_id, attempt, max_attempts, build_exc,
                            )

            if reply is not None or meta is not None:
                _append_jsonl(output_path, {"call_id": call_id, "llm_response": reply})
                trace.write(call_id=call_id, model=cfg.model, prompt=prompt,
                            response=reply, meta=meta, status="pass")
                ckpt.mark_done(call_id, index=int(local_idx))
                total_ok += 1
            else:
                logger.error("call_id=%s failed after %d attempts", call_id, max_attempts)
                trace.write(call_id=call_id, model=cfg.model, prompt=prompt,
                            response=None, meta={"attempts": max_attempts}, status="fail",
                            error=f"{type(last_exc).__name__}: {last_exc}")
                ckpt.mark_failed(call_id)
                total_fail += 1

        # Flush at batch boundary - durable resume without IO on every row.
        ckpt.flush()
        logger.info(
            "Batch %d done. cum: ok=%d fail=%d skipped=%d",
            batch_idx, total_ok, total_fail, total_skipped,
        )

    elapsed = time.perf_counter() - t_run
    logger.info(
        "=== Run complete in %.1fs | ok=%d fail=%d skipped=%d | output=%s ===",
        elapsed, total_ok, total_fail, total_skipped, output_path,
    )
    return 0 if total_fail == 0 else 1