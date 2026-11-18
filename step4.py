import re
import os
from contextlib import contextmanager

import numpy as np
import pandas as pd

from common_utils import transcript_to_line_dict
from common_utils import build_anchor_uidx_mapping
import config
from prompt_definition import prompt_generator
from prompt_definition_2 import prompt_generator
from call_1_event_and_conversation_understanding import prompt_generator_stage_2_1
from call_2_atomic_business_signals_extraction  import prompt_generator_stage_2_2
from call_3_contextual_understanding import prompt_generator_stage_2_3

import logging
config.setup_logging(log_path = config.LOG_FILE)
logger = logging.getLogger("Step 4 : Obfuscation")

from obfuscation_patterns import COMPILED_PATTERNS
from competitor_patterns import (
    build_competitor_mapping_dynamic,
    obfuscate_competitor_corpus,
)
from indexing_contracts import (
    ENTITY_IDENTITY_COLUMNS,
    PRODUCT_MAPPING_COLUMNS,
    product_token,
)

pd.set_option("display.float_format", lambda x: "%.4f" % x)
pd.set_option("display.max_columns", None)
pd.set_option("display.max_rows", 100)

@contextmanager
def tqdm_joblib(tqdm_object):
    from joblib import parallel

    class TqdmBatchCompletionCallback(parallel.BatchCompletionCallBack):
        def __call__(self, *args, **kwargs):
            tqdm_object.update(n=self.batch_size)
            return super().__call__(*args, **kwargs)

    old_callback = parallel.BatchCompletionCallBack
    parallel.BatchCompletionCallBack = TqdmBatchCompletionCallback
    try:
        yield tqdm_object
    finally:
        parallel.BatchCompletionCallBack = old_callback
        tqdm_object.close()

# ---------------------------------------------------------------------------
# Data preparation
# ---------------------------------------------------------------------------
def load_and_prepare_llm_input(call_duration_threshold=None) -> pd.DataFrame:
    """Load Step 3's deduplicated output, apply the duration filter, assign
    synthetic interaction / account cross-reference ids, and sanitize braces.
    """
    call_duration_threshold = config.CALL_DURATION_THRESHOLD_SEC

    # Step 3 (config.DEDUP_RESULT_CSV) writes: transcript_id, strt_ts,
    # call_duration, transcript_text.
    df_all_calls = pd.read_csv(config.DEDUP_RESULT_CSV).rename(columns={
        "transcript_id": "call_id", "transcript_text": "text", "call_dt": "call_date",
    })
    df_all_calls["call_date"] = pd.to_datetime(df_all_calls["call_date"], format="mixed")
    df_all_calls["call_id"] = df_all_calls["call_id"].astype(int)

    logger.info(f"Shape before duration filter : {df_all_calls.shape}")

    def clean_df(df):
        if "Unnamed: 0" in df.columns:
            df = df.drop(columns="Unnamed: 0")
        df = df.drop_duplicates()
        df = df[df["text"].notna()].reset_index(drop=True)
        return df

    df_all_calls_filtered = clean_df(
        df_all_calls[df_all_calls["call_duration"] > call_duration_threshold].copy()
    ).reset_index(drop=True)

    df_all_calls_filtered["call_date"] = pd.to_datetime(df_all_calls_filtered["call_date"]).dt.date
    df_all_calls_filtered["text"] = df_all_calls_filtered["text"].str.lower()

    df_all_calls_filtered["interaction_id"] = np.random.randint(
        1_000_000, 9_999_999, size=len(df_all_calls_filtered)
    )
    df_all_calls_filtered["acct_cust_xref_id"] = np.random.randint(
        100_000_000, 999_999_999, size=len(df_all_calls_filtered)
    )

    llm_input = df_all_calls_filtered.rename(columns={"call_date": "ts"})
    llm_input = llm_input[["call_id", "interaction_id", "acct_cust_xref_id", "ts", "call_duration", "text"]]
    llm_input["text"] = llm_input["text"].str.replace("{", "[", regex=False).str.replace("}", "]", regex=False)

    return llm_input.reset_index(drop=True)

# ---------------------------------------------------------------------------
# Method 1: dynamic surface-form discovery (regex-driven)
# ---------------------------------------------------------------------------
def _resolve_product_overlaps(matches):
    """Keep the longest product match when candidate spans overlap."""
    matches = sorted(
        matches,
        key=lambda item: (item["start"], -(item["end"] - item["start"])),
    )
    resolved = []
    occupied = set()
    for match in matches:
        span = set(range(match["start"], match["end"]))
        if span and not span & occupied:
            resolved.append(match)
            occupied.update(span)
    return resolved

