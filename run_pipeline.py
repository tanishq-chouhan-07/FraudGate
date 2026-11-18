import os
import sys
import time
import traceback
import argparse
import config

# Ensure this file's directory is importable regardless of CWD.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

STEP_REGISTRY = {
    1: ("step1_transcript_ingestion", "Transcript Ingestion & Cleaning (BigQuery)"),
    2: ("step2_eda", "Consolidation + Exploratory Data Analysis (Activation)"),
    3: ("step3_deduplication", "Layered Transcript Deduplication"),
    4: ("step4_obfuscation", "LLM Input Obfuscation"),
    5: ("step5_1_stage_1", "Stage 1: Event Extraction and Call Summary"),
    6: ("step5_1_stage_1_post_processing", "Stage 1: Post processing which can be consumed for later runs"),
    7: ("step5_2_stage_2_1", "LLM Stage 2 : Part 1"),
    8: ("step5_2_stage_2_2", "LLM Stage 2 : Part 2"),
    9: ("step5_2_pre_context_normalization", "Pre-context Product and Competitor Normalization"),
    10: ("step5_2_stage_2_3", "LLM Stage 2 : Part 3"),
    11: ("step6_output_processing", "Output / Theme Processing"),
}
# Default first step of an end-to-end run when the user does not explicitly
# request Step 1 (see --include-step1 / --from-step / --only-step below).
DEFAULT_FROM_STEP_SKIPPING_INGESTION = 1

def _format_elapsed(seconds: float) -> str:
    hours, remainder = divmod(seconds, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{int(hours):02d}:{int(minutes):02d}:{secs:05.2f}"

def run_step(step_num: int, stop_on_error: bool = True):
    module_name, description = STEP_REGISTRY[step_num]
    print("\n" + "=" * 78)
    print(f"STEP {step_num}: {description}  [{module_name}.py]")
    print("=" * 78)

    start = time.time()
    try:
        module = __import__(module_name)
        result = module.run()
        elapsed = time.time() - start
        print(f"\n--> STEP {step_num} COMPLETE in {_format_elapsed(elapsed)}")
        return True, result
    except Exception as e:
        elapsed = time.time() - start
        print(f"\n--> STEP {step_num} FAILED after {_format_elapsed(elapsed)}: {type(e).__name__}: {e}")
        traceback.print_exc()
        if stop_on_error:
            raise
        return False, None

def main():
    parser = argparse.ArgumentParser(
        description="Run the complete Transcript Analytics pipeline (Step 1 - Step 10).",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--from-step", type=int, default=None, choices=range(1, 12),
                        help="First step to run (1-12). Step 1 requires BigQuery access.")
    parser.add_argument("--to-step", type=int, default=12, choices=range(1, 12),
                        help="Last step to run (1-12). Default: 12.")
    parser.add_argument("--only-step", type=int, default=None, choices=range(1, 12),
                        help="Run only this single step, ignoring --from-step/--to-step/--include-step1.")
    parser.add_argument("--include-step1", action="store_true",
                        help="Legacy explicit Step 1 selection. The default run already starts "
                             "at Step 1; --from-step and --only-step override it.")
    parser.add_argument("--continue-on-error", action="store_true",
                        help="Continue to the next step even if one step raises an exception. "
                             "Default: stop immediately (steps are strictly sequential/dependent).")
    args = parser.parse_args()

    # All configuration (including BASE_PATH) comes straight from config.py --
    # edit the constants there directly if you need a different base folder.
    # Prompt generation belongs to Step 4.  A restart at Steps 5-10 must keep
    # the generated prompt and upstream handoff files intact.
    if args.only_step is not None:
        first_step = args.only_step
    elif args.from_step is not None:
        first_step = args.from_step
    else:
        first_step = DEFAULT_FROM_STEP_SKIPPING_INGESTION
    if first_step <= 4:
        config.cleanup_llm_pipeline_files()
        config.ensure_directories()
        config.update_taxonomy_embedding_model_path()

    print(f"Pipeline BASE_PATH: {config.BASE_PATH}")

    overall_start = time.time()

    if args.only_step is not None:
        steps_to_run = [args.only_step]
    else:
        if args.from_step is not None:
            from_step = args.from_step
        elif args.include_step1:
            from_step = 1
        else:
            from_step = DEFAULT_FROM_STEP_SKIPPING_INGESTION
            print(
                f"NOTE: Step 1 (BigQuery ingestion) skipped by default - starting at "
                f"Step {from_step}. Pass --include-step1 (or --from-step 1 / --only-step 1) "
                f"to (re)run Step 1 and refresh {config.STEP1_CALLS_CSV.name} from BigQuery."
            )
        steps_to_run = list(range(from_step, args.to_step + 1))

    results = {}
    for step_num in steps_to_run:
        if step_num in {9, 10, 11} and results.get(step_num - 1) is False:
            print(
                f"\n--> STEP {step_num} SKIPPED: dependent Step {step_num - 1} failed"
            )
            results[step_num] = False
            continue
        ok, result = run_step(step_num, stop_on_error=not args.continue_on_error)
        results[step_num] = ok

    overall_elapsed = time.time() - overall_start
    print("\n" + "=" * 78)
    print("PIPELINE RUN SUMMARY")
    print("=" * 78)
    for step_num in steps_to_run:
        status = "OK" if results.get(step_num) else "FAILED"
        _, description = STEP_REGISTRY[step_num]
        print(f"  Step {step_num} [{description}]: {status}")
    print(f"\nTotal pipeline execution time: {_format_elapsed(overall_elapsed)}")

    if not all(results.values()):
        sys.exit(1)

if __name__ == "__main__":
    main()
