# End-to-End PII Redaction & Restoration Architecture

## 1. Pipeline Architecture Diagram

```mermaid
flowchart TD
    %% Stage 1
    subgraph S1 ["STAGE 1: INPUT INGESTION & OBFUSCATION (Steps 1 to 4)"]
        Raw["Raw Transcript<br/>('...hey, gwen... greg truex... lodging in puerto rico...')"]
    end

    %% Stage 2
    subgraph S2 ["STAGE 2: PRE-LLM INDEXED PII REDACTION<br/>[inference_runner.py / processor.py]"]
        Detect["AnalyzerEngine detects PII spans:<br/>• 'gwen' ➔ &lt;secondary_pii_indv_name&gt;<br/>• 'greg truex' ➔ &lt;secondary_pii_indv_name&gt;<br/>• 'rico' ➔ &lt;secondary_pii_indv_name&gt;"]
        Assign["Assign unique call-scoped indexed tokens:<br/>• 'gwen' ➔ &lt;secondary_pii_indv_name#1&gt;<br/>• 'greg truex' ➔ &lt;secondary_pii_indv_name#2&gt;<br/>• 'rico' ➔ &lt;secondary_pii_indv_name#3&gt;"]
        MapFile[("<b>[pii_mapping.csv]</b><br/>call_id: 7637894<br/>token: &lt;secondary_pii_indv_name#3&gt;<br/>value: rico<br/>type: &lt;secondary_pii_indv_name&gt;")]
        Redacted["Redacted Transcript<br/>('...hey, &lt;secondary_pii_indv_name#1&gt;... &lt;secondary_pii_indv_name#2&gt;...<br/>lodging in puerto &lt;secondary_pii_indv_name#3&gt;...')"]
        
        Detect --> Assign
        Assign --> MapFile
        Assign --> Redacted
    end

    %% Stage 3
    subgraph S3 ["STAGE 3: LLM INFERENCE (Step 5)"]
        LLM["LLM processes prompt and outputs summaries<br/>carrying distinct indexed tokens:<br/>'The customer needs lodging in Puerto &lt;secondary_pii_indv_name#3&gt;.'"]
        RawOut["<b>[event_outcome_*.jsonl]</b><br/>(Raw LLM Output)"]
        
        LLM --> RawOut
    end

    %% Stage 4
    subgraph S4 ["STAGE 4: FINAL POST-PROCESSING & RESTORATION (Step 6)<br/>[step6.py]"]
        Step1["1. load_llm_output() parses JSONL records"]
        Step2["2. restore_obfuscated_columns() (Products)"]
        Step3["3. restore_competitor_columns_last() (Competitors)"]
        Step4["<b>4. NEW: restore_pii_columns()</b><br/>Reads [pii_mapping.csv] by call_id:<br/>&lt;secondary_pii_indv_name#3&gt; ➔ 'rico'<br/>&lt;secondary_pii_indv_name#1&gt; ➔ 'gwen'"]
        Step5["5. classify_themes() (Clean plain text)"]

        Step1 --> Step2 --> Step3 --> Step4 --> Step5
    end

    %% Stage 5
    subgraph S5 ["STAGE 5: FINAL EXPORT"]
        OutCSV["<b>Final_Results.csv</b><br/>(Restored & Classified)"]
        OutXLSX["<b>Final_Excel_Report.xlsx</b>"]
    end

    %% Cross-Stage Connections
    Raw --> Detect
    Redacted --> LLM
    RawOut --> Step1
    MapFile -.->|"Reads by call_id"| Step4
    Step5 --> OutCSV
    Step5 --> OutXLSX

    %% Styling
    classDef stage fill:#f8fafc,stroke:#334155,stroke-width:2px,color:#0f172a;
    classDef highlight fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#0f172a;
    classDef db fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#0f172a;
    
    class S1,S2,S3,S4,S5 stage;
    class Step4 highlight;
    class MapFile db;
```

---

## 2. Technical Flow Breakdown

### Stage 1: Input Ingestion & Obfuscation (Steps 1 to 4)
- Deduplication and text preparation are performed.
- General product and competitor entity obfuscation is applied.

