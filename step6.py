import json
import re
from collections import defaultdict
from difflib import get_close_matches
from pathlib import Path

import numpy as np
import pandas as pd

import config
from theme_taxonomy import TAXONOMY_DICTIONARY, SIGNAL_RULES, FILLER_WORDS
from competitor_patterns import (
    load_competitor_proxy_mapping,
    restore_competitor_columns_last,
    restore_competitor_text,
)
from indexing_contracts import parse_product_token
from taxonomy_engine import run_taxonomy_engine

import logging
config.setup_logging(log_path=config.LOG_FILE)
logger = logging.getLogger("Step 6 : Post Processing")

pd.set_option("display.float_format", lambda x: "%.4f" % x)
pd.set_option("display.max_columns", None)
pd.set_option("display.max_rows", 100)

# ---------------------------------------------------------------------------
# 1. Parse LLM JSONL output
# ---------------------------------------------------------------------------
def load_llm_output(llm_output_path=None) -> pd.DataFrame:
    """Load event_outcome_*.jsonl (one JSON record per call) and explode the
    nested events list into one row per event. Returns df_all_proc.
    """
    llm_output_path = llm_output_path or config.LLM_OUTPUT_JSONL
    llm_input_df_immediate = pd.read_csv(config.LLM_INPUT_DATA_CSV)
    llm_input_df_immediate['call_id'] = llm_input_df_immediate['call_id'].astype(int)
    call_list = llm_input_df_immediate[['call_id']].drop_duplicates().reset_index(drop=True)

    all_records = []
    df_all_proc = []
    failed_ones = []

    with open(llm_output_path, "r", encoding="utf-8") as f:
        for line in f:
            record = json.loads(line)
            try:
                record = {
                    "call_id": int(record["call_id"]),
                    "llm_response": json.loads(record["llm_response"]),
                }
                df_i = pd.DataFrame(record["llm_response"]["events"])
                df_i["call_id"] = int(record["call_id"])
                df_all_proc.append(df_i)
            except Exception:
                failed_ones.append(record)
            all_records.append(record)

    if not df_all_proc:
        raise ValueError(
            f"No valid LLM event records found in {llm_output_path}. "
            "Confirm Step 5 completed successfully and produced non-empty output."
        )

    df_all_proc = pd.concat(df_all_proc).reset_index(drop=True)
    logger.info(f"Failed records: {len(failed_ones)}")

    def process_only_lists(data):
        if not isinstance(data, list):
            return data
        return "|".join(map(str, data))

    convert_list_to_str = list(config.LIST_THEME_COLS)
    if "themes" not in convert_list_to_str:
        convert_list_to_str.append("themes")

    for column_ith in convert_list_to_str:
        if column_ith in df_all_proc.columns:
            df_all_proc[column_ith] = df_all_proc[column_ith].apply(process_only_lists)

    config.FINAL_ITERATION_RESULTS_CSV.parent.mkdir(parents=True, exist_ok=True)

    df_all_proc = df_all_proc.merge(call_list, on=['call_id'], how='inner')
    df_all_proc.to_csv(config.FINAL_ITERATION_RESULTS_CSV, index=False)
    logger.info(f"Call Count Output: {df_all_proc[['call_id']].drop_duplicates().shape[0]}")
    logger.info(f"Saved: {config.FINAL_ITERATION_RESULTS_CSV}")

    return df_all_proc

# ---------------------------------------------------------------------------
# 2. Restore obfuscated surface forms (reverse of Step 4)
# ---------------------------------------------------------------------------
ANCHOR_RE = re.compile(r'\[~_?\d+_?~\]')
_ANCHOR_RE = ANCHOR_RE
KEY_RE = re.compile(r"'(\[~_?\d+_?~\])'\s*:\s*")
_KEY_RE = KEY_RE

def parse_transcript(text):
    """Parse the messy text field into {anchor: utterance}, order-preserving.
    Robust to quotes/commas/colons INSIDE utterance values because we delimit
    on the next '[~N~]': key marker, not on quotes."""
    if not isinstance(text, str):
        return {}
    matches = list(_KEY_RE.finditer(text))
    out = {}
    for i, m in enumerate(matches):
        anchor = m.group(1)
        val_start = m.end()
        val_end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        raw = text[val_start:val_end].strip()
        raw = raw.rstrip(']}').rstrip().rstrip(',').rstrip()   # drop trailing sep/brackets
        if len(raw) >= 2 and raw[0] in ('"', "'") and raw[-1] in ('"', "'"):
            raw = raw[1:-1]                                     # strip surrounding quotes
        out[anchor] = raw
    return out