def extract_surface_forms(args):
    """Return every resolved product occurrence with its transcript offsets."""
    transcript_index, text = args
    matches = []
    if pd.isna(text):
        return matches
    text = str(text)
    for pattern_id, pattern in enumerate(COMPILED_PATTERNS):
        for match in pattern.finditer(text):
            raw_span = text[match.start():match.end()]
            leading = len(raw_span) - len(raw_span.lstrip())
            trailing = len(raw_span) - len(raw_span.rstrip())
            start = match.start() + leading
            end = match.end() - trailing
            surface_form = text[start:end]
            if len(surface_form) >= 3:
                matches.append({
                    "transcript_index": transcript_index,
                    "surface_form": surface_form,
                    "start": start,
                    "end": end,
                    "pattern_id": pattern_id,
                })
    return _resolve_product_overlaps(matches)

def build_canonical_mapping_dynamic(llm_input_sample: pd.DataFrame, n_jobs=None) -> pd.DataFrame:
    """Build an occurrence-level product map with per-identity counters."""
    from joblib import Parallel, delayed
    from tqdm.auto import tqdm

    n_jobs = n_jobs or max(1, (os.cpu_count() or 1) - 5)
    logger.info(f"Total CPU cores available : {os.cpu_count()}")
    logger.info(f"Cores used for processing : {n_jobs}")

    tasks = [(idx, text) for idx, text in llm_input_sample["text_comp_obs"].items()]
    logger.info(f"Total documents to process  : {len(tasks):,}")

    with tqdm_joblib(tqdm(total=len(tasks), desc="Extracting surface forms", unit="doc")):
        results_cn = Parallel(n_jobs=n_jobs, backend="threading", verbose=0)(
            delayed(extract_surface_forms)(task_) for task_ in tasks
        )

    occurrences = [
        occurrence
        for matches in tqdm(
            results_cn, desc="Combining product occurrences", unit="result"
        )
        for occurrence in matches
    ]

    normalized_surfaces = sorted({
        re.sub(r"\s+", " ", occurrence["surface_form"].strip().lower())
        for occurrence in occurrences
    })
    surface_to_id = {
        surface: f"prd_gx{index:03d}"
        for index, surface in enumerate(normalized_surfaces, start=1)
    }

    mention_counts = {}
    rows = []
    for occurrence in occurrences:
        surface_key = re.sub(
            r"\s+", " ", occurrence["surface_form"].strip().lower()
        )
        canonical_id = surface_to_id[surface_key]
        mention_counts[canonical_id] = mention_counts.get(canonical_id, 0) + 1
        transcript_index = occurrence["transcript_index"]
        rows.append({
            "surface_form": occurrence["surface_form"],
            "canonical_id": canonical_id,
            "product_index": product_token(
                mention_counts[canonical_id], canonical_id
            ),
            "transcript_index": transcript_index,
            "call_id": llm_input_sample.iloc[transcript_index].get("call_id"),
            "start": occurrence["start"],
            "end": occurrence["end"],
            "pattern_id": occurrence["pattern_id"],
        })

    surface_df = pd.DataFrame(rows, columns=PRODUCT_MAPPING_COLUMNS)
    if not surface_df.empty:
        if surface_df["product_index"].duplicated().any():
            raise ValueError("Product occurrence tokens must be unique")
        for canonical_id, group in surface_df.groupby("canonical_id", sort=False):
            expected = [
                product_token(index, canonical_id)
                for index in range(1, len(group) + 1)
            ]
            if group["product_index"].tolist() != expected:
                raise ValueError(
                    f"Non-sequential product indexes for {canonical_id}"
                )

    config.CANONICAL_MAPPING_CSV.parent.mkdir(parents=True, exist_ok=True)
    surface_df.to_csv(config.CANONICAL_MAPPING_CSV, index=False)
    logger.info(f"\nCanonicalized mapping file generated: {config.CANONICAL_MAPPING_CSV}")
    logger.info(f"Product occurrences : {len(surface_df):,}")
    logger.info(f"Canonical product IDs : {surface_df['canonical_id'].nunique():,}")

    return surface_df

# ---------------------------------------------------------------------------
# Obfuscation worker (applies the mapping to every transcript)
# ---------------------------------------------------------------------------
def obfuscate_transcript(args):
    """Replace mapped product occurrences using their exact indexed tokens."""
    transcript_id, text, occurrence_rows = args

    if pd.isna(text):
        return transcript_id, text, []

    text = str(text)
    ledger_rows = []
    for occurrence in sorted(
        occurrence_rows, key=lambda row: row["start"], reverse=True
    ):
        start, end = int(occurrence["start"]), int(occurrence["end"])
        original = text[start:end]
        if original.lower() != str(occurrence["surface_form"]).lower():
            raise ValueError(
                f"Product occurrence offset mismatch in transcript {transcript_id}"
            )
        proxy = occurrence["product_index"]
        text = text[:start] + proxy + text[end:]
        ledger_rows.append({
            "transcript_id": transcript_id,
            "proxy": proxy,
            "canonical_id": occurrence["canonical_id"],
            "original_text": original,
            "start": start,
            "end": end,
        })

    return transcript_id, text, ledger_rows

