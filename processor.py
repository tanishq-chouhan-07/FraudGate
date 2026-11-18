import csv
import json
import logging
import io
import re
import xml
from lxml import etree
import xmltodict
from multiprocessing import Pool
import inspect

from data_anonymizer.anonymize import AnonymizerEngine, OperatorConfig, InvalidParamException
from data_discovery.analyze import AnalyzerEngine, recognizers, RecognizerResult
from metadata_discovery.metadata_identifier import (
    analyze_single_column,
    discover_json,
    discover_metadata_with_data,
    metadata_dict_discovery,
    metadata_list_discovery,
    analyze_column_branch,
)
from metadata_discovery.recognizers import column_recognizers
from data_discovery.analyze.context_aware_enhancers.context_thresholds import get_contexts_thresholds
from utils.constants import (
    BATCH_TEXT_LENGTH,
    MAX_CONCURRENT_PROCESSES,
    WORD_TO_INT_MAP,
    ADDITIONAL_UNSTRUCTURED_RECOGNIZER_DETAILS,
    ADDITIONAL_STRUCTURED_RECOGNIZER_DETAILS,
)
from pii_vault import PIILedger, redact_text_with_ledger, restore_from_csv

import pandas as pd

analyzer = AnalyzerEngine()
anonymizer = AnonymizerEngine()

"""function to scrub file data"""

def file_discovery(file, redact_text, columns, file_type, excluded_entities=None, enable_batch_processing=True):
    try:
        excluded_entities = excluded_entities or []
        if columns:
            columns = columns.split(",")
        if file_type == "csv":
            df = discover_csv_file(file, redact_text, columns, excluded_entities, enable_batch_processing)
            return df
        elif file_type in ["text", "txt"]:
            if columns:
                raise Exception("Error: Remove column request parameter")
            output_list = discover_text_file(file, redact_text, excluded_entities, enable_batch_processing)
        elif file_type == "json":
            if columns:
                raise Exception("Error: Remove column request parameter")
            output_list = discover_json_file(file, redact_text, excluded_entities)
        elif file_type == "xml":
            if columns:
                raise Exception("Error: Remove column request parameter")
            output_list = discover_xml_file(file, redact_text, excluded_entities)
        else:
            raise Exception("Error Unsupported file type")
        return output_list
    except Exception as e:
        raise InvalidParamException(e)

"""function to process xml files"""

def discover_xml_file(file, redact_text, excluded_entities=None):
    try:
        excluded_entities = excluded_entities or []
        final_included_entities = entity_exclusion("structured", excluded_entities)
        xml_data = file.read().decode("UTF8")
        processed_xml = discover_xml_data(xml_data, redact_text, final_included_entities)
        return processed_xml
    except xml.etree.ElementTree.ParseError:
        raise Exception("Error: Invalid XML file")
    except Exception as e:
        logging.error(f"Error: {str(e)}")
        raise

"""function to process json files"""

def discover_json_file(file, redact_text, excluded_entities=None):
    try:
        excluded_entities = excluded_entities or []
        final_excluded_entities = entity_exclusion("structured", excluded_entities)
        json_data = json.loads(str(file.read(), 'utf-8'))
        discover_json(json_data, redact_text, final_excluded_entities)
        return json_data
    except json.JSONDecodeError:
        raise Exception("Error: Invalid JSON file")
    except Exception as e:
        return str(e)

"""Function to redact raw json"""