def _num(anchor):
    if not isinstance(anchor, str):     # guards NaN (float), None, ints, etc.
        return None
    m = re.search(r'\d+', anchor)
    return int(m.group()) if m else None

def build_evidence(anchor_map, start_anchor, end_anchor, sep='\n'):
    """All utterances whose anchor number is between start and end (inclusive)."""
    s, e = _num(start_anchor), _num(end_anchor)
    if s is None or e is None:
        return ''
    if s > e:
        s, e = e, s
    parts = [f"{a}: '{u}'" for a, u in anchor_map.items()
             if (n := _num(a)) is not None and s <= n <= e]
    return sep.join(parts)

def _mention(n, anchor_map):
    a = f'[~_{n}_~]'
    u = anchor_map.get(a)
    return a if u is None else f"transcript mention {a}: '{u}'"

mention = _mention

def expand_analysis(analysis, anchor_map, mention_sep='; '):
    # ONE pattern: try a range first (alternation order matters), else a single anchor.
    TOKEN_RE = re.compile(r'\[~_(\d+)_~\]\s*-\s*\[~_(\d+)_~\]|\[~_(\d+)_~\]')

    if not isinstance(analysis, str):
        return analysis

    def repl(m):
        if m.group(1) is not None:                      # matched a RANGE
            a, b = int(m.group(1)), int(m.group(2))
            lo, hi = (a, b) if a <= b else (b, a)        # normalize reversed ranges
            return mention_sep.join(_mention(n, anchor_map) for n in range(lo, hi + 1))
        return _mention(int(m.group(3)), anchor_map)     # matched a SINGLE anchor

    return TOKEN_RE.sub(repl, analysis)                  # single pass, no re-scan

def build_evidence_with_cushion(
    anchor_map,
    start_anchor,
    end_anchor,
    cushion=5,
    sep='\n'
):
    """
    Extract transcript evidence with additional context.
    Returns anchors from ~(s-cushion) through ~(e+cushion) when available.
    """
    s, e = _num(start_anchor), _num(end_anchor)

    if s is None or e is None:
        return ''

    if s > e:
        s, e = e, s

    expanded_start = s - cushion
    expanded_end = e + cushion

    parts = [
        f"{a}: '{u}'"
        for a, u in anchor_map.items()
        if (n := _num(a)) is not None
        and expanded_start <= n <= expanded_end
    ]
    return sep.join(parts)

def enrich_output(input_df, output_df, call_col, text_col, start_col='start_anchor', end_col='end_anchor'):
    """Adds evidence and utilization_analysis_expanded to a copy of output_df."""
    def key(v):
        try:
            return str(int(float(v)))
        except (ValueError, TypeError):
            return str(v)

    lookup = {key(cid): parse_transcript(txt)
              for cid, txt in zip(input_df[call_col], input_df[text_col])}

    out = output_df.copy()
    amaps = out[call_col].map(lambda c: lookup.get(key(c), {}))
    out['evidence'] = [build_evidence(am, s, e)
                       for am, s, e in zip(amaps, out[start_col], out[end_col])]
    out['evidence_with_cushion'] = [
        build_evidence_with_cushion(am, s, e, cushion=5)
        for am, s, e in zip(amaps, out[start_col], out[end_col])
    ]
    return out

def enrich_output_analysis(input_df, output_df, call_col='call_id', text_col='text', analysis_col_list=None):
    """Adds evidence and utilization_analysis_expanded to a copy of output_df."""
    analysis_col_list = analysis_col_list or ['reason_span_restored']

    def key(v):
        try:
            return str(int(float(v)))
        except (ValueError, TypeError):
            return str(v)

    lookup = {key(cid): parse_transcript(txt)
              for cid, txt in zip(input_df[call_col], input_df[text_col])}

    out = output_df.copy()
    amaps = out[call_col].map(lambda c: lookup.get(key(c), {}))
    for analysis_col in analysis_col_list:
        out[f'{analysis_col}_analysis'] = [
            expand_analysis(a, am) for a, am in zip(out[analysis_col], amaps)
        ]
    return out

