import json

def prompt_generator(prompt_inputs):
    """
    Build the product and competitor normalization prompt.

    Required prompt_inputs keys:
    - formatted_mappings
    - formatted_competitor_mappings
    - events (list of dicts containing: event_id, product_feature_mentions, competitor_name, competitor_context_text)
    - transcript

    Optional prompt_inputs keys:
    - at_work_canonical_name
    """

    if not isinstance(prompt_inputs, dict):
        raise TypeError("prompt_inputs must be a dictionary")

    required_keys = {
        "formatted_mappings",
        "formatted_competitor_mappings",
        "events",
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

    def sanitize_runtime_text(value):
        text = "" if value is None else str(value)
        text = text.replace("[", "(").replace("]", ")")
        text = text.replace("<", "less-than").replace(">", "greater-than")
        text = text.replace("{", "(").replace("}", ")")
        return text

    # Filter each event to only the specific data fields we need
    sanitized_events = [
        {
            "event_id": ev.get("event_id"),
            "product_feature_mentions": ev.get("product_feature_mentions"),
            "competitor_name": ev.get("competitor_name"),
            "competitor_context_text": ev.get("competitor_context_text"),
        }
        if isinstance(ev, dict) else ev
        for ev in events
    ]

    events_json = json.dumps(sanitized_events, ensure_ascii=False, indent=2)

    formatted_mappings = sanitize_runtime_text(
        prompt_inputs["formatted_mappings"]
    )

    formatted_competitor_mappings = sanitize_runtime_text(
        prompt_inputs["formatted_competitor_mappings"]
    )

    transcript = sanitize_runtime_text(
        prompt_inputs["transcript"]
    )

    at_work_canonical_name = sanitize_runtime_text(
        prompt_inputs.get(
            "at_work_canonical_name",
            "At Work",
        )
    )

    example_event_id = events[0].get("event_id", 1) if events and isinstance(events[0], dict) else 1

    # ------------------------------------------------------------------
    # SECTION 1 - ROLE
    # ------------------------------------------------------------------
    role_section = """

PRODUCT AND COMPETITOR NORMALIZATION
SECTION 1: ROLE
You are a deterministic entity-normalization engine
You normalize product / feature strings and competitor names into their canonical forms
The product strings and competitor names in the INPUT have ALREADY been extracted from the call by an earlier process. You do NOT extract
You work ONLY with the entries listed in the INPUT. You do NOT extract, add, remove, merge, deduplicate, or reorder entries. This is required because the output must keep a strict one-to-one relationship with the upstream extraction: every output row must be traceable back to exactly one input entry
For a product you also check whose product it is. A product that belongs to a competitor or to another company is NOT normalized to our product names
For a competitor name you also check, in the contexts attached to that entry (and, only when needed, in the transcript at the places where that entry appears, as defined in EVIDENCE RULES E2), whether the word is really used as the name of a company. A word used as a verb, a common noun, or a person's name is marked "not_a_competitor"
Our own company, American Express (Amex), is never a competitor (see RULE R1)
Make normalization decisions separately for each event_id. Never copy or move a product, feature, or competitor from one event into another event.
"""

    # ------------------------------------------------------------------
    # SECTION 2 - RULES
    # ------------------------------------------------------------------
    rules_section = """
SECTION 2: RULES
These rules apply to every task in SECTION 4. They explain what you may read, what you may use, and what you must never do.
EVIDENCE RULES
E1. The listed entries are the complete set
The product strings and competitor-name candidates in the INPUT are the only entries
Information found in the mappings, the contexts, or the transcript is evidence only. Nothing found there ever becomes a new input or output entry
E2. Where you look to judge an entry
Use evidence in this order:

The applicable mapping
The contexts attached to THAT entry
For a product, the competitors_nearby attached to THAT entry
Only when the evidence above does not settle the question, and the full transcript is provided, read the transcript at the places where THAT entry appears

The transcript is read-only evidence for judging the entry in front of you. Never use it to find, add, rename, or normalize any other product or name, and never to change feature text
Do not read unrelated transcript passages to discover or evaluate other entities
E3. How you may recognize a name
Check the mapping first
Then you may use your own knowledge of well-known companies and products, ONLY to recognize that a listed name is a variant of a well-known company or product (a spelling, an abbreviation, punctuation or spacing differences, a legal suffix, or a longer official name)
You MUST NOT invent a name
E4. Allowed output names
Every name you return is exactly one of the following:

A canonical name supplied by a mapping
A name stated in the input
The commonly used short name of the well-known company that a listed name is a variant of
"unknown_competitor", only where explicitly permitted
"not_a_competitor", only where the company-name check fails
E5. When the evidence does not settle it
Whose product it is: treat it as our company's product
Whether a word is a company name: treat it as a company name
Whether two competitor names are the same company: treat them as different companies
NEVER return "not_a_competitor" merely because the evidence is ambiguous
GENERAL RULES
R1. American Express / Amex is NOT a competitor
American Express, Amex, AmEx, AXP, American Express Company, and any other spelling, abbreviation, or longer official name of American Express is OUR company
It is never a competitor. This holds even if the name appears in the competitor mapping, in the contexts, in competitors_nearby, or in the transcript
If a competitor-name candidate is, or resolves (directly or through a cmpt_gxNNN token) to, American Express / Amex, return competitor_name_normalized = "not_a_competitor"
The candidate still keeps its output row (see R2)
R2. One output row per input entry
Return exactly ONE output row for every input entry, in the same order as the input
Do NOT extract, add, remove, merge, deduplicate, reorder, or split entries
A name that fails the company-name check keeps its row, with competitor_name_normalized = "not_a_competitor"
R3. Do not re-extract
Do NOT extract new products, features, or competitor names
A product or name that appears only in the transcript gets no row
Do NOT remove, filter, deduplicate, or reorder the pairs inside a product string
R4. Features and structure are never changed
Normalize ONLY the product part of a pair (the text before " : ")
Do NOT change the feature text, the pair order, the delimiters, or the overall structure
R5. Whose product it is
A product belongs to the company that offers it. In a call, a product can belong to our company, or to a competitor or another company
A product that belongs to a competitor or to another company is left unchanged (except for resolving an explicit proxy token)
Do not normalize another company's product into one of our canonical product names
R6. Mapping is checked first, and is not complete
The competitor mapping lists KNOWN competitors. It is NOT a complete list
Check every name against it first. For a name it does not cover, follow EVIDENCE RULES E3 - E5
Do not hardcode competitor names. Use the supplied mapping
R7. Proxy tokens
Inputs may contain proxy tokens (for example prd_gx015 or prd_gx015, cmpt_gx002 or cmpt_gx002) that represent masked entities or keywords
Treat canonical tokens as placeholders for meaningful concepts. Use the surrounding context to understand their conversational role
Product tokens (prd_gxNNN): resolve them using the product proxy-token mapping. Replace the complete token, including optional surrounding underscores, with exactly the corresponding original_term. Do NOT return the proxy token itself in any output value. If a token cannot be resolved, keep the original text rather than inventing a replacement
Competitor tokens (cmpt_gxNNN): resolve them using the competitor mapping (see TASK 2)
Disambiguation: do NOT assume relationships between tokens unless the input or a mapping explicitly states them
Grounding: do NOT infer meaning beyond the input, the mappings, and what the EVIDENCE RULES allow
"""

    # ------------------------------------------------------------------
    # SECTION 3 - INPUT
    # ------------------------------------------------------------------
    input_section = f"""
SECTION 3: INPUT
Product proxy token mapping
Mapping format: original_term -> canonical_token
Example: air canada -> prd_gx015
Use it in reverse: a canonical_token found in a product string is replaced by its original_term.
{formatted_mappings}
Registered competitor mapping
Mapping format: observed_surface_form -> proxy_token -> competitor_key -> canonical_name
This mapping lists KNOWN competitors. It is NOT a complete list. Check every name against it first. For a name it does not cover, follow EVIDENCE RULES E3 - E5.
{formatted_competitor_mappings}
Events to normalize
Each entry represents a specific event identified by its event_id, containing candidate product_feature_mentions, competitor_name, and competitor_context_text. Process each event independently and maintain its event_id:
{events_json}
Customer Transcript (fallback)
How the transcript may be used is defined in EVIDENCE RULES E2.
{transcript}
"""

    # ------------------------------------------------------------------
    # SECTION 4 - TASKS
    # ------------------------------------------------------------------
    objective_section = """
SECTION 4: TASKS

OBJECTIVE

From the events provided in the INPUT:


1. Resolve product proxy tokens (prd_gxNNN) to their original terms in product_feature_mentions for each event.
2. Normalize the PRODUCT part of every "product : feature" pair that belongs to our company, using the product normalization rules (P1 - P12), without changing feature text, pair order, or delimiters. Leave a competitor's or another company's product unchanged.
3. Resolve competitor proxy tokens (cmpt_gxNNN) to their canonical competitor names.
4. Check that every competitor name is used as the proper name of a company in its contexts, and mark it "not_a_competitor" when it is not (American Express / Amex is always "not_a_competitor", see R1).
5. Map every competitor name or variant to its registered canonical name; keep an unmapped named competitor as it was explicitly stated.
6. Return exactly ONE output row for every input event, in the same order as the input.
7. Return STRICT JSON ONLY
"""

    product_task = f"""

TASK 1: PRODUCT / FEATURE NORMALIZATION

What a product and a feature are

• A product is a named card, card type, or solution that a company offers (for example the Platinum Card, a corporate card, virtual cards, an expense-management tool).
• A feature is a capability or benefit of a product (for example travel rewards, cashback, spending limits, employee card controls, accounting integration).
• A mention is written as "product : feature". When only a feature is discussed, or only a card type without a feature, the item is written alone, without " : ".
• Rewards mechanics (points, cash back, statement credit) and operational features (limits, controls, onboarding, integrations) are features.
• A product belongs to the company that offers it. In a call, a product can belong to our company, or to a competitor or another company.

Procedure for every product string (follow the order)

A. If the input string is empty or null, return product_feature_mentions_norm = null and stop
B. Resolve every prd_gxNNN token to its original_term (see R7)
C. Take the existing pairs of the string, separated by " | ". The pairs were already extracted: do NOT add, remove, deduplicate, or reorder them. Normalize each "product : feature" pair independently. Trim surrounding whitespace and collapse repeated whitespace in the product part only
D. For each pair, decide whose product the product part is (R5 and EVIDENCE RULES E2), then:


• If it is our company's product, normalize the product part with rules P1 - P12 below.
• If it belongs to a competitor or to another company, leave the pair unchanged.
• If the evidence does not settle it, treat it as our company's product (E5)

E. Join the pairs again with " | ".

Normalize ONLY the product part of each pair (the text before " : "):


• Do NOT change the feature text.
• Do NOT change pair order, delimiters, or the overall structure.
• An item without " : " is a standalone product or feature: do not add a feature or a delimiter.
• Then apply the FIRST rule below that fits.

PRODUCT NORMALIZATION RULES

P1. Any "At Work" / "@Work" variation of our company's At Work offering, with or without the company name in front of it -> {at_work_canonical_name}
P2. Vague references such as the company's own name in any form, Card, Cards, Personal Card, Business Card, Small Business Card, Charge Card, or other generic card-program references -> General Reference
P3. Any Emburse / Emburse Spend / Spend Plus variation -> Emburse
P4. Any 1 AP / 1AP / 1 solution variation -> One AP
P5. Explicit Corporate Gold -> Corporate Gold; otherwise generic Gold -> Business Gold
P6. Explicit Corporate Platinum -> Corporate Platinum; explicit Personal Platinum stays personal; otherwise generic Platinum -> Business Platinum
P7. Explicit Business Green Card -> Business Green Card; otherwise Green Card / Corporate Green / generic Green -> Corporate Card
P8. Corporate Program / Corporate Card Program / corporate-card references of our company / similar corporate-card references -> Corporate Card
P9. Any Graphite Card variation -> Graphite
P10. Any Virtual Card ecosystem variation, including Virtual Card, Virtual Cards, Virtual Card Platform / System, or Virtual Cards on Demand -> Virtual Cards
P11. Any Corporate / Individual / Business Membership Rewards variation -> Membership Rewards
P12. Lounge Access / Airport Lounge Access / Global Lounge Collection used as a bare product token (no specific card / tier named) -> Travel

PRECEDENCE AND FALLBACK

• Always preserve a specific named product over a generic rule. For example, Corporate Platinum must not become Corporate Card or General Reference.
• If none of the specific or generic rules apply, and no actual card / product is mentioned, and the feature itself is being used as the product: keep the feature as the product and strictly normalize standard spelling and casing. Replace underscores / hyphens with spaces, normalize whitespace, and title-case it.
• If no rule applies at all, keep the product as written, with spelling and casing normalized only.

EXAMPLE

• Input: "Business Card : travel rewards | Corporate Card Program : cashback".
• Output: "General Reference : travel rewards | Corporate Card : cashback".

Return:


• product_feature_mentions_norm - the normalized string, with the same pairs, the same order and the same delimiters as the input.
• If the input string is empty or null, product_feature_mentions_norm = null (step A)
"""

    competitor_task = """

TASK 2: COMPETITOR CANONICAL NORMALIZATION

Every competitor name in the input was already extracted from a call. The extraction can be wrong: a word spelled like a company may be used as a verb, a common noun, or a person's name in the call (for example "ramp up" or "chase the payment"). You do not extract names. Every input name gets exactly one output row, including a name that fails the checks below.

The competitor mapping lists known competitors. It is NOT a complete list. Check each name against it first. For a name the mapping does not cover, follow EVIDENCE RULES E3 - E5. The examples below only illustrate the kind of check. They are not known competitors and they are not a list.

STEP 2A: AMERICAN EXPRESS CHECK (do this first, for every name)

• If the name is American Express, Amex, AmEx, AXP, or any variant of it (also when it arrives as a cmpt_gxNNN token that the mapping resolves to it), return competitor_name_normalized = "not_a_competitor" and stop. American Express is our own company (R1).

STEP 2B: COMPANY-NAME CHECK (do this for every other name)

• Judge the name by the EVIDENCE RULES. Decide whether, in its contexts, the word is used as the proper name of a company, platform, or product.
• Transcripts are often lower case, so do not rely on capital letters. Decide from the grammar and the meaning of the sentence.
• Test: replace the word with a different company name. If the sentence still makes sense, the word is a company name. If the sentence breaks, it is not. This test is supporting evidence only and does not override clearer context.
• A company name made of several words is ONE name. "jp morgan chase" is one company, not a person named Chase.
• If in EVERY context the word is used as a verb, a common noun, a person's name, or another non-company expression, return competitor_name_normalized = "not_a_competitor" and skip the mapping rules.
• If in at least one context it is used as a company name, or if you are not sure (E5), continue with the mapping rules. NEVER return "not_a_competitor" when you are unsure.

Examples:


• "we need to ramp up our spending" -> ramp: "not_a_competitor".
• "i will chase the payment with accounting" -> chase: "not_a_competitor".
• "we also bank with jp morgan chase" -> a company name, continue with the mapping rules.

STEP 2C: MAPPING RULES (apply the first rule that fits)

1. Proxy token.


• When the input is a cmpt_gxNNN token, resolve it using the competitor mapping.
• Return the competitor canonical_name exactly as mapped.
• Do NOT return the proxy token itself.
• If the token has no mapping, return "unknown_competitor".


1. Known competitor written by name.


• A competitor may appear using its original name rather than a token.
• If that name or variant is clearly equivalent to a registered canonical competitor, normalize it to the registered canonical_name.
• Normalize differences in case, spacing, punctuation, common abbreviations, and legal / business suffixes when the identity is clear.
• Use only the supplied mapping to decide the registered canonical_name. Do not rely on competitor names written in this prompt.


1. Previously unseen variant of a known competitor.


• If a form is not explicitly present in the mapping but is clearly equivalent to a registered competitor, return the registered canonical_name.
• Do not create a new competitor name merely because the surface form is different.
• A variant means a spelling, an abbreviation, a legal suffix, or a longer official name of the registered company.
• Do NOT guess. When you are not sure that two names are the same company, treat them as different (E5).


1. Unmapped competitor.


• A genuine competitor may be explicitly mentioned even though it was not masked, tokenized, or included in the mapping.
• Do NOT force an unmapped competitor into one of the registered canonical competitors.
• If the name is a variant (a spelling, an abbreviation, a legal suffix, or a longer official name) of a well-known company that is not in the mapping, return that company's commonly used short name. Use the same short name every time.
• Otherwise return the name as it was explicitly stated, with case and spacing tidied only.


1. Unknown competitor.


• "unknown_competitor" stays "unknown_competitor".
• "unknown_competitor" is NEVER used for a competitor that has a name. A named but unmapped competitor keeps its name.


1. Use of context.


• In the mapping rules, use the contexts only to choose between registered candidates when a name could match more than one of them. Never use them to change a clear mapping, never to override a proxy-token mapping, and never to create a new name or a new row.
• Whether a name is a competitor at all is decided only by STEP 2A and STEP 2B.

Return:


• competitor_name_normalized - the registered canonical name, the explicitly stated name when unmapped, "unknown_competitor", or "not_a_competitor" when the word is not used as a company name or is American Express / Amex
"""

    output_format = f"""

SECTION 5: JSON OUTPUT FORMAT

OUTPUT REQUIREMENTS

• Return exactly one valid JSON object that follows the JSON OUTPUT SCHEMA below, and no other text.
• Do not return Markdown, commentary, QA notes, or reasoning.
• Return one row for every input entry, in input order, and no other rows. A product or a name that appears only in the transcript gets no row.
• Copy each input string EXACTLY into product_feature_mentions or competitor_name, so that the row can be matched to its input.
• The schema is example-driven. The values shown are reference examples only. You MUST regenerate every value from the current input.
• A competitor name that fails the company-name check, and American Express / Amex, keep their row, with competitor_name_normalized = "not_a_competitor".
• A pair whose product belongs to a competitor or another company stays unchanged in product_feature_mentions_norm.
• An empty or null product input gets product_feature_mentions_norm = null.
• If an input list is empty, return [] for it.

JSON OUTPUT SCHEMA

{{
  "event_normalization": [
    {{
      "event_id": {example_event_id},
      "product_feature_mentions": "Business Card : travel rewards | Corporate Card Program : cashback",
      "product_feature_mentions_norm": "General Reference : travel rewards | Corporate Card : cashback",
      "competitor_name": "cmpt_gx002",
      "competitor_name_normalized": "Example Competitor"
    }},
    {{
      "event_id": 2,
      "product_feature_mentions": null,
      "product_feature_mentions_norm": null,
      "competitor_name": "ramp up",
      "competitor_name_normalized": "not_a_competitor"
    }}
  ]
}}

Field definitions:


• event_normalization: array of objects; one per input event, in input order; [] when no events were provided.
◦ event_id: integer or string; the exact event_id matching the input event.
◦ product_feature_mentions: string or null; the input product string, copied exactly (null if absent).
◦ product_feature_mentions_norm: string or null; same pairs, order and delimiters, with only the product part normalized (null if input was null). A pair whose product belongs to a competitor or another company stays unchanged.
◦ competitor_name: string or null; the input competitor name or token, copied exactly (null if absent).
◦ competitor_name_normalized: string or null; the registered canonical name, the stated name when unmapped, "unknown_competitor", or "not_a_competitor" when the word is not used as a company name or is American Express / Amex (null if competitor_name was null).

Zero or more items may be returned in each array. ONE or TWO representative items are shown here only to demonstrate the structure; do not limit the actual output to them.
The schema above is ordinary valid JSON. Your response MUST be ordinary valid JSON with no comments and no extra tags.

END OF PROMPT
"""

    prompt_parts = [
        role_section,
        rules_section,
        input_section,
        objective_section,
        product_task,
        competitor_task,
        output_format,
    ]

    return "\n\n".join(
        part.strip()
        for part in prompt_parts
        if part and part.strip()
    )