from dataclasses import dataclass, field
from enum import Enum

from docling.datamodel.layout_model_specs import (
    DOCLING_LAYOUT_HERON,
    LayoutModelConfig,
)
from docling.datamodel.pipeline_options import (
    TableFormerMode,
)
from docling_core.types.doc import PictureClassificationLabel


class profileNames(str, Enum):
    doclingOCRVLM_500M = "doclingOCRVLM_500M"
    doclingOCRVLM_2B = "doclingOCRVLM_2B"
    doclingOCR = "doclingOCR"
    doclingScannedOCR = "doclingScannedOCR"
    doclingNative = "doclingNative"
    marker = "marker"


@dataclass(frozen=True)
class doclingBaseOptions:
    name: profileNames

    # ===========================================
    # document processing options
    # ===========================================
    document_timeout: float | None = 120.0

    # accelerator options
    num_threads: int = 4
    accelerator_device: str = "cuda"
    use_flash_attention: bool = False

    # misc options
    enable_remote_services: bool = False
    allow_external_plugins: bool = False
    artifacts_path: str = None

    # ===========================================
    # document conversion options
    # ===========================================
    do_picture_classification: bool = False
    do_picture_description: bool = False

    # picture description base options
    picture_batch_size: int = 8
    picture_scale: float = 2.0
    picture_area_threshold: float = 0.05
    allowed_pictures: list[PictureClassificationLabel] = None
    denied_pictures: list[PictureClassificationLabel] = None
    picture_min_confidence: float = 0.0

    # picture description VLM options
    repo_id: str = "HuggingFaceTB/SmolVLM-256M-Instruct"
    prompt: str = (
        "Always begin with 'Picture description:'. "
        "In 2–3 sentences, describe the figure type, its main content, and any important labels, values, or relationships. "
        "Be concise and factual."
    )

    # ===========================================
    # processing paginated documents options
    # ===========================================

    image_scale: float = 1.0
    generate_page_images: bool = False
    generate_picture_images: bool = False


@dataclass(frozen=True)
class doclingPipelineOptions(doclingBaseOptions):
    do_table_structure: bool = True
    do_ocr: bool = True
    do_code_enrichment: bool = False
    do_formula_enrichment: bool = False

    force_backend_text: bool = False

    # table structure options
    do_cell_matching: bool = True
    tableformer_mode: TableFormerMode = TableFormerMode.ACCURATE

    # OCR engine options
    ocr_engine: str = "rapidOCR"
    ocr_batch_size: int = 4

    # Layout options
    use_docling_layout: bool = False
    model_spec: LayoutModelConfig = field(default_factory=lambda: DOCLING_LAYOUT_HERON)
    layout_batch_size: int = 4


@dataclass(frozen=True)
class doclingVLMPipelineOptions(doclingBaseOptions):
    generate_page_images: bool = True
    image_scale: float = 2.0

    vlm_preset: str = "granite_docling_v2_500m"


@dataclass(frozen=True)
class markerPipelineOptions:
    name: profileNames

    pageRanges: str | None = None

    forceOCR: bool = False
    paginateOutput: bool = True
    stripExistingOCR: bool = False

    useLLM: bool = False
    redoInlineMath: bool = False

    mode: str = "balanced"

    llmService: str | None = None