def build_product_restoration_rules(mapping_df):
    """Compile occurrence-specific and canonical fallback restoration rules."""
    indexed_rules = []
    for row in mapping_df.itertuples(index=False):
        token = str(getattr(row, "product_index", ""))
        parsed = parse_product_token(token)
        if parsed is None:
            continue
        pattern = re.compile(
            rf"\[~_p_{parsed.occurrence}_~\]\s*"
            rf"{re.escape(parsed.canonical_id)}",
            re.IGNORECASE,
        )
        indexed_rules.append((pattern, str(row.surface_form)))

    fallback_rules = []
    seen_ids = set()
    for row in mapping_df.itertuples(index=False):
        canonical_id = str(getattr(row, "canonical_id", ""))
        if not canonical_id or canonical_id in seen_ids:
            continue
        seen_ids.add(canonical_id)
        pattern = re.compile(
            rf"(?<![A-Za-z0-9_])(?:\[~_p_\d+_~\]\s*)?"
            rf"(?:__)?{re.escape(canonical_id)}(?:__)?"
            rf"(?![A-Za-z0-9_])",
            re.IGNORECASE,
        )
        fallback_rules.append((pattern, str(row.surface_form)))
    return tuple(indexed_rules), tuple(fallback_rules)

_build_product_restoration_rules = build_product_restoration_rules

def _restore_product_text(text, restoration_rules):
    if pd.isna(text):
        return text
    restored = str(text)
    indexed_rules, fallback_rules = restoration_rules
    for pattern, replacement in indexed_rules:
        restored = pattern.sub(lambda _: replacement, restored)
    for pattern, replacement in fallback_rules:
        restored = pattern.sub(lambda _: replacement, restored)
    return restored

def restore_transcript_v1(text_series: pd.Series, mapping_df: pd.DataFrame) -> pd.Series:
    """Restore indexed product proxies to their original surface forms."""
    rules = _build_product_restoration_rules(mapping_df)
    return text_series.apply(lambda value: _restore_product_text(value, rules))

def restore_obfuscated_columns(df_all_proc: pd.DataFrame, text_cols, list_cols) -> pd.DataFrame:
    """Restore original surface forms in both text and list-type columns."""
    canonical_mapping_csv = config.CANONICAL_MAPPING_CSV
    df_mapping = pd.read_csv(canonical_mapping_csv)
    all_cols_to_restore = list(text_cols) + list(list_cols)

    for col in all_cols_to_restore:
        if col in df_all_proc.columns:
            df_all_proc[col] = df_all_proc[col].astype(str)
            df_all_proc[col + "_restored"] = restore_transcript_v1(
                df_all_proc[col], df_mapping
            )
    return df_all_proc

ENTITY_PROXY_RE = re.compile(
    r"\[~_[cp]_\d+_~\]|(?:__)?(?:cmpt|prd)_gx\d+(?:__)?",
    re.IGNORECASE,
)
_ENTITY_PROXY_RE = ENTITY_PROXY_RE

