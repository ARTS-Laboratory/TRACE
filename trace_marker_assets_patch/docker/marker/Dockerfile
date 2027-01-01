FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SURYA_INFERENCE_BACKEND=vllm \
    SURYA_INFERENCE_URL=http://surya:8000/v1 \
    HF_HUB_DISABLE_TELEMETRY=1

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        libglib2.0-0 \
        libgl1 \
        libgomp1 \
        libjpeg62-turbo \
        libpng16-16 \
    && rm -rf /var/lib/apt/lists/*

COPY docker/marker/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Provision all Datalab/Suryа assets while building the image, not at runtime.
COPY docker/marker/provision_ocr_error_model.py /tmp/provision_ocr_error_model.py
RUN python /tmp/provision_ocr_error_model.py && \
    rm /tmp/provision_ocr_error_model.py

# The font is a project asset; make the build fail clearly if it is not present.
COPY docker/marker/fonts/GoNotoCurrent-Regular.ttf /tmp/GoNotoCurrent-Regular.ttf
RUN install -D -m 0644 /tmp/GoNotoCurrent-Regular.ttf \
      /usr/local/lib/python3.12/site-packages/static/fonts/GoNotoCurrent-Regular.ttf && \
    rm /tmp/GoNotoCurrent-Regular.ttf

COPY docker/marker/server.py /app/server.py
COPY docker/marker/markerParser.py /app/markerParser.py
COPY docker/marker/parsing_profiles.py /app/parsing_profiles.py
COPY docker/marker/parser_settings.py /app/parser_settings.py

EXPOSE 8002

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8002"]
