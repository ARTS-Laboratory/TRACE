from docling.datamodel.accelerator_options import (
    AcceleratorDevice,
    AcceleratorOptions,
)
from docling.datamodel.pipeline_options import (
    EasyOcrOptions,
    LayoutOptions,
    PictureDescriptionVlmOptions,
    RapidOcrOptions,
    TableFormerMode,
    TableStructureOptions,
    ThreadedPdfPipelineOptions,
    VlmConvertOptions,
    VlmPipelineOptions,
)
from docling.datamodel.vlm_engine_options import (
    TransformersVlmEngineOptions,
)

from Functions.RAG.parsing_profiles.parsing_profiles import (
    doclingPipelineOptions,
    doclingVLMPipelineOptions,
    profileNames,
)

doclingProfiles: dict[
    profileNames,
    doclingPipelineOptions | doclingVLMPipelineOptions,
] = {
    profileNames.doclingNative: doclingPipelineOptions(
        name=profileNames.doclingNative,
        do_ocr=True,
        ocr_engine="rapidocr",
        do_table_structure=True,
        tableformer_mode=TableFormerMode.ACCURATE,
        generate_page_images=False,
        generate_picture_images=False,
        do_formula_enrichment=True,
        do_picture_description=False,
        image_scale=1.0,
    ),
    profileNames.doclingScannedOCR: doclingPipelineOptions(
        name=profileNames.doclingScannedOCR,
        do_ocr=True,
        ocr_engine="rapidocr",
        ocr_batch_size=1,
        layout_batch_size=1,
        do_table_structure=True,
        tableformer_mode=TableFormerMode.ACCURATE,
        do_cell_matching=True,
        generate_page_images=False,
        generate_picture_images=True,
        use_docling_layout=False,
        image_scale=1.1,
        num_threads=2,
        do_picture_description=False,
    ),
    profileNames.doclingOCR: doclingPipelineOptions(
        name=profileNames.doclingOCR,
        do_ocr=True,
        ocr_engine="rapidocr",
        do_table_structure=True,
        tableformer_mode=TableFormerMode.ACCURATE,
        do_cell_matching=True,
        generate_picture_images=True,
        generate_page_images=False,
        use_docling_layout=True,
        image_scale=1.25,
        do_picture_description=False,
    ),
    profileNames.doclingOCRVLM_500M: doclingVLMPipelineOptions(
        name=profileNames.doclingOCRVLM_500M,
    ),
    profileNames.doclingOCRVLM_2B: doclingVLMPipelineOptions(
        name=profileNames.doclingOCRVLM_2B, vlm_preset="granite_docling_v2_2b"
    ),
}


def doclingSettings(
    profile: (doclingPipelineOptions | doclingVLMPipelineOptions),
) -> ThreadedPdfPipelineOptions | VlmPipelineOptions:
    if isinstance(profile, doclingVLMPipelineOptions):
        options = VlmPipelineOptions(
            vlm_options=VlmConvertOptions.from_preset(
                profile.vlm_preset, engine_options=TransformersVlmEngineOptions()
            )
        )

        options.generate_page_images = profile.generate_page_images

    elif isinstance(profile, doclingPipelineOptions):
        options = ThreadedPdfPipelineOptions()

        # Tables
        options.do_table_structure = profile.do_table_structure
        options.table_structure_options = TableStructureOptions(
            do_cell_matching=profile.do_cell_matching,
            mode=(profile.tableformer_mode),
        )

        # OCR
        options.do_ocr = profile.do_ocr
        options.ocr_batch_size = profile.ocr_batch_size
        if profile.ocr_engine == "rapidocr":
            options.ocr_options = RapidOcrOptions(
                backend="torch",
                lang=["english"],
                print_verbose=False,
            )
        else:
            options.ocr_options = EasyOcrOptions()

        # Layout
        options.layout_batch_size = profile.layout_batch_size
        if profile.use_docling_layout:
            options.layout_options = LayoutOptions(model_spec=profile.model_spec)

        # Enrichments
        options.do_formula_enrichment = profile.do_formula_enrichment
        options.do_code_enrichment = profile.do_code_enrichment
        options.generate_page_images = profile.generate_page_images

    # ===========================================
    # document processing options
    # ===========================================
    options.document_timeout = profile.document_timeout

    # accelerator options
    options.accelerator_options = AcceleratorOptions(
        num_threads=profile.num_threads,
        device=AcceleratorDevice(profile.accelerator_device),
        cuda_use_flash_attention2=profile.use_flash_attention,
    )

    # misc processing options
    options.enable_remote_services = profile.enable_remote_services
    options.allow_external_plugins = profile.allow_external_plugins
    options.artifacts_path = profile.artifacts_path

    # ===========================================
    # document conversion options
    # ===========================================
    options.do_picture_classification = profile.do_picture_classification
    options.do_picture_description = profile.do_picture_description

    # picture description base options
    if profile.do_picture_description:
        options.picture_description_options = PictureDescriptionVlmOptions(
            batch_size=profile.picture_batch_size,
            scale=profile.picture_scale,
            picture_area_threshold=profile.picture_area_threshold,
            classification_allow=profile.allowed_pictures,
            classification_deny=profile.denied_pictures,
            classification_min_confidence=profile.picture_min_confidence,
            repo_id=profile.repo_id,
            prompt=profile.prompt,
        )

    # Images
    options.images_scale = profile.image_scale
    options.generate_picture_images = profile.generate_picture_images

    return options