def _restore_nested_entity_value(value, product_rules, competitor_mapping):
    """Restore proxies recursively while preserving lists and dictionaries."""
    if isinstance(value, dict):
        return {
            key: _restore_nested_entity_value(item, product_rules, competitor_mapping)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [
            _restore_nested_entity_value(item, product_rules, competitor_mapping)
            for item in value
        ]
    if isinstance(value, tuple):
        return tuple(
            _restore_nested_entity_value(item, product_rules, competitor_mapping)
            for item in value
        )
    if not isinstance(value, str) or not _ENTITY_PROXY_RE.search(value):
        return value

    restored = _restore_product_text(value, product_rules)
    restored = restore_competitor_text(restored, competitor_mapping)
    for proxy, canonical_name in competitor_mapping.items():
        canonical_id = str(proxy).strip("_")
        pattern = re.compile(
            rf"(?<![A-Za-z0-9_])(?:\[~_c_\d+_~\]\s*)?"
            rf"(?:__)?{re.escape(canonical_id)}(?:__)?"
            rf"(?![A-Za-z0-9_])",
            re.IGNORECASE,
        )
        restored = pattern.sub(lambda _: str(canonical_name), restored)
    return restored

def restore_all_output_entity_proxies(df_all_proc: pd.DataFrame) -> pd.DataFrame:
    """Restore indexed entities across every final output field."""
    product_mapping = pd.read_csv(config.CANONICAL_MAPPING_CSV)
    product_rules = _build_product_restoration_rules(product_mapping)
    competitor_mapping = load_competitor_proxy_mapping()
    output = df_all_proc.copy()
    for column in output.columns:
        output[column] = output[column].apply(
            lambda value: _restore_nested_entity_value(
                value, product_rules, competitor_mapping
            )
        )
    return output

def assert_no_unresolved_entity_proxies(df_all_proc: pd.DataFrame) -> None:
    """Stop final export when an indexed or bare entity proxy remains."""
    def count_proxies(value):
        if isinstance(value, dict):
            return sum(count_proxies(item) for item in value.values())
        if isinstance(value, (list, tuple)):
            return sum(count_proxies(item) for item in value)
        if isinstance(value, str):
            return len(_ENTITY_PROXY_RE.findall(value))
        return 0

    unresolved = {
        column: sum(count_proxies(value) for value in df_all_proc[column])
        for column in df_all_proc.columns
    }
    unresolved = {column: count for column, count in unresolved.items() if count}
    if unresolved:
        details = ", ".join(
            f"{column}={count}" for column, count in sorted(unresolved.items())
        )
        raise ValueError(
            "Unresolved product/competitor proxies remain in final output: "
            f"{details}"
        )

# ---------------------------------------------------------------------------
# 3. Theme classification (3-stage: exact keyword -> token overlap -> fuzzy)
# ---------------------------------------------------------------------------
def clean_text(text) -> str:
    if pd.isna(text):
        return ""
    text = str(text).lower()
    text = re.sub(r"[_\-/]", " ", text)
    text = re.sub(r"[^a-z0-9 ]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()

# Pre-built lookup structures (module-level, computed once on import)
_KEYWORD_TO_GROUP = {
    clean_text(kw): group for group, keywords in TAXONOMY_DICTIONARY.items() for kw in keywords
}
_ALL_KEYWORDS = list(_KEYWORD_TO_GROUP.keys())
_NORMALISED_TAXONOMY = {
    group: [set(clean_text(kw).split()) for kw in keywords]
    for group, keywords in TAXONOMY_DICTIONARY.items()
}

def _contains_keyword_phrase(theme_text: str, keyword_phrase: str) -> bool:
    return f" {keyword_phrase} " in f" {theme_text} "

def canonicalize_theme(theme) -> str:
    tokens = [t for t in clean_text(theme).split() if t not in FILLER_WORDS]
    return "_".join(tokens[:5])

def assign_signal_type(theme) -> str:
    theme = clean_text(theme)
    for signal, keywords in SIGNAL_RULES.items():
        if any(kw in theme for kw in keywords):
            return signal
    return "neutral"

def assign_group_theme_with_trace(theme):
    """3-stage pipeline: exact keyword -> token overlap -> fuzzy. Returns (group, method)."""
    if pd.isna(theme):
        return None, "null"

    theme = clean_text(theme)

    # Stage 1: exact keyword match
    for keyword, group in _KEYWORD_TO_GROUP.items():
        if _contains_keyword_phrase(theme, keyword):
            return group, "exact_keyword"

    # Stage 2: token overlap scoring
    theme_tokens = set(theme.split())
    scores = defaultdict(int)
    for group, token_sets in _NORMALISED_TAXONOMY.items():
        for kw_tokens in token_sets:
            overlap = len(theme_tokens & kw_tokens)
            if overlap:
                scores[group] += overlap
    if scores:
        best = max(scores, key=scores.get)
        if scores[best] >= 2:
            return best, "token_overlap"

    # Stage 3: fuzzy nearest-neighbour
    closest = get_close_matches(theme, _ALL_KEYWORDS, n=1, cutoff=0.72)
    if closest:
        return _KEYWORD_TO_GROUP[closest[0]], "fuzzy_match"

    return None, "unclassified"

def assign_group_theme(theme):
    return assign_group_theme_with_trace(theme)[0]

def classify_themes(df: pd.DataFrame, column_theme='themes') -> pd.DataFrame:
    """Apply the full classification pipeline."""
    df = df.copy()
    results = df[column_theme].apply(assign_group_theme_with_trace)
    df["group_theme"] = results.str[0]
    df["match_method"] = results.str[1]
    df["canonical_theme"] = df[column_theme].apply(canonicalize_theme)
    df["signal_type"] = df[column_theme].apply(assign_signal_type)
    return df

# ---------------------------------------------------------------------------
# 4. Analysis tables
# ---------------------------------------------------------------------------
def print_summary_stats(df: pd.DataFrame):
    print("=" * 60)
    print("SUMMARY STATISTICS")
    print("=" * 60)
    print(f"Total Records: {len(df):,}")
    print(f"Unique Themes: {df['themes'].nunique():,}")
    print(f"Unique Theme Groups: {df['group_theme'].nunique()}")
    classified = df[df["group_theme"].notna() & (df["group_theme"] != "Other")]
    print(f"Classified (Not Other/None): {len(classified):,} ({len(classified) / len(df) * 100:.1f}%)")
    print()
    print("Match Method Distribution:")
    print(df["match_method"].value_counts().to_string())
    print()

def create_theme_group_table(df: pd.DataFrame, column: str) -> pd.DataFrame:
    theme_counts = df[column].value_counts()
    return pd.DataFrame({
        "Theme Group": theme_counts.index,
        "Count": theme_counts.values,
        "Percentage": (theme_counts.values / len(df) * 100).round(2),
        "Cumulative %": (theme_counts.values / len(df) * 100).cumsum().round(2),
    })

def export_tables_to_excel(df: pd.DataFrame, output_path=None):
    output_path = output_path or config.FINAL_EXCEL_REPORT
    with pd.ExcelWriter(output_path, engine="openpyxl") as writer:
        create_theme_group_table(df, column="group_theme").to_excel(writer, sheet_name="Theme_Groups", index=False)
        top_themes = df.groupby("group_theme")["themes"].apply(
            lambda x: x.value_counts().head(5).to_dict()
        ).reset_index()
        top_themes.to_excel(writer, sheet_name="Top_Themes_Per_Group", index=False)
        df.to_excel(writer, sheet_name="Full_Data", index=False)
    print(f"Tables exported to {output_path}")

# ---------------------------------------------------------------------------
# Main pipeline entry point
# ---------------------------------------------------------------------------
def run():
    """Run the full Step 6 output/theme-processing pipeline end-to-end.

    Returns the final classified dataframe (also saved to
    `config.FINAL_RESULTS_CSV` and exported as `config.FINAL_EXCEL_REPORT`).
    """
    config.ensure_directories()

    df_all_proc = load_llm_output()
    llm_input_df = pd.read_csv(config.OBFUSCATED_TEXT_CSV_5TXT)

    # Add evidence columns using the expanded df containing start and end anchor
    if (
        ('start_anchor' in list(df_all_proc.columns)) & 
        ('end_anchor' in list(df_all_proc.columns))
    ):
        logger.info("Loading Evidence with help of start and end anchors..........")
        df_all_proc = enrich_output(
            input_df=llm_input_df,
            output_df=df_all_proc,
            call_col='call_id',
            text_col='text_original_inlinedict',
            start_col='start_anchor', 
            end_col='end_anchor'
        )

    logger.info("Restoring Obfuscated Columns..........")
    df_all_proc = restore_obfuscated_columns(
        df_all_proc,
        text_cols=config.TEXT_COLUMNS_DEOBS,
        list_cols=config.LIST_THEME_COLS
    )

    df_all_proc = restore_competitor_columns_last(
        df_all_proc,
        columns=list(config.TEXT_COLUMNS_DEOBS) + list(config.LIST_THEME_COLS),
    )

    logger.info("Restoring indexed entities across final output fields...........")
    df_all_proc = restore_all_output_entity_proxies(df_all_proc)
    assert_no_unresolved_entity_proxies(df_all_proc)

    logger.info("Running Theme Matching using Script..........")
    df = classify_themes(
        df_all_proc, 
        column_theme='themes'
    )

    assert_no_unresolved_entity_proxies(df)

    config.FINAL_RESULTS_CSV.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(config.FINAL_RESULTS_CSV, index=False)
    logger.info(f"Saved: {config.FINAL_RESULTS_CSV}")

    # Taxonomy engine
    logger.info("Running Taxonomy Engine..........")
    run_taxonomy_engine()

    print_summary_stats(df)

    print("Theme Group Distribution:")
    print(create_theme_group_table(df, column='group_theme').head(20).to_string(index=False))
    print()

    export_tables_to_excel(df, config.FINAL_EXCEL_REPORT)

    logger.info("\n" + "=" * 60)
    logger.info("ANALYSIS COMPLETE")
    logger.info("=" * 60)

    return df

if __name__ == "__main__":
    run()
