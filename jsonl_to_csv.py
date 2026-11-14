"""
Convert data.jsonl (or any LLM normalization output JSONL) into a structured CSV file.

Default behavior:
- Flattens each event in `event_normalization` into its own row in the CSV with columns:
  call_id, event_id, product_feature_mentions, product_feature_mentions_norm, competitor_name, competitor_name_normalized
- Automatically sanitizes smart/curly quotes (“ ” ‘ ’) that can occur from copy-pasting.
- Supports both flattened (event-level) and call-level CSV generation.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import sys
from pathlib import Path

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)
logger = logging.getLogger(__name__)

# Default paths in current workspace
WORKSPACE_DIR = Path(__file__).resolve().parent
DEFAULT_INPUT_JSONL = WORKSPACE_DIR / "data.jsonl"
DEFAULT_OUTPUT_CSV = WORKSPACE_DIR / "data.csv"

EVENT_COLUMNS = [
    "call_id",
    "event_id",
    "product_feature_mentions",
    "product_feature_mentions_norm",
    "competitor_name",
    "competitor_name_normalized",
]

CALL_COLUMNS = [
    "call_id",
    "total_events",
    "event_ids",
    "competitor_names",
    "event_normalization_json",
]


def sanitize_json_line(line: str) -> str:
    """
    Replace smart/curly quotes with standard ASCII quotes
    to ensure valid JSON parsing.
    """
    return (
        line.replace("\u201c", '"')   # “
        .replace("\u201d", '"')       # ”
        .replace("\u2018", "'")       # ‘
        .replace("\u2019", "'")       # ’
        .strip()
    )


def convert_flattened(
    input_path: Path,
    output_path: Path,
) -> tuple[int, int]:
    """
    Convert JSONL to event-level CSV (one row per event).
    Returns (calls_count, rows_written).
    """
    calls_count = 0
    rows_written = 0

    with input_path.open("r", encoding="utf-8-sig") as infile, \
         output_path.open("w", encoding="utf-8-sig", newline="") as outfile:

        writer = csv.DictWriter(outfile, fieldnames=EVENT_COLUMNS)
        writer.writeheader()

        for line_no, raw_line in enumerate(infile, start=1):
            cleaned_line = sanitize_json_line(raw_line)
            if not cleaned_line:
                continue

            try:
                record = json.loads(cleaned_line)
            except json.JSONDecodeError as err:
                logger.error("JSON parse error on line %d: %s", line_no, err)
                continue

            calls_count += 1
            call_id = record.get("call_id", "")
            events = record.get("event_normalization", [])

            if not events:
                # Still output call_id even if events list is empty
                writer.writerow({
                    "call_id": call_id,
                    "event_id": "",
                    "product_feature_mentions": "",
                    "product_feature_mentions_norm": "",
                    "competitor_name": "",
                    "competitor_name_normalized": "",
                })
                rows_written += 1
                continue

            for event in events:
                if not isinstance(event, dict):
                    continue

                writer.writerow({
                    "call_id": call_id,
                    "event_id": event.get("event_id", ""),
                    "product_feature_mentions": event.get("product_feature_mentions") or "",
                    "product_feature_mentions_norm": event.get("product_feature_mentions_norm") or "",
                    "competitor_name": event.get("competitor_name") or "",
                    "competitor_name_normalized": event.get("competitor_name_normalized") or "",
                })
                rows_written += 1

    return calls_count, rows_written


def convert_call_level(
    input_path: Path,
    output_path: Path,
) -> tuple[int, int]:
    """
    Convert JSONL to call-level CSV (one row per call).
    Returns (calls_count, rows_written).
    """
    calls_count = 0
    rows_written = 0

    with input_path.open("r", encoding="utf-8-sig") as infile, \
         output_path.open("w", encoding="utf-8-sig", newline="") as outfile:

        writer = csv.DictWriter(outfile, fieldnames=CALL_COLUMNS)
        writer.writeheader()

        for line_no, raw_line in enumerate(infile, start=1):
            cleaned_line = sanitize_json_line(raw_line)
            if not cleaned_line:
                continue

            try:
                record = json.loads(cleaned_line)
            except json.JSONDecodeError as err:
                logger.error("JSON parse error on line %d: %s", line_no, err)
                continue

            calls_count += 1
            call_id = record.get("call_id", "")
            events = record.get("event_normalization", [])

            event_ids = [
                str(e.get("event_id"))
                for e in events
                if isinstance(e, dict) and e.get("event_id") is not None
            ]
            competitors = [
                str(e.get("competitor_name_normalized") or e.get("competitor_name"))
                for e in events
                if isinstance(e, dict) and (e.get("competitor_name_normalized") or e.get("competitor_name"))
            ]

            writer.writerow({
                "call_id": call_id,
                "total_events": len(events),
                "event_ids": "; ".join(event_ids),
                "competitor_names": "; ".join(set(competitors)),
                "event_normalization_json": json.dumps(events, ensure_ascii=False),
            })
            rows_written += 1

    return calls_count, rows_written


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Convert JSONL file with event_normalization into CSV format."
    )
    parser.add_argument(
        "--input",
        "-i",
        type=Path,
        default=DEFAULT_INPUT_JSONL,
        help=f"Path to input JSONL file (default: {DEFAULT_INPUT_JSONL})",
    )
    parser.add_argument(
        "--output",
        "-o",
        type=Path,
        default=DEFAULT_OUTPUT_CSV,
        help=f"Path to output CSV file (default: {DEFAULT_OUTPUT_CSV})",
    )
    parser.add_argument(
        "--mode",
        "-m",
        choices=["event", "call"],
        default="event",
        help="CSV granularity: 'event' (one row per event, default) or 'call' (one row per call)",
    )

    args = parser.parse_args()

    if not args.input.is_file():
        logger.error("Input file not found: %s", args.input)
        sys.exit(1)

    args.output.parent.mkdir(parents=True, exist_ok=True)

    logger.info("Converting %s -> %s (mode=%s)...", args.input, args.output, args.mode)

    if args.mode == "event":
        calls, rows = convert_flattened(args.input, args.output)
    else:
        calls, rows = convert_call_level(args.input, args.output)

    logger.info(
        "Conversion completed successfully! Processed %d calls, wrote %d rows to %s",
        calls,
        rows,
        args.output,
    )


if __name__ == "__main__":
    main()

