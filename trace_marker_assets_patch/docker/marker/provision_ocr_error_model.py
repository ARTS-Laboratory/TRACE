"""Provision the Surya OCR-error model into its expected local cache."""

import hashlib
import json
import os
from pathlib import Path

from huggingface_hub import snapshot_download

REPOSITORY = "datalab-to/ocr_error_detection"
# Full Hugging Face commit SHA; do not replace with the moving `main` branch.
REVISION = "c1cbda3757670fd520553eaa5197656d331de414"
DESTINATION = Path(
    "/root/.cache/datalab/models/ocr_error_detection/2025_02_18"
)
FILES = (
    ".gitattributes",
    "README.md",
    "config.json",
    "model.safetensors",
    "special_tokens_map.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "vocab.txt",
)
MODEL_SHA256 = "42cd5698d62dcdd408628fe6d67c3e1981fc90523ca286f358f1dea8e212de3e"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> None:
    DESTINATION.mkdir(parents=True, exist_ok=True)

    snapshot = Path(
        snapshot_download(
            repo_id=REPOSITORY,
            revision=REVISION,
            allow_patterns=list(FILES),
        )
    )

    for filename in FILES:
        source = snapshot / filename
        target = DESTINATION / filename
        if not source.is_file():
            raise FileNotFoundError(f"Expected model artifact is missing: {source}")
        if source.resolve() != target.resolve():
            # Copy from the HF cache into Surya's exact expected cache layout.
            import shutil

            shutil.copy2(source, target)

    actual_hash = sha256(DESTINATION / "model.safetensors")
    if actual_hash != MODEL_SHA256:
        raise RuntimeError(
            "OCR-error model checksum mismatch: "
            f"expected {MODEL_SHA256}, got {actual_hash}"
        )

    manifest = {"files": list(FILES)}
    (DESTINATION / "manifest.json").write_text(
        json.dumps(manifest, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    missing = [name for name in FILES if not (DESTINATION / name).is_file()]
    if missing:
        raise RuntimeError(f"Model provisioning incomplete; missing: {missing}")

    print(f"Provisioned {REPOSITORY}@{REVISION} into {DESTINATION}")
    print(f"Verified model.safetensors SHA-256: {actual_hash}")


if __name__ == "__main__":
    main()
