import hashlib
from pathlib import Path

from docling_core.types.doc import (
    DoclingDocument,
    TableData,
    TableCell,
)
from docling_core.types.doc.labels import DocItemLabel

from tokenizers import Tokenizer
from tokenizers.models import WordLevel
from tokenizers.pre_tokenizers import Whitespace
from transformers import PreTrainedTokenizerFast

from Functions.RAG.chunking import docling_chunking
from Functions.RAG.chunking_helpers import (
    docling_chunking as docling_helpers,
)


def create_test_tokenizer():
    tokenizer = Tokenizer(
        WordLevel(
            vocab={"[UNK]": 0, "[PAD]": 1},
            unk_token="[UNK]",
        )
    )

    tokenizer.pre_tokenizer = Whitespace()

    return PreTrainedTokenizerFast(
        tokenizer_object=tokenizer,
        unk_token="[UNK]",
        pad_token="[PAD]",
        model_max_length=4096,
    )


def create_test_document(
    directory: Path,
    name: str,
    picture_count: int,
):
    source_path = directory / f"{name}.txt"
    json_path = directory / f"{name}.json"

    source_path.write_text(
        f"Synthetic test document: {name}",
        encoding="utf-8",
    )

    document = DoclingDocument(name=name)

    document.add_heading(
        text=f"Test document {name}",
        level=1,
    )

    document.add_text(
        label=DocItemLabel.PARAGRAPH,
        text="This document contains synthetic test data.",
    )

    table_data = TableData(
        num_rows=2,
        num_cols=2,
        table_cells=[
            TableCell(
                text="Parameter",
                start_row_offset_idx=0,
                end_row_offset_idx=1,
                start_col_offset_idx=0,
                end_col_offset_idx=1,
                column_header=True,
            ),
            TableCell(
                text="Value",
                start_row_offset_idx=0,
                end_row_offset_idx=1,
                start_col_offset_idx=1,
                end_col_offset_idx=2,
                column_header=True,
            ),
            TableCell(
                text="Temperature",
                start_row_offset_idx=1,
                end_row_offset_idx=2,
                start_col_offset_idx=0,
                end_col_offset_idx=1,
            ),
            TableCell(
                text="25",
                start_row_offset_idx=1,
                end_row_offset_idx=2,
                start_col_offset_idx=1,
                end_col_offset_idx=2,
            ),
        ],
    )

    document.add_table(data=table_data)

    for _ in range(picture_count):
        document.add_picture()

    json_path.write_text(
        document.model_dump_json(),
        encoding="utf-8",
    )

    return {
        "conversion_status": "success",
        "file_path": source_path,
        "json_path": json_path,
    }


def test_docling_chunking(tmp_path, monkeypatch):
    # Replace the downloaded tokenizer with a local tokenizer.
    monkeypatch.setattr(
        docling_helpers.AutoTokenizer,
        "from_pretrained",
        lambda *args, **kwargs: create_test_tokenizer(),
    )

    document_a = create_test_document(
        directory=tmp_path,
        name="document_a",
        picture_count=0,
    )

    document_b = create_test_document(
        directory=tmp_path,
        name="document_b",
        picture_count=1,
    )

    docling_summary = [
        {
            "profile": "doclingNative",
            "files": [document_a],
        },
        {
            "profile": "doclingOCR",
            "files": [
                document_b,
                {"conversion_status": "failed"},
            ],
        },
    ]

    results = docling_chunking(docling_summary)

    # Only successful conversions should be processed.
    assert len(results) == 2

    expected_assets = {
        "document_a.txt": (0, 1),
        "document_b.txt": (1, 1),
    }

    document_ids = []

    for result in results:
        source_path = Path(result["file_path"])
        chunking_result = result["chunking_result"]
        assets = result["assets"]

        picture_count = len(assets["pictures"])
        table_count = len(assets["tables"])

        assert (picture_count, table_count) == (
            expected_assets[source_path.name]
        )

        # Verify document identity.
        expected_id = hashlib.sha256(
            source_path.read_bytes()
        ).hexdigest()

        assert chunking_result["document_id"] == expected_id

        document_ids.append(expected_id)

        # Verify chunk generation.
        chunks = chunking_result["chunks"]

        assert len(chunks) > 0
        assert chunking_result["chunk_count"] == len(chunks)
        assert not chunking_result["token_overflow"]

        valid_asset_refs = {
            asset["source_ref"]
            for asset_type in ("pictures", "tables")
            for asset in assets[asset_type]
        }

        linked_asset_refs = set()

        for chunk in chunks:
            assert chunk["document_id"] == expected_id
            assert chunk["token_count"] > 0

            metadata = chunk["metadata"]
            asset_refs = set(metadata["asset_refs"])
            source_refs = set(metadata["source_refs"])

            assert asset_refs == (
                source_refs & valid_asset_refs
            )

            linked_asset_refs.update(asset_refs)

        # Verify that table assets are linked to chunks.
        table_refs = {
            table["source_ref"]
            for table in assets["tables"]
        }

        assert table_refs <= linked_asset_refs

    # Different documents must have different IDs.
    assert len(set(document_ids)) == 2