def obfuscate_corpus(llm_input_sample: pd.DataFrame, df_mapping: pd.DataFrame, n_jobs=None):
    """Apply the canonical mapping to every row of llm_input_sample["text"].

    Returns (df_all_calls_obs, ledger_df) - the obfuscated corpus and a
    per-replacement audit ledger.
    """
    from joblib import Parallel, delayed
    from tqdm.auto import tqdm

    n_jobs = n_jobs or max(1, (os.cpu_count() or 1) - 5)

    mapping_df = df_mapping[
        df_mapping["canonical_id"].notna() & (df_mapping["canonical_id"] != "")
    ].copy()

    logger.info(f"Product occurrences loaded : {len(mapping_df):,}")
    logger.info(f"Canonical IDs              : {mapping_df['canonical_id'].nunique():,}")

    df_all_calls_obs = llm_input_sample.reset_index(drop=True)
    texts = df_all_calls_obs["text_comp_obs"].tolist()
    occurrences_by_transcript = {
        int(transcript_index): group.to_dict("records")
        for transcript_index, group in mapping_df.groupby(
            "transcript_index", sort=False
        )
    }
    tasks = [
        (idx, text, occurrences_by_transcript.get(idx, []))
        for idx, text in enumerate(texts)
    ]
    logger.info(f"Total transcripts to process : {len(tasks):,}")

    with tqdm_joblib(tqdm(total=len(tasks), desc="Obfuscating transcripts", unit="doc")):
        results_obs = Parallel(n_jobs=n_jobs, backend="threading", verbose=0)(
            delayed(obfuscate_transcript)(task_) for task_ in tasks
        )

    obfuscated_texts = {tid: obf_text for tid, obf_text, _ in results_obs}
    df_all_calls_obs["text_obfuscated"] = [obfuscated_texts[i] for i in range(len(df_all_calls_obs))]

    ledger_rows_all = []
    for _, _, ledger_rows in results_obs:
        ledger_rows_all.extend(ledger_rows)
    ledger_df = pd.DataFrame(ledger_rows_all)
    if len(ledger_df) != len(mapping_df):
        raise ValueError(
            "Product occurrence mapping count does not match obfuscation ledger"
        )

    df_all_calls_obs = df_all_calls_obs.rename(
        columns={"text": "text_original"})

    df_all_calls_obs["text_original_inlinedict"] = df_all_calls_obs["text_original"].apply(transcript_to_line_dict)
    df_all_calls_obs["text_original_inlinedict"] = df_all_calls_obs["text_original_inlinedict"].astype(str)
    df_all_calls_obs["text_original_inlinedict"] = (
        df_all_calls_obs["text_original_inlinedict"].str.replace("{", "[", regex=False).str.replace("}", "]", regex=False)
    )

    df_all_calls_obs["text"] = df_all_calls_obs["text_obfuscated"].apply(transcript_to_line_dict)
    df_all_calls_obs["text"] = df_all_calls_obs["text"].astype(str)
    df_all_calls_obs["text"] = (
        df_all_calls_obs["text"].str.replace("{", "[", regex=False).str.replace("}", "]", regex=False)
    )

    logger.info("\nObfuscation complete.")
    logger.info(f"Transcripts processed : {len(df_all_calls_obs):,}")
    logger.info(f"Replacements made     : {len(ledger_df):,}")

    return df_all_calls_obs.drop(
        columns = [
            'text_original',
            'text_original_inlinedict',
            'text_obfuscated',
            'text_comp_obs',
            ]), ledger_df, df_all_calls_obs

def build_prompt_inputs(df_mapping: pd.DataFrame, competitor_mapping: pd.DataFrame) -> dict:
    """Prepare every dynamic value required by the prompt generator.

    Prompt-specific data preparation belongs here so prompt_generator() only
    formats the final prompt text.
    """
    canonical_mapping = dict(
        zip(df_mapping["surface_form"], df_mapping["canonical_id"])
    )
    formatted_mappings = "\n".join(
        f"{surface_form}: {canonical_id}"
        for surface_form, canonical_id in canonical_mapping.items()
    )
    formatted_product_mappings = "\n".join(
        f"{row.product_index} -> {row.surface_form}"
        for row in df_mapping[["product_index", "surface_form"]]
        .drop_duplicates()
        .itertuples(index=False)
    ) or "(No indexed product mappings supplied)"

    if competitor_mapping is not None and not competitor_mapping.empty:
        required_cols = {
            "surface_form", "canonical_id", "competitor_key", "restore_form"
        }
        if required_cols.issubset(competitor_mapping.columns):
            mapping_rows = competitor_mapping[
                ["surface_form", "canonical_id", "competitor_key", "restore_form"]
            ].drop_duplicates().sort_values(
                ["canonical_id", "surface_form"], ignore_index=True
            )
            formatted_competitor_mappings = "\n".join(
                f"{row.surface_form} -> {row.canonical_id} -> "
                f"{row.competitor_key} -> {row.restore_form}"
                for row in mapping_rows.itertuples(index=False)
            )
        else:
            formatted_competitor_mappings = (
                "(Competitor mapping dataframe has an unexpected schema)"
            )
    else:
        formatted_competitor_mappings = "(No observed competitor proxy mappings supplied)"

    return {
        "formatted_mappings": formatted_mappings,
        "formatted_product_mappings": formatted_product_mappings,
        "formatted_product_normalization": (
            "(No product normalization registry supplied by the indexing stage)"
        ),
        "formatted_competitor_mappings": formatted_competitor_mappings,
    }

