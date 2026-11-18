"""
PII Ledger & Restoration Utility

Provides functionality to:
1. Track every PII redaction with character offsets, original values, and placeholders.
2. Save the PII mapping to a CSV ledger file.
3. Load the CSV ledger file.
4. Restore (de-redact / de-anonymize) the text back to its original form using either:
   - Token/Placeholder substitution (safe when text length or formatting changes slightly)
   - Exact offset slicing (in reverse index order)
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Iterable, Sequence
import pandas as pd


# Default CSV column schema for the PII ledger
PII_LEDGER_COLUMNS = [
    "doc_id",
    "entity_type",
    "original_value",
    "redacted_value",
    "start_index",
    "end_index",
    "redacted_start_index",
    "redacted_end_index",
]


class PIILedger:
    """Manages recording and restoration of redacted PII entities."""

    def __init__(self, ledger_df: pd.DataFrame | None = None):
        if ledger_df is not None:
            self.df = ledger_df.copy()
        else:
            self.df = pd.DataFrame(columns=PII_LEDGER_COLUMNS)

    def add_entry(
        self,
        original_value: str,
        redacted_value: str,
        start_index: int,
        end_index: int,
        entity_type: str = "PII",
        doc_id: str | int = "default",
        redacted_start_index: int | None = None,
        redacted_end_index: int | None = None,
    ) -> dict[str, Any]:
        """Record a single redacted entity replacement."""
        entry = {
            "doc_id": str(doc_id),
            "entity_type": str(entity_type),
            "original_value": str(original_value),
            "redacted_value": str(redacted_value),
            "start_index": int(start_index),
            "end_index": int(end_index),
            "redacted_start_index": (
                int(redacted_start_index) if redacted_start_index is not None else -1
            ),
            "redacted_end_index": (
                int(redacted_end_index) if redacted_end_index is not None else -1
            ),
        }
        self.df = pd.concat([self.df, pd.DataFrame([entry])], ignore_index=True)
        return entry

    def save_csv(self, file_path: str | Path, append: bool = False) -> Path:
        """Export ledger entries to a CSV file."""
        target_path = Path(file_path)
        target_path.parent.mkdir(parents=True, exist_ok=True)
        
        if append and target_path.is_file():
            self.df.to_csv(target_path, mode="a", header=False, index=False)
        else:
            self.df.to_csv(target_path, index=False)
        return target_path

    @classmethod
    def load_csv(cls, file_path: str | Path) -> "PIILedger":
        """Load an existing PII ledger CSV file."""
        target_path = Path(file_path)
        if not target_path.is_file():
            raise FileNotFoundError(f"PII ledger CSV not found: {target_path}")
        df = pd.read_csv(target_path)
        return cls(ledger_df=df)

    def restore_text(
        self,
        redacted_text: str,
        doc_id: str | int | None = None,
        method: str = "placeholder",
    ) -> str:
        """
        Restore the original text from redacted text using ledger records.

        Parameters
        ----------
        redacted_text : str
            The text containing redacted values or tokens.
        doc_id : str | int | None, optional
            Filter entries for a specific document/call ID if ledger contains multiple.
        method : "placeholder" | "index"
            - "placeholder": replaces token occurrences with original values.
            - "index": applies replacements by reverse redacted_start_index/redacted_end_index offsets.

        Returns
        -------
        str
            The reconstructed original text.
        """
        subset = self.df
        if doc_id is not None:
            subset = subset[subset["doc_id"].astype(str) == str(doc_id)]

        if subset.empty:
            return redacted_text

        restored = str(redacted_text)

        if method == "index":
            # Only valid if redacted_start_index and redacted_end_index are properly tracked
            has_indices = (
                (subset["redacted_start_index"] >= 0)
                & (subset["redacted_end_index"] >= 0)
            ).all()

            if has_indices:
                sorted_entries = subset.sort_values(
                    by="redacted_start_index", ascending=False
                )
                for _, row in sorted_entries.iterrows():
                    s = int(row["redacted_start_index"])
                    e = int(row["redacted_end_index"])
                    orig = str(row["original_value"])
                    restored = restored[:s] + orig + restored[e:]
                return restored

        # Default fallback to placeholder replacement (longest tokens first to avoid substring collisions)
        sorted_by_len = subset.sort_values(
            by="redacted_value", key=lambda col: col.str.len(), ascending=False
        )
        for _, row in sorted_by_len.iterrows():
            token = str(row["redacted_value"])
            orig = str(row["original_value"])
            restored = restored.replace(token, orig)

        return restored


def redact_text_with_ledger(
    text: str,
    entities: Sequence[dict[str, Any]],
    doc_id: str | int = "default",
    token_format: str = "[{entity}_{idx}]",
) -> tuple[str, PIILedger]:
    """
    Redact text given entity spans (start, end, entity_type) and produce a PIILedger.

    Parameters
    ----------
    text : str
        Original input text.
    entities : Sequence[dict]
        List of dicts or RecognizerResult with 'start', 'end', and 'entity_type'.
    doc_id : str | int
        Identifier for the document or transcript.
    token_format : str
        Format string for the surrogate token. Supports `{entity}` and `{idx}`.

    Returns
    -------
    tuple[str, PIILedger]
        (redacted_text, ledger)
    """
    ledger = PIILedger()
    if not entities:
        return text, ledger

    # Normalize entity representations
    parsed = []
    for e in entities:
        if hasattr(e, "start") and hasattr(e, "end"):
            # RecognizerResult-like object
            s, end_idx = int(e.start), int(e.end)
            etype = getattr(e, "entity_type", "PII")
        else:
            s, end_idx = int(e["start"]), int(e["end"])
            etype = e.get("entity_type", "PII")
        parsed.append({"start": s, "end": end_idx, "entity_type": etype})

    # Sort in ascending start order to generate sequential tokens
    parsed = sorted(parsed, key=lambda x: (x["start"], -(x["end"] - x["start"])))

    # Resolve overlaps (keep longer span)
    non_overlapping = []
    occupied = set()
    for item in parsed:
        span = set(range(item["start"], item["end"]))
        if span and not span & occupied:
            non_overlapping.append(item)
            occupied.update(span)

    # Perform replacement in reverse order to keep earlier start indices valid
    current_text = text
    type_counters: dict[str, int] = {}
    staged_records = []

    for item in sorted(non_overlapping, key=lambda x: x["start"]):
        etype = item["entity_type"]
        type_counters[etype] = type_counters.get(etype, 0) + 1
        idx = type_counters[etype]
        token = token_format.format(entity=etype, idx=idx)
        staged_records.append({**item, "token": token})

    # Now apply in reverse index order while recording exact offsets
    for item in sorted(staged_records, key=lambda x: x["start"], reverse=True):
        s, e = item["start"], item["end"]
        orig_val = current_text[s:e]
        token = item["token"]
        current_text = current_text[:s] + token + current_text[e:]
        
        # Redacted offsets
        red_start = s
        red_end = s + len(token)

        ledger.add_entry(
            original_value=orig_val,
            redacted_value=token,
            start_index=s,
            end_index=e,
            entity_type=item["entity_type"],
            doc_id=doc_id,
            redacted_start_index=red_start,
            redacted_end_index=red_end,
        )

    # Reverse rows in ledger so they are ordered top-to-bottom
    ledger.df = ledger.df.iloc[::-1].reset_index(drop=True)
    return current_text, ledger


def restore_from_csv(
    redacted_text: str,
    ledger_csv_path: str | Path,
    doc_id: str | int | None = None,
) -> str:
    """Helper function to directly restore text using a saved CSV ledger file."""
    ledger = PIILedger.load_csv(ledger_csv_path)
    return ledger.restore_text(redacted_text, doc_id=doc_id)