### Stage 2: Pre-LLM Indexed PII Redaction (`inference_runner.py` / `processor.py`)
- **Analyzer Engine**: Detects PII spans in the raw text using `AnalyzerEngine.analyze()`.
- **Collision Prevention**: When multiple entities match the same tag (e.g. `"gwen"`, `"greg truex"`, and `"rico"` all labeled `<secondary_pii_indv_name>`), each distinct value is given a unique instance suffix (`#1`, `#2`, `#3`).
- **Audit Ledger Creation**: Writes to `pii_mapping.csv`:
  ```csv
  call_id,token,entity_type,original_value,start_index,end_index
  7637894,<secondary_pii_indv_name#1>,<secondary_pii_indv_name>,gwen,12,16
  7637894,<secondary_pii_indv_name#2>,<secondary_pii_indv_name>,greg truex,33,43
  7637894,<secondary_pii_indv_name#3>,<secondary_pii_indv_name>,rico,9018,9022
  ```
- **Redacted Text Output**: Passes the transcript with distinct tokens to prompt rendering.

### Stage 3: LLM Inference (Step 5)
- The LLM processes the prompt containing indexed tags.
- It preserves the exact tags in its generated responses, summaries, and themes (e.g., `"Puerto <secondary_pii_indv_name#3> and Guam"`).
- Outputs raw JSON records into `event_outcome_*.jsonl`.

### Stage 4: Output Post-Processing & Restoration (Step 6 — `step6.py`)
1. **`load_llm_output()`**: Parses the JSONL records into a flattened events DataFrame.
2. **Product & Competitor Restoration**: Restores product tokens (`restore_obfuscated_columns`) and competitor tokens (`restore_competitor_columns_last`).
3. **PII Restoration (`restore_pii_columns()`)**:
   - Queries `pii_mapping.csv` for the current row's `call_id`.
   - Performs a position-independent 1-to-1 replacement: `<secondary_pii_indv_name#3>` &rarr; `"rico"`.
   - Completely eliminates the need to calculate character offsets on LLM-generated summaries.
4. **`classify_themes()`**: Runs theme taxonomy matching on clean, restored text.

### Stage 5: Final Export
- Writes clean restored results to `Final_Results.csv` and `Final_Excel_Report.xlsx`.

```

---

## 2. Technical Flow Breakdown

### Stage 1: Input Ingestion & Obfuscation (Steps 1 to 4)
- Deduplication and text preparation are performed.
- General product and competitor entity obfuscation is applied.

### Stage 2: Pre-LLM Indexed PII Redaction (`inference_runner.py` / `processor.py`)
- **Analyzer Engine**: Detects PII spans in the raw text using `AnalyzerEngine.analyze()`.
- **Collision Prevention**: When multiple entities match the same tag (e.g. `"gwen"`, `"greg truex"`, and `"rico"` all labeled `<secondary_pii_indv_name>`), each distinct value is given a unique instance suffix (`#1`, `#2`, `#3`).
- **Audit Ledger Creation**: Writes to `pii_mapping.csv`:
  ```csv
  call_id,token,entity_type,original_value,start_index,end_index
  7637894,<secondary_pii_indv_name#1>,<secondary_pii_indv_name>,gwen,12,16
  7637894,<secondary_pii_indv_name#2>,<secondary_pii_indv_name>,greg truex,33,43
  7637894,<secondary_pii_indv_name#3>,<secondary_pii_indv_name>,rico,9018,9022
  ```
- **Redacted Text Output**: Passes the transcript with distinct tokens to prompt rendering.

### Stage 3: LLM Inference (Step 5)
- The LLM processes the prompt containing indexed tags.
- It preserves the exact tags in its generated responses, summaries, and themes (e.g., `"Puerto <secondary_pii_indv_name#3> and Guam"`).
- Outputs raw JSON records into `event_outcome_*.jsonl`.

### Stage 4: Output Post-Processing & Restoration (Step 6 — `step6.py`)
1. **`load_llm_output()`**: Parses the JSONL records into a flattened events DataFrame.
2. **Product & Competitor Restoration**: Restores product tokens (`restore_obfuscated_columns`) and competitor tokens (`restore_competitor_columns_last`).
3. **PII Restoration (`restore_pii_columns()`)**:
   - Queries `pii_mapping.csv` for the current row's `call_id`.
   - Performs a position-independent 1-to-1 replacement: `<secondary_pii_indv_name#3>` &rarr; `"rico"`.
   - Completely eliminates the need to calculate character offsets on LLM-generated summaries.
4. **`classify_themes()`**: Runs theme taxonomy matching on clean, restored text.

### Stage 5: Final Export
- Writes clean restored results to `Final_Results.csv` and `Final_Excel_Report.xlsx`.