# ---------------------------------------------------------------------------
# Main pipeline entry point
# ---------------------------------------------------------------------------
def run(mapping_method: str = "dynamic"):
    """Run the full Step 4 obfuscation pipeline end-to-end.

    Parameters
    ----------
    mapping_method : "dynamic". Static mapping is not supported.

    Returns the obfuscated dataframe (also saved to
    `config.OBFUSCATED_TEXT_CSV` and `config.LLM_INPUT_DATA_CSV`).
    """
    config.ensure_directories()
    if mapping_method != "dynamic":
        raise ValueError("Only mapping_method='dynamic' is supported")

    llm_input_sample = load_and_prepare_llm_input()
    logger.info(f"Prepared LLM input shape: {llm_input_sample.shape}")

    logger.info("Building Competitor Mappings...")
    competitor_mapping = build_competitor_mapping_dynamic(llm_input_sample)
    competitor_obfuscated_input = obfuscate_competitor_corpus(
        llm_input_sample, competitor_mapping
    )
    competitor_obfuscated_input.to_csv('obfuscated_output_.csv', index=False)
    logger.info("Competitor Mappings Built")

    df_mapping = build_canonical_mapping_dynamic(competitor_obfuscated_input)

    df_all_calls_obs, ledger_df, df_all_calls_obs_4textcls = obfuscate_corpus(competitor_obfuscated_input, df_mapping)

    # The standard inference configuration reads roi_text. Until the optional
    # ROI-selection stage runs, use the complete indexed transcript as its
    # value. Keep text as well because other pipeline stages depend on it.
    df_all_calls_obs["roi_text"] = df_all_calls_obs["text"]
    df_all_calls_obs_4textcls["roi_text"] = df_all_calls_obs_4textcls["text"]

    config.OBFUSCATED_TEXT_CSV.parent.mkdir(parents=True, exist_ok=True)
    config.LLM_INPUT_DATA_CSV.parent.mkdir(parents=True, exist_ok=True)

    df_all_calls_obs_4textcls.to_csv(config.OBFUSCATED_TEXT_CSV_5TXT, index=False)
    df_all_calls_obs.to_csv(config.OBFUSCATED_TEXT_CSV, index=False)
    df_all_calls_obs.to_csv(config.LLM_INPUT_DATA_CSV, index=False)

    logger.info(f"Saved: {config.OBFUSCATED_TEXT_CSV}")
    logger.info(f"Saved: {config.LLM_INPUT_DATA_CSV}")
    logger.info(f"Output dataframe shape: {df_all_calls_obs.shape}")

    logger.info("Generating the prompt...... ")

    prompt_inputs = build_prompt_inputs(
        df_mapping=df_mapping,
        competitor_mapping=competitor_mapping,
    )

    # for stage 2 (broken prompts)
    prompt_gen_stage_2_1 = prompt_generator_stage_2_1(prompt_inputs)
    prompt_gen_stage_2_2 = prompt_generator_stage_2_2(prompt_inputs)
    prompt_gen_stage_2_3 = prompt_generator_stage_2_3(prompt_inputs)

    # ----------------
    with open(config.PROMPT_SAVE_PATH_STAGE_2_1, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_1)

    with open(config.LLM_PROMPT_PATH_STAGE_2_1, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_1)

    # ----------------
    with open(config.PROMPT_SAVE_PATH_STAGE_2_2, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_2)

    ## Save the prompt to file
    with open(config.LLM_PROMPT_PATH_STAGE_2_2, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_2)

    # ----------------
    with open(config.PROMPT_SAVE_PATH_STAGE_2_3, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_3)

    with open(config.LLM_PROMPT_PATH_STAGE_2_3, 'w', encoding="utf-8") as file:
        file.write(prompt_gen_stage_2_3)

    logger.info("Prompt Generated and Saved. ")

    return df_all_calls_obs

if __name__ == "__main__":
    run(mapping_method="dynamic")