def discover_json_data(json_data, redact_text, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("structured", excluded_entities)
    return discover_json(json_data, redact_text, final_included_entities)

"""function to process text files"""

def discover_text_file(file, redact_text, excluded_entities=None, enable_batch_processing=True):
    excluded_entities = excluded_entities or []
    input_text = str(file.read(), 'utf-8')
    return discover_unstructured(input_text, redact_text, excluded_entities, enable_batch_processing)

"""function to process csv files"""

def discover_csv_file(file, redact_text, columns, excluded_entities=None, enable_batch_processing=True):
    output_list = []
    excluded_entities = excluded_entities or []
    try:
        reader = csv.reader(io.StringIO(file.read().decode("UTF8"), newline=None))
        header = next(reader)

        # Validate header against the first data row
        first_row = next(reader, None)
        if first_row and len(header) != len(first_row):
            raise Exception("Invalid column name: Number of columns in the header does not match the data rows")

        # Rewind the reader to include the first row as data
        reader = iter([first_row] + list(reader)) if first_row else reader

        if columns:
            try:
                column_indexes = list(map(lambda x: header.index(x), columns))
            except ValueError:
                raise Exception("Not all columns present in dataset")
            for row in reader:
                for index in column_indexes:
                    row[index] = discover_unstructured(row[index], redact_text, excluded_entities,
                                                       enable_batch_processing)
                output_list.append(row)
            df = pd.DataFrame(output_list)
            csv_buffer = io.StringIO()
            df.to_csv(csv_buffer, header=header, index=False)
            csv_buffer.seek(0)
            return csv_buffer.getvalue()
        else:
            for row in reader:
                output_row = []
                for item in row:
                    output_row.append(
                        discover_unstructured(item, redact_text, excluded_entities, enable_batch_processing))
                output_list.append(output_row)
            df = pd.DataFrame(output_list)
            csv_buffer = io.StringIO()
            df.to_csv(csv_buffer, header=header, index=False)
            csv_buffer.seek(0)
            return csv_buffer.getvalue()
    except Exception as e:
        logging.error(f"Error: {str(e)}")
        raise

"""function to redact the columns in unstructured data (csv/text) file"""

def prepare_formatting(input_text):
    original_lines = input_text.split('\n')
    processed_lines = [preprocess_text(line) for line in original_lines]
    processed_text = '\n'.join(processed_lines)

    # Get line boundaries in the processed text
    line_boundaries = []
    current_pos = 0
    for line in processed_lines:
        line_boundaries.append((
            current_pos,  # line start
            current_pos + len(line)  # line end
        ))
        current_pos += len(line) + 1  # +1 for newline character
    return {
        "processed_text": processed_text,
        "processed_lines": processed_lines,
        "original_lines": original_lines,
        "line_boundaries": line_boundaries
    }

def analyze_with_formatting(input_text, enable_batch_processing):
    # enable parallel batch processing for larger unstructured datasets
    text_formatting = prepare_formatting(input_text)
    if enable_batch_processing and len(text_formatting["processed_text"]) > BATCH_TEXT_LENGTH:
        return discovery_text_parallel(text_formatting["processed_text"])
    else:
        contexts, thresholds = get_contexts_thresholds()
        return analyzer.analyze(
            text=text_formatting["processed_text"],
            language='en',
            contexts=contexts,
            thresholds=thresholds
        )

def anonymize_with_formatting(analyzer_results, text_formatting, redact_text=None, excluded_entities=None):
    anonymized_lines = []
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("unstructured", excluded_entities)
    for line_idx, (orig_line, proc_line) in enumerate(zip(text_formatting["original_lines"], text_formatting["processed_lines"])):
        line_results = filter_line_entities(analyzer_results, text_formatting["line_boundaries"], line_idx)
        # Anonymize using line-relative positions
        anonymizers_config = None
        if redact_text:
            anonymizers_config = {"DEFAULT": OperatorConfig("replace", {"new_value": redact_text})}
        anonymized_line = anonymizer.anonymize(
            text=proc_line,
            analyzer_results=line_results,
            operators=anonymizers_config,
            excluded_entities=final_included_entities
        ).text
        anonymized_lines.append(precise_alignment(orig_line, anonymized_line))

    return '\n'.join(anonymized_lines)

def substitute_with_formatting(analyzer_results, text_formatting, excluded_entities=None):
    anonymized_lines = []
    substitution_mapping = {}
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("unstructured", excluded_entities)
    anonymizers_config = {"DEFAULT": OperatorConfig("substitute", {"registry": analyzer.registry})}
    for line_idx, (orig_line, proc_line) in enumerate(zip(text_formatting["original_lines"], text_formatting["processed_lines"])):
        line_results = filter_line_entities(analyzer_results, text_formatting["line_boundaries"], line_idx)
        # Anonymize using line-relative positions
        anonymized_line, substitution_mapping = anonymizer.substitute(
            text=proc_line,
            analyzer_results=line_results,
            operators=anonymizers_config,
            current_mapping=substitution_mapping,
            excluded_entities=final_included_entities
        )
        anonymized_lines.append(precise_alignment(orig_line, anonymized_line.text))
    return '\n'.join(anonymized_lines), substitution_mapping

def filter_line_entities(analyzer_results, line_boundaries, line_idx):
    line_start, line_end = line_boundaries[line_idx]
    # Filter results that fall within this line's boundaries
    line_results = []
    for result in analyzer_results:
        if result.start >= line_start and result.end <= line_end:
            # Convert to line-relative positions
            adjusted_result = RecognizerResult(
                entity_type=result.entity_type,
                start=result.start - line_start,
                end=result.end - line_start,
                score=result.score,
                recognition_metadata=result.recognition_metadata,
                analysis_explanation=result.analysis_explanation
            )
            line_results.append(adjusted_result)
    return line_results

def analyze_unstructured(input_text, enable_batch_processing=True):
    if enable_batch_processing and len(input_text) > BATCH_TEXT_LENGTH:
        return discovery_text_parallel(input_text)
    else:
        contexts, thresholds = get_contexts_thresholds()
        return analyzer.analyze(
            text=input_text,
            language='en',
            contexts=contexts,
            thresholds=thresholds
        )

def discover_unstructured(input_text, redact_text=None, excluded_entities=None, enable_batch_processing=True):
    excluded_entities = excluded_entities or []
    text_formatting = prepare_formatting(input_text)
    analyzer_results = analyze_unstructured(text_formatting["processed_text"], enable_batch_processing)
    return anonymize_with_formatting(analyzer_results, text_formatting, redact_text, excluded_entities)

def discover_unstructured_with_ledger(
    input_text: str,
    doc_id: str | int = "default",
    ledger_csv_path: str | None = None,
    excluded_entities: list | None = None,
    enable_batch_processing: bool = True,
    token_format: str = "[REDACTED_{entity}_{idx}]",
) -> tuple[str, PIILedger]:
    """
    Scrub PII from input text while tracking original values and character indices in a CSV ledger.
    """
    excluded_entities = excluded_entities or []
    text_formatting = prepare_formatting(input_text)
    analyzer_results = analyze_unstructured(text_formatting["processed_text"], enable_batch_processing)

    if excluded_entities:
        final_excluded = entity_exclusion("unstructured", excluded_entities)
        analyzer_results = [r for r in analyzer_results if r.entity_type not in final_excluded]

    redacted_text, ledger = redact_text_with_ledger(
        input_text,
        entities=analyzer_results,
        doc_id=doc_id,
        token_format=token_format,
    )

    if ledger_csv_path:
        ledger.save_csv(ledger_csv_path, append=os.path.exists(ledger_csv_path))

    return redacted_text, ledger

def restore_unstructured(
    redacted_text: str,
    ledger_csv_path: str,
    doc_id: str | int | None = None,
) -> str:
    """Restore redacted text back to its original value using a saved CSV ledger."""
    return restore_from_csv(redacted_text, ledger_csv_path, doc_id=doc_id)

def precise_alignment(original_line, anonymized_line):
    # Split into whitespace/non-whitespace segments with exact original spacing
    original_parts = re.split(r'(\S+)', original_line)

    anonymized_parts = re.split(r'(\s+)', anonymized_line)

    result = []
    orig_idx = 0
    anon_idx = 0

    while orig_idx < len(original_parts) and anon_idx < len(anonymized_parts):
        orig_part = original_parts[orig_idx]
        anon_part = anonymized_parts[anon_idx]

        if orig_part.isspace():
            # Preserve original whitespace structure
            result.append(orig_part)
            orig_idx += 1
            # Align anonymized index to next non-whitespace
            while anon_idx < len(anonymized_parts) and anonymized_parts[anon_idx].isspace():
                anon_idx += 1
        else:
            # Replace original content with anonymized content
            if not anon_part.isspace():
                result.append(anon_part)
                anon_idx += 1
            orig_idx += 1

    while orig_idx < len(original_parts):
        if original_parts[orig_idx].isspace():
            result.append(original_parts[orig_idx])
        orig_idx += 1

    return ''.join(result)

def entity_exclusion(datatype, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_excluded_entities = []
    all_supported_entities = (analyzer.get_supported_entities(language='en') if datatype == "unstructured"
                              else list(map(lambda column: column.get("supported_entity"), column_recognizers)))
    base_entities = []
    for entity in all_supported_entities:
        if ":" in entity and entity.split(":")[0] not in base_entities:
            base_entities.append(entity.split(":")[0])
    if excluded_entities:
        for entity in excluded_entities:
            if entity.lower().startswith("primary_"):
                raise InvalidParamException("Cannot exclude primary entity: " + entity)
            elif entity.lower() in base_entities:
                # remove all entities for base label (ex: secondary_pii_address -> [line1, line2, zip code, ...])
                final_excluded_entities.extend([full_entity for full_entity in all_supported_entities if
                                                entity in full_entity])
            elif entity.lower() in all_supported_entities:
                final_excluded_entities.append(entity.lower())
            else:
                raise InvalidParamException(entity + " not found. Supported entities can be found at "
                                            "https://github.aexp.com/amex-eng/600004364-arena-redaction-utility?tab"
                                            "=readme-ov-file#sensitive-entity-list")
    return final_excluded_entities

def discovery_text_parallel(input_text):
    analyzer_results = []
    input_batches = []
    # create batches of length 10050 (10000 initial batch length + 50 to provide context for where split occurs)
    for i in range(0, len(input_text), BATCH_TEXT_LENGTH):
        input_batches.append({
            "index": i,
            "text": input_text[i: min(i + BATCH_TEXT_LENGTH + 50, len(input_text))],
        })

    # open as many processes as there are batches, with a maximum of MAX_CONCURRENT_PROCESSES
    with Pool(min(len(input_batches), MAX_CONCURRENT_PROCESSES)) as p:
        try:
            results = p.map(discover_batch, input_batches)
            for result in results:
                analyzer_results.extend(result)
        except Exception as e:
            raise Exception("Exception occurred while processing input text: " + e.args[0])
        finally:
            p.close()

    return analyzer_results

def discover_batch(batch_obj):
    index = batch_obj.get("index")
    text = batch_obj.get("text")

    contexts, thresholds = get_contexts_thresholds()
    analyzer_results = analyzer.analyze(
        text=text,
        language='en',
        contexts=contexts,
        thresholds=thresholds
    )
    for result in analyzer_results:  # adjust indexes to match original input string
        result.start = result.start + index
        result.end = result.end + index
    return analyzer_results

"""Redaction API to scrub data from text"""

def discover_json_rows(json_list, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("structured", excluded_entities)
    output_list = []
    undetected_columns = list(json_list[0].keys())
    for json_object in json_list:
        for key, value in json_object.items():
            if key not in undetected_columns:
                continue
            if not (isinstance(value, dict) or isinstance(value, list)):
                column_discovery_obj = analyze_column_branch([key], value, "json", final_included_entities)
                if column_discovery_obj.get("is_pii"):
                    output_list.append(column_discovery_obj)
                    undetected_columns.remove(key)
                    break
            else:
                column_discovery_objs = metadata_dict_discovery([key], value, "json", final_included_entities)
                for obj in column_discovery_objs:
                    if obj.get("is_pii"):
                        obj["column_name"] = key
                        output_list.append(obj)
                        undetected_columns.remove(key)
                        break

    for undetected_column in undetected_columns:
        output_list.append({
            "column_name": undetected_column,
            "is_pii": False,
            "rule": None
        })
    return output_list

"""Redaction API to scrub data from text with request type parameter"""

def discover_metadata_rows(metadata_list, request_type, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("structured", excluded_entities)
    if request_type == "xml":
        json_list = xml_to_json(metadata_list)
    else:
        json_list = metadata_list
    output_list = []
    undetected_columns = list(json_list[0].keys())
    for json_object in json_list:
        for key, value in json_object.items():
            if key not in undetected_columns:
                continue
            if not (isinstance(value, dict) or isinstance(value, list)):
                column_discovery_obj = analyze_column_branch([key], value, request_type, final_included_entities)
                if column_discovery_obj.get("is_pii"):
                    output_list.append(column_discovery_obj)
                    undetected_columns.remove(key)
                    break
            else:
                column_discovery_objs = metadata_dict_discovery([key], value, request_type, final_included_entities)
                for obj in column_discovery_objs:
                    if obj.get("is_pii"):
                        obj["column_name"] = key
                        output_list.append(obj)
                        undetected_columns.remove(key)
                        break

    for undetected_column in undetected_columns:
        output_list.append({
            "column_name": undetected_column,
            "is_pii": False,
            "rule": None
        })
    return output_list

def discover_metadata(input_metadata, request_type, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("structured", excluded_entities)
    if request_type == "xml":
        input_json, xml_declaration = xml_to_json(input_metadata)
        request_type = "json"
    else:
        input_json = input_metadata
    if isinstance(input_json, dict):
        return metadata_dict_discovery([], input_json, request_type, final_included_entities)
    elif isinstance(input_json, list):
        return metadata_list_discovery([], input_json, request_type, final_included_entities)
    elif isinstance(input_json, str):
        return analyze_single_column(input_json, final_included_entities)

    raise Exception("Unexpected input type")

def analyze_table_columns(column_list, excluded_entities=None):
    excluded_entities = excluded_entities or []
    final_included_entities = entity_exclusion("structured", excluded_entities)
    return list(map(lambda x: analyze_single_column(x, final_included_entities), column_list))

# datatype is optional parameter (structured | unstructured)
# if provided, will only return recognizers for that datatype, otherwise returns all recognizers
def get_all_recognizers(datatype):
    recognizers_data = discover_recognizers()
    formatted_recognizers = {}
    # retrieve unstructured recognizers
    if not datatype or datatype.lower() != "structured":
        for rec in recognizers_data:
            if isinstance(rec["supported_entity"], list) and len(rec["supported_entity"]) > 1:
                continue
            # Join list items with a delimiter (like a comma or space) if they are lists, otherwise use the string
            supported_entity = ", ".join(rec["supported_entity"]) if isinstance(rec["supported_entity"], list) else rec[
                "supported_entity"]
            description = ", ".join(rec["description"]) if isinstance(rec["description"], list) else rec["description"]
            element = ", ".join(rec["element"]) if isinstance(rec["element"], list) else rec["element"]
            sde_placement = ", ".join(rec["sde_placement"]) if isinstance(rec["sde_placement"], list) else rec[
                "sde_placement"]
            sde_placement_category = ", ".join(rec["sde_placement_category"]) if isinstance(
                rec["sde_placement_category"], list) else rec["sde_placement_category"]
            formatted_recognizers[supported_entity] = {
                "element": element,
                "description": description,
                "sde_placement": sde_placement,
                "sde_placement_category": sde_placement_category,
                "supported_entity": supported_entity,
            }
        # Add the recognizer details from RECOGNIZER_DETAILS
        formatted_recognizers.update(ADDITIONAL_UNSTRUCTURED_RECOGNIZER_DETAILS)
    # retrieve structured recognizers
    if not datatype or datatype.lower() != "unstructured":
        for recognizer in column_recognizers:
            formatted_recognizers[recognizer.get("supported_entity")] = {
                "element": recognizer.get("element"),
                "description": recognizer.get("description"),
                "sde_placement": recognizer.get("sde_placement"),
                "sde_placement_category": recognizer.get("sde_placement_category"),
                "supported_entity": recognizer.get("supported_entity"),
            }
        formatted_recognizers.update(ADDITIONAL_STRUCTURED_RECOGNIZER_DETAILS)
    return list(formatted_recognizers.values())

def discover_recognizers():
    recognizers_json = []
    for name, cls in inspect.getmembers(recognizers, inspect.isclass):
        # Check if the class is a subclass of PatternRecognizer
        recognizer_instance = cls()  # Instantiate the class
        recognizers_json.append({
            "element": recognizer_instance.element,
            "supported_entity": recognizer_instance.supported_entities,
            "description": recognizer_instance.description,
            "sde_placement": recognizer_instance.sde_placement,
            "sde_placement_category": recognizer_instance.sde_placement_category
        })
    return recognizers_json

# returns a list of all sensitive entities that are available to redact
def get_supported_entities():
    recognizers_json = []
    for name, cls in inspect.getmembers(recognizers, inspect.isclass):
        # Check if the class is a subclass of PatternRecognizer
        recognizer_instance = cls()  # Instantiate the class
        recognizers_json.append({
            "supported_entity": recognizer_instance.supported_entities,
            "description": recognizer_instance.description
        })
    return recognizers_json

def preprocess_text(
    text: str,
) -> str:
    words = text.split()
    int_words = []
    int_words_index = 0
    words_index = 0

    while words_index < len(words):
        item = words[words_index]
        # check text contains spaced out entities ie: e m a i l
        if len(item) <= 1:
            # combine spelled out entities
            while (words_index + 1) < len(words) and len(words[words_index + 1]) == 1:
                item = item + words[words_index + 1]
                words_index += 1
            int_words.append(item)
            int_words_index += 1
            words_index += 1
            continue
        num_word, num_word_with_symbols = extract_num_word(item)
        # item is a number word (ie: fifty)
        if item != num_word:
            # if previous item is a number, check to combine numbers. ie: five hundred fifty-> 550
            if int_words_index > 0 and re.sub("[^A-Za-z0-9]+", "",
                                              extract_num_word(int_words[int_words_index - 1])[0]).isnumeric():
                int_words[int_words_index - 1] = combine_numbers(int_words[int_words_index - 1], item)
            else:
                int_words.append(num_word_with_symbols)
                int_words_index += 1

        elif item.isnumeric() and int_words_index > 0 and int_words[int_words_index - 1].isnumeric():
            int_words[int_words_index - 1] = int_words[int_words_index - 1] + " " + item
        # item is not a number
        else:
            int_words.append(item)
            int_words_index += 1
        words_index += 1
    return " ".join(int_words)

# combine numbers in text
# ie: "I have 300 50 dollars" -> "I have 350 dollars"
def combine_numbers(prev_item, next_item):
    prev_num, prev_item = extract_num_word(prev_item)
    next_num, next_item = extract_num_word(next_item)
    if prev_num[-1] == "0" and len(prev_num) > len(next_num):
        return prev_num[0:len(prev_num) - len(next_num)] + next_item
    return prev_num + next_item

# converts numeric word to its integer equivalent (if applicable)
# 2 returns -> integer, integer with symbols from original word  (if applicable)
# ie: seven! -> 7, 7!
def extract_num_word(item):
    symbol_list = ["!", ".", "?", ",", "/", ":", "%", "-", "+", "=", "(", ")"]
    num = item
    prev_symbol, post_symbol = "", ""
    if num[0] in symbol_list:
        prev_symbol = num[0]
        num = num[1:]
    if len(num) > 0 and num[-1] in symbol_list:
        post_symbol = num[-1]
        num = num[0:len(item) - 1]
    num = num_word_to_int(num)
    if num:
        return num, prev_symbol + num + post_symbol
    return item, item

def num_word_to_int(num):
    if num in WORD_TO_INT_MAP.keys():
        return WORD_TO_INT_MAP[num]
    return None

# Function to discover PII in XML data and redact it
def discover_xml_data(input_xml, redact_text, excluded_entities=None):
    try:
        excluded_entities = excluded_entities or []
        final_included_entities = entity_exclusion("structured", excluded_entities)
        input_json, xml_declaration = xml_to_json(input_xml)
        # Discover PII in JSON data
        processed_json = discover_metadata_with_data(input_json, redact_text, "xml", final_included_entities)
        # Convert JSON data back to XML
        return json_to_xml(processed_json, xml_declaration)
    except Exception as e:
        raise InvalidParamException(str(e))

def xml_to_json(input_xml):
    xml_declaration_match = re.match(r"<?xml [^>]*?>", input_xml)
    xml_declaration = xml_declaration_match.group(0) if xml_declaration_match else ""
    # Parse XML data
    parser = etree.XMLParser(remove_blank_text=True)
    root = etree.XML(input_xml.encode('utf-8'), parser)
    # Convert XML data to JSON
    return (xmltodict.parse(
        etree.tostring(root, encoding='utf-8', pretty_print=False).decode('utf-8'),
    ), xml_declaration)

def json_to_xml(input_dict, xml_declaration):
    parser = etree.XMLParser(remove_blank_text=True)
    processed_xml = xmltodict.unparse(
        input_dict,
        pretty=False,
        full_document=True,
    )
    final_root = etree.XML(processed_xml.encode('utf-8'), parser)

    final_output = etree.tostring(final_root, pretty_print=True).decode('utf-8')
    if xml_declaration:
        final_output = f"{xml_declaration}\n{final_output}"
    return final_output.strip()
