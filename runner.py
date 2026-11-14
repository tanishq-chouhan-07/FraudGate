import csv
import json
import re
from pathlib import Path
import time

BASE_DIR = Path(
    r"C:\Users\nchau74\Downloads\spt-ds-522-sales-planning-performance"
    r"\end_to_end_pipeline_mvp1\call2_post_normalization_run"
)

INPUT_JSONL = BASE_DIR / "event_outcome_text_obfuscated_transcript_stage_2_1.jsonl"
PRODUCT_MAPPING_CSV = BASE_DIR / "canonicalized_mapping.csv"
COMPETITOR_MAPPING_CSV = BASE_DIR / "competitor_mapping.csv"

OUTPUT_DIR = BASE_DIR / "prompt"
OUTPUT_JSONL = OUTPUT_DIR / "filtered_events_with_mappings.jsonl"


def load_product_mappings(csv_path):
    call_mapping = {}
    global_mapping = {}

    with csv_path.open("r", encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            call_id = str(row["call_id"])
            product_index = row["product_index"]
            canonical_proxy = f'__{row["canonical_id"]}__'
            surface_form = row["surface_form"]

            # Mapping for the same call
            call_mapping[(call_id, product_index)] = surface_form
            call_mapping[(call_id, canonical_proxy)] = surface_form
            call_mapping[(call_id, row["canonical_id"])] = surface_form

            # Fallback mapping from the complete CSV
            global_mapping.setdefault(product_index, surface_form)
            global_mapping.setdefault(canonical_proxy, surface_form)
            global_mapping.setdefault(row["canonical_id"], surface_form)

    return call_mapping, global_mapping


def load_competitor_mappings(csv_path):
    competitor_mapping = {}

    with csv_path.open("r", encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            competitor_index = row["competitor_index"]
            canonical_proxy = f'__{row["canonical_id"]}__'
            restore_form = row["restore_form"]

            competitor_mapping.setdefault(competitor_index, restore_form)
            competitor_mapping.setdefault(canonical_proxy, restore_form)
            competitor_mapping.setdefault(row["canonical_id"], restore_form)

    return competitor_mapping


PRODUCT_PROXY_PATTERN = re.compile(
    r"(?:\[~p\d+~\]|__)?prd_gx\d+(?:__)?"
)

COMPETITOR_PROXY_PATTERN = re.compile(
    r"(?:\[~c\d+~\]|__)?cmpt_gx\d+(?:__)?"
)

CANONICAL_PROXY_PATTERN = re.compile(
    r"(?:prd|cmpt)_gx\d+"
)


def extract_proxies(value, pattern):
    if not isinstance(value, str):
        return []

    proxies = pattern.findall(value)

    # Remove duplicate proxies while keeping their original order
    return list(dict.fromkeys(proxies))


def find_product_mapping(
    call_id,
    proxy,
    call_mapping,
    global_mapping,
):
    canonical_match = CANONICAL_PROXY_PATTERN.search(proxy)
    canonical_proxy = canonical_match.group() if canonical_match else proxy
    wrapped_proxy = f"__{canonical_proxy}__"

    # First search within the same call
    value = call_mapping.get((str(call_id), proxy))

    if value is None:
        value = call_mapping.get((str(call_id), canonical_proxy))

    if value is None:
        value = call_mapping.get((str(call_id), wrapped_proxy))

    # If not found, search the complete CSV
    if value is None:
        value = global_mapping.get(proxy)

    if value is None:
        value = global_mapping.get(canonical_proxy)

    if value is None:
        value = global_mapping.get(wrapped_proxy)

    return value


def find_competitor_mapping(proxy, competitor_mapping):
    canonical_match = CANONICAL_PROXY_PATTERN.search(proxy)
    canonical_proxy = canonical_match.group() if canonical_match else proxy
    wrapped_proxy = f"__{canonical_proxy}__"

    # First search using the complete competitor proxy
    value = competitor_mapping.get(proxy)

    # If not found, search using its canonical proxy
    if value is None:
        value = competitor_mapping.get(canonical_proxy)

    if value is None:
        value = competitor_mapping.get(wrapped_proxy)

    return value


def filter_events(events):
    filtered_events = []
    product_proxies = []
    competitor_proxies = []

    for event in events:
        filtered_event = {
            "event_id": event.get("event_id"),
            "product_feature_mentions": event.get(
                "product_feature_mentions"
            ),
            "competitor_name": event.get("competitor_name"),
            "competitor_context_text": event.get(
                "competitor_context_text"
            ),
        }

        filtered_events.append(filtered_event)

        product_proxies.extend(
            extract_proxies(
                event.get("product_feature_mentions"),
                PRODUCT_PROXY_PATTERN,
            )
        )

        competitor_proxies.extend(
            extract_proxies(
                event.get("competitor_name"),
                COMPETITOR_PROXY_PATTERN,
            )
        )

    product_proxies = list(dict.fromkeys(product_proxies))
    competitor_proxies = list(dict.fromkeys(competitor_proxies))

    return filtered_events, product_proxies, competitor_proxies


def process_call(
    record,
    product_call_mapping,
    product_global_mapping,
    competitor_mapping,
):
    call_id = str(record["call_id"])

    llm_response = json.loads(record["llm_response"])
    events = llm_response.get("events", [])

    (
        filtered_events,
        product_proxies,
        competitor_proxies,
    ) = filter_events(events)

    filtered_product_mapping = {}

    for proxy in product_proxies:
        value = find_product_mapping(
            call_id,
            proxy,
            product_call_mapping,
            product_global_mapping,
        )

        if value is not None:
            filtered_product_mapping[proxy] = value

    filtered_competitor_mapping = {}

    for proxy in competitor_proxies:
        value = find_competitor_mapping(
            proxy,
            competitor_mapping,
        )

        if value is not None:
            filtered_competitor_mapping[proxy] = value

    filtered_response = {
        "events": filtered_events,
        "mapping": {
            "product": filtered_product_mapping,
            "competitor": filtered_competitor_mapping,
        },
    }

    output_record = {
        "call_id": record["call_id"],
        "events": filtered_events,
        "mapping": {
            "product": filtered_product_mapping,
            "competitor": filtered_competitor_mapping,
        },
    }

    stats = {
        "events": len(filtered_events),
        "product_proxies": len(product_proxies),
        "product_mapped": len(filtered_product_mapping),
        "competitor_proxies": len(competitor_proxies),
        "competitor_mapped": len(filtered_competitor_mapping),
    }

    return output_record, stats


def main():
    start_time = time.perf_counter()

    product_call_mapping, product_global_mapping = (
        load_product_mappings(PRODUCT_MAPPING_CSV)
    )
    competitor_mapping = load_competitor_mappings(
        COMPETITOR_MAPPING_CSV
    )

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    totals = {
        "calls": 0,
        "failed": 0,
        "events": 0,
        "product_proxies": 0,
        "product_mapped": 0,
        "competitor_proxies": 0,
        "competitor_mapped": 0,
    }

    with INPUT_JSONL.open(
        "r", encoding="utf-8-sig"
    ) as input_file, OUTPUT_JSONL.open(
        "w", encoding="utf-8", newline="\n"
    ) as output_file:

        for line_number, line in enumerate(input_file, start=1):
            if not line.strip():
                continue

            record = None

            try:
                record = json.loads(line)

                filtered_record, stats = process_call(
                    record,
                    product_call_mapping,
                    product_global_mapping,
                    competitor_mapping,
                )

                output_file.write(
                    json.dumps(
                        filtered_record,
                        ensure_ascii=False,
                    )
                    + "\n"
                )

            except Exception as error:
                totals["failed"] += 1
                call_id = (
                    record.get("call_id", "unknown")
                    if isinstance(record, dict)
                    else "unknown"
                )

                print(
                    f"ERROR | line: {line_number} | "
                    f"call_id: {call_id} | {error}"
                )
                continue

            totals["calls"] += 1

            for key in stats:
                totals[key] += stats[key]

            product_missing = (
                stats["product_proxies"]
                - stats["product_mapped"]
            )
            competitor_missing = (
                stats["competitor_proxies"]
                - stats["competitor_mapped"]
            )

            print(
                f"[{totals['calls']}] "
                f"call_id: {record['call_id']} | "
                f"events: {stats['events']}"
            )
            print(
                f"    Product: "
                f"{stats['product_proxies']} proxies | "
                f"{stats['product_mapped']} mapped | "
                f"{product_missing} missing"
            )
            print(
                f"    Competitor: "
                f"{stats['competitor_proxies']} proxies | "
                f"{stats['competitor_mapped']} mapped | "
                f"{competitor_missing} missing"
            )

    product_missing_total = (
        totals["product_proxies"]
        - totals["product_mapped"]
    )
    competitor_missing_total = (
        totals["competitor_proxies"]
        - totals["competitor_mapped"]
    )
    elapsed_time = time.perf_counter() - start_time

    print("\nRun completed")
    print("-------------")
    print(f"Calls processed: {totals['calls']}")
    print(f"Calls failed: {totals['failed']}")
    print(f"Total events: {totals['events']}")
    print(
        f"Product proxies: {totals['product_proxies']} | "
        f"mapped: {totals['product_mapped']} | "
        f"missing: {product_missing_total}"
    )
    print(
        f"Competitor proxies: "
        f"{totals['competitor_proxies']} | "
        f"mapped: {totals['competitor_mapped']} | "
        f"missing: {competitor_missing_total}"
    )
    print(f"Time taken: {elapsed_time:.2f} seconds")
    print(f"Output: {OUTPUT_JSONL}")


if __name__ == "__main__":
    main()
