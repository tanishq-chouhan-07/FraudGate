import json
from pathlib import Path

def prompt_generator(prompt_inputs):
    """
    Build one call-level normalization prompt containing all Call 1 events.

    Required prompt_inputs:
    - call_id
    - events
    - formatted_mappings
    - formatted_competitor_mappings
    - transcript

    Optional:
    - at_work_canonical_name
    """

    if not isinstance(prompt_inputs, dict):
        raise TypeError("prompt_inputs must be a dictionary")

    folder_path = Path(r"C:\Users\nchau74\Downloads\spt-ds-522-sales-planning-performance\end_to_end_pipeline_mvp1\call2_post_normalization_run\prompt")

    folder_path.mkdir(parents=True, exist_ok=True)

    file_path = folder_path / "input.txt"

    with open(file_path, "w", encoding="utf-8") as f:
        json.dump(prompt_inputs, f, indent=2, ensure_ascii=False)

    required_keys = {
        "call_id",
        "events",
        "formatted_mappings",
        "formatted_competitor_mappings",
        "transcript",
    }

    missing_keys = required_keys.difference(prompt_inputs)
    if missing_keys:
        raise KeyError(
            f"Missing required prompt_inputs keys: {sorted(missing_keys)}"
        )

    events = prompt_inputs["events"]
    if not isinstance(events, list):
        raise TypeError("events must be a list")

    call_id = str(prompt_inputs["call_id"])
    formatted_mappings = str(
        prompt_inputs["formatted_mappings"] or
        "(No product mappings required)"
    )
    formatted_competitor_mappings = str(
        prompt_inputs["formatted_competitor_mappings"] or
        "(No competitor mappings required)"
    )
    transcript = str(prompt_inputs["transcript"] or "")
    at_work_canonical_name = str(
        prompt_inputs.get("at_work_canonical_name") or "Amex @Work"
    )

    events_json = json.dumps(
        events,
        ensure_ascii=False,
        indent=2,
    )
    example_event_key = (
        str(events[0].get("event_key") or f"{call_id}:0")
        if events else f"{call_id}:0"
    )

    prompt = f"""

    PRODUCT AND COMPETITOR NORMALIZATION FOR CALL 1 EVENTS

    ROLE

    You are a context-aware product, feature, and competitor normalization engine.

    You receive one complete call containing multiple Call 1 events.

    Use the complete call for call-level understanding, but make normalization
    decisions separately for each event.

    Never copy or move a product, feature, or competitor from one event into
    another event.

    The values present in product_feature_mentions and competitor_name are
    candidate extractions. They are not automatically valid entities.

    For every event, answer two questions:


    1. Is the extracted value genuinely a product, feature, or competitor in this event’s context?.
    2. If it is valid, what approved canonical value should it use?.

    Return one combined call-level JSON response containing event-level results.

    An event may contain zero, one, or multiple normalized products or
    competitors.

    EVIDENCE RULES

    Use evidence in this order:


    1. The event’s event_context.
    2. The event’s discussion_topic.
    3. The event’s reason_text.
    4. The event’s competitor context fields.
    5. The supplied mappings.
    6. The full transcript only when event-level evidence is insufficient.

    The full transcript is fallback context only.

    Do not use the transcript to:


    • Extract a new entity.
    • Add an entity that was not present in the event.
    • Move an entity from one event to another.
    • Change an unrelated event.
    • Guess an identity without evidence.

    Always use the exact input event_key in the response.

    Never output:


    • Product proxy tokens.
    • Competitor proxy tokens.
    • Internal occurrence wrappers.
    • PII redaction placeholders.
    • Invented company names.
    • Invented product names.

    STATUS VALUES

    Use only these statuses:

    VALID

    Use VALID when one or more supported normalized values are returned.

    EXCLUDED_NOT_ENTITY

    Use EXCLUDED_NOT_ENTITY when the extraction is not a genuine product,
    feature, or competitor in that event.

    Examples include:


    • Ordinary conversation words.
    • Verbs.
    • Person names.
    • Employer references.
    • Unrelated companies.
    • Broken speech-to-text fragments.

    UNCERTAIN

    Use UNCERTAIN when the event contains a possible entity but the evidence is
    not sufficient to select an approved canonical value.

    Return an empty normalized array for an uncertain candidate.

    NO_CANDIDATE

    Use NO_CANDIDATE when the corresponding input field is blank.

    Return an empty normalized array.

    Never place status labels such as the following inside normalized arrays:


    • not_a_competitor.
    • unknown_competitor.
    • UNCERTAIN.
    • EXCLUDED_NOT_ENTITY.
    • NO_CANDIDATE.

    PRODUCT AND FEATURE VALIDATION

    A product is a named card, card type, program, platform, or business solution.

    A feature is a capability, benefit, service, or functionality associated with
    a valid product.

    Validate the candidate before normalizing it.

    Do not treat general words as products merely because they were extracted.

    Examples of values that must be excluded unless the event clearly establishes
    a real product identity include:


• meeting.
• first.
• row.
• pc.
• finally.
• also.
• group.
• corporate.
• business.
• personal.
• card.
• account.

A candidate such as corporate, business, card, or account may only be
normalized when the surrounding event clearly establishes an actual card,
program, or product discussion.

Preserve meaningful relationships using:

Product : feature

For example:


• Corporate Card : company liability.
• Membership Rewards : enrollment.
• Business Gold : rewards.

An event can contain multiple normalized values.

Remove duplicate equivalent values within the same event.

Do not convert a competitor product into an Amex product.

PRODUCT NORMALIZATION RULES

Apply the first clearly supported rule.


1. At Work / @Work variations:{at_work_canonical_name}.
2. Generic Amex card or program references:General Reference.
3. Emburse Spend / Spend Plus variations:Emburse.
4. 1 AP / 1AP / 1 solution variations:One AP.
5. Gold products:.
◦ Explicit Corporate Gold -> Corporate Gold.
◦ Generic Gold -> Business Gold.
6. Platinum products:.
◦ Explicit Corporate Platinum -> Corporate Platinum.
◦ Generic Platinum -> Business Platinum.
◦ Explicit Personal Platinum remains a personal product.
7. Green products:.
◦ Explicit Business Green -> Business Green Card.
◦ Corporate Green or generic Green -> Corporate Card.
8. Corporate card or corporate program references:Corporate Card.
9. Graphite variations:Graphite.
10. Virtual card ecosystem variations:Virtual Cards.
11. Membership Rewards variations:Membership Rewards.
1. Bare lounge-access or airport-lounge references:Travel.

If no approved rule or supplied product mapping clearly supports the
candidate, return UNCERTAIN.

Do not preserve an unsupported word as a new product merely by changing its
case or punctuation.

COMPETITOR VALIDATION

Validate the conversational role before normalizing the competitor name.

A company, bank, or platform is a relevant competitor when the event discusses
it as:


• A current provider.
• A current card provider.
• An evaluated alternative.
• A competing product.
• A comparison.
• A replacement solution.
• A payment or expense-management platform being considered.

A company name is not automatically a competitor when the event refers to:


• Previous employment.
• Employment history.
• A person’s name.
• An unrelated example.
• A commercial banking relationship unrelated to the discussed solution.
• A travel partner.
• A hotel or airline benefit.
• A general vendor.
• A verb or common noun.

Examples:


• I previously worked for JP Morgan-> EXCLUDED_NOT_ENTITY.
• We currently use JP Morgan cards-> valid competitor context.
• I will chase the payment-> EXCLUDED_NOT_ENTITY.
• We are comparing Chase with our current card-> valid competitor context.

American Express, Amex, AmEx, AXP, and other American Express variants are
never competitors.

COMPETITOR CANONICALIZATION

Use the supplied competitor mapping for approved canonical names.

Normalize:


• Case.
• Spacing.
• Punctuation.
• Common abbreviations.
• Legal suffixes.
• Clear speech-to-text variations.

Only normalize when identity is supported by the event context.

Examples:


• center.
• Center card.
• Center platform.

may all become:

Center

when the event clearly refers to the same approved company.

A phonetic form such as brakes or breaks may become:

Brex

only when:


1. Brex is present in the supplied approved competitor mapping, and.
2. The event clearly discusses the business-card or expense-managementcompany..

A phonetic match alone is not sufficient.

If the candidate is a genuine company but an approved canonical identity
cannot be selected, return:


• An empty normalized competitor array.
• Status UNCERTAIN.

Never invent a new canonical competitor name.

CONSISTENCY RULE

When two valid mentions in this call clearly refer to the same approved entity,
use exactly the same canonical value.

For example:


• Center.
• center card.
• Center platform.

must all use Center when the contexts establish the same entity.

Context can still change whether the mention is relevant.

For example:


• JP Morgan as a current card provider may be valid..
• JP Morgan as a previous employer must be excluded..

PRODUCT PROXY MAPPINGS

Mapping format:

original term -> proxy token

Proxy tokens have already been restored in the event input. Use these mappings
only as supporting reference.

{formatted_mappings}

APPROVED COMPETITOR MAPPINGS

Mapping format:

observed surface form -> proxy token -> competitor key -> canonical name

Use the canonical name from this mapping.

{formatted_competitor_mappings}

CALL ID

{call_id}

CALL 1 EVENTS

Each event contains its own stable event_key.

{events_json}

FULL TRANSCRIPT

Use only as fallback evidence.

{transcript}

OUTPUT REQUIREMENTS

Return strict JSON only.

Do not return:


• Markdown.
• Explanations outside JSON.
• QA notes.
• Additional keys outside the required structure.

Use this structure:

{{
  "call_id": "{call_id}",
  "event_normalization": [
    {{
      "event_key": "{example_event_key}",
      "normalized_product_feature_values": [
        "Corporate Card : company liability"
      ],
      "product_status": "VALID",
      "product_reason": "Supported by this event’s product discussion",
      "normalized_competitor_values": [],
      "competitor_status": "NO_CANDIDATE",
      "competitor_reason": ""
    }}
  ]
}}

FINAL OUTPUT RULES

• Use the exact input event_key..
• Return at most one result object for each event..
• Return a result for every input event when possible..
• Product arrays may contain zero, one, or multiple normalized values..
• Competitor arrays may contain zero, one, or multiple normalized values..
• Blank product input:.
◦ normalized_product_feature_values = [].
◦ product_status = "NO_CANDIDATE".
• Blank competitor input:.
◦ normalized_competitor_values = [].
◦ competitor_status = "NO_CANDIDATE".
• Invalid extraction:.
◦ Empty normalized array.
◦ Status EXCLUDED_NOT_ENTITY.
• Unclear extraction:.
◦ Empty normalized array.
◦ Status UNCERTAIN.
• A nonempty normalized array requires status VALID..
• Never return proxy tokens or redaction placeholders..
• Never invent a canonical product or competitor..
    """.strip()


    return prompt
