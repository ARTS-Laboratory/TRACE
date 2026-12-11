import asyncio
import json
import shutil
import uuid
from contextlib import asynccontextmanager
from copy import deepcopy
from pathlib import Path
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

import requests
from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from Functions.Agent.executionContext import create_root_context, create_span_event
from Functions.Agent.factory import create_runtime
from Functions.Conversation.manager import ConversationManager
from Functions.Model.config import DATA_PATH
from Functions.Model.llama_cpp_server import LlamaCppServerManager
from Functions.RAG.job_store import IngestionJobStore
from Functions.RAG.retrieval import keyword_search, vector_search
from Functions.RAG.worker import IngestionWorker
from Functions.Storage.database import Database
from Functions.Tools.createVisual import CreateVisual
from Functions.Visuals.schemas import ChecklistSpec, ChecklistState

runtime = None
database = None
conversation_manager = None
llama_cpp_server = None
pending_attachments = {}
chat_tasks = {}


class UpdateName(BaseModel):
    title: str


class CollectionCreate(BaseModel):
    collection_name: str
    collection_description: str


class QueryCollection(BaseModel):
    collection_name: str
    query: str
    method: Literal["vector", "keyword"] = "vector"
    limit: int = Field(default=10, ge=1)


class ApproveSkillRequest(BaseModel):
    expected_content_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global runtime
    global database
    global conversation_manager
    global llama_cpp_server

    database = None
    conversation_manager = None
    llama_cpp_server = None
    worker = None

    runtime = await create_runtime()

    try:
        llama_cpp_server = LlamaCppServerManager()

        database = Database()
        database.recover_interrupted_skill_install_requests()

        store = IngestionJobStore()
        store.recover_interrupted_jobs()
        app.state.ingestion_store = store

        worker = IngestionWorker(
            store=store,
            embedding=runtime.embedding,
            qdrant_db=runtime.qdrant_db,
        )

        conversation_manager = ConversationManager(
            runtime=runtime,
            database=database,
        )

        worker.start()
        yield

    finally:
        try:
            if worker is not None:
                await asyncio.to_thread(worker.stop)
        finally:
            try:
                if llama_cpp_server is not None:
                    await llama_cpp_server.stop()
            finally:
                try:
                    await runtime.shutdown()
                finally:
                    if database is not None:
                        database.connection.close()


app = FastAPI(lifespan=lifespan)

app.mount("/static", StaticFiles(directory="Web/static"), name="static")


@app.get("/")
async def root():
    return FileResponse("Web/static/index.html")


@app.get("/api/conversations")
async def get_conversations():
    return conversation_manager.get_conversations()


@app.post("/api/conversations")
async def create_conversation():
    conversation_id = conversation_manager.create()

    return {"id": conversation_id}


@app.get("/api/conversations/{conversation_id}")
async def get_conversation(conversation_id: int):
    conversation = conversation_manager.get_conversation(conversation_id)

    if conversation is None:
        return {"error": "Conversation not found"}

    return conversation


@app.post("/api/attachments")
async def upload_attachments(
    file: UploadFile = File(...),
    conversation_id: int = Form(...),
    message_id: int = Form(...),
):
    conversation = conversation_manager.get_conversation(conversation_id)

    if conversation is None:
        return {"error": "Conversation not found"}

    messages = conversation["messages"]

    match = None
    for message in messages:
        if message_id != message["id"]:
            continue

        match = message
        break

    if match is None:
        return {"error": "Message not found"}

    if match["role"] != "user":
        return {"error": "Message not from user"}

    conversation_media = DATA_PATH / "media" / str(conversation_id)

    conversation_media.mkdir(parents=True, exist_ok=True)

    contents = await file.read()
    original = Path(file.filename)
    name = original.stem.replace(" ", "_")
    extension = original.suffix

    stored_name = f"{conversation_id}_{message_id}_{uuid.uuid7()}_{name}{extension}"
    file_path = conversation_media / stored_name

    file_path.write_bytes(contents)

    attachment_id = conversation_manager.add_attachment(
        conversation_id=conversation_id,
        message_id=match["id"],
        original_name=file.filename,
        file_path=file_path,
        content_type=file.content_type,
        size=len(contents),
    )

    if attachment_id is None:
        file_path.unlink()
        return {"error": "Failed to save attachment"}

    event = pending_attachments.get(message_id)

    if event is not None:
        event.set()

    return {
        "attached": True,
        "id": attachment_id,
    }


@app.get("/api/attachments/{attachment_id}")
async def get_attachment(attachment_id: int):
    attachment = conversation_manager.get_attachment_by_id(attachment_id=attachment_id)

    if attachment is None:
        return {"error": "Attachment not found"}

    file_path = Path(attachment["file_path"])

    if not file_path.exists():
        return {"error": "File not found"}

    return FileResponse(file_path, media_type=attachment["content_type"])


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.patch("/api/conversations/{conversation_id}")
async def rename_conversation(conversation_id: int, new_name: UpdateName):
    renamed = conversation_manager.rename(conversation_id, new_name.title)

    if not renamed:
        return {"error": "Conversation not found"}

    return {"renamed": True, "id": conversation_id, "title": renamed}


@app.delete("/api/conversations/{conversation_id}")
async def delete_conversation(conversation_id: int):
    deleted = conversation_manager.delete(conversation_id)

    if not deleted:
        return {"error": "Conversation not found"}

    return {"deleted": True, "id": conversation_id}


@app.get("/api/chromadb/collections")
async def get_chromadb_collections():
    collections = runtime.chroma_db.get_collections()
    return {"collections": collections}


@app.delete("/api/chromadb/collections/{collection_name}")
async def delete_chromadb_collection(collection_name: str):

    deleted_collection = runtime.chroma_db.delete_collection(collection_name)

    if not deleted_collection:
        return {"error": "Collection not deleted"}

    return {"deleted": True, "collection": collection_name}


@app.post("/api/chromadb/collections")
async def create_collection(data: CollectionCreate):

    created_collection = runtime.chroma_db.create_collection(
        data.collection_name, data.collection_description
    )

    if not created_collection:
        return {"error": "Collection creation failed."}

    return {
        "created": True,
        "collection": data.collection_name,
        "description": data.collection_description,
    }


@app.get("/api/rag/collections")
def get_qdrant_collections():
    collections = runtime.qdrant_db.get_collections()
    return {"collections": collections}


@app.post("/api/rag/collections")
def create_qdrant_collection(data: CollectionCreate):
    created = runtime.qdrant_db.create_collection(
        data.collection_name, data.collection_description
    )

    if not created:
        return {"error": "Collection creation failed."}

    return {
        "created": created,
        "collection": data.collection_name,
        "description": data.collection_description,
    }


@app.delete("/api/rag/collections/{collection_name}")
def delete_qdrant_collection(collection_name: str):
    deleted = runtime.qdrant_db.delete_collection(collection_name=collection_name)

    if not deleted:
        return {"error": "Collection not deleted."}

    return {"deleted": deleted, "collection": collection_name}


@app.post("/api/rag/search")
def search_collection(data: QueryCollection):
    try:
        if data.method == "vector":
            search_results = vector_search(
                collection_name=data.collection_name,
                query=data.query,
                embedding=runtime.embedding,
                qdrant_db=runtime.qdrant_db,
                limit=data.limit,
            )

            return {
                "collection_name": data.collection_name,
                "method": data.method,
                "results": search_results,
            }

        search_results = keyword_search(
            collection_name=data.collection_name,
            query=data.query,
            embedding=runtime.embedding,
            qdrant_db=runtime.qdrant_db,
            limit=data.limit,
        )

        return {
            "collection_name": data.collection_name,
            "method": data.method,
            "results": search_results,
        }
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/rag/ingest", status_code=202)
def ingest_rag_document(
    collection_name: str = Form(...),
    file: UploadFile = File(...),
):
    try:
        input_directory = DATA_PATH / "input"
        input_directory.mkdir(parents=True, exist_ok=True)

        original_name = Path(file.filename or "document").name
        source_path = input_directory / f"{uuid.uuid4().hex}_{original_name}"

        with open(source_path, "wb") as destination:
            shutil.copyfileobj(file.file, destination)

        job_id = app.state.ingestion_store.create_job(
            collection_name=collection_name,
            original_name=original_name,
            source_path=source_path,
        )

        return {"job_id": job_id, "status": "queued"}
    finally:
        file.file.close()


@app.get("/api/rag/jobs/{job_id}")
def get_job(job_id: str):
    job = app.state.ingestion_store.get_job(job_id=job_id)

    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")

    stage_timings = json.loads(job["stage_timings_json"])
    stage_started_at = job["stage_started_at"]
    result = json.loads(job["result_json"]) if job["result_json"] is not None else None

    return {
        "job_id": job["job_id"],
        "collection_name": job["collection_name"],
        "original_name": job["original_name"],
        "status": job["status"],
        "stage": job["stage"],
        "created_at": job["created_at"],
        "started_at": job["started_at"],
        "finished_at": job["finished_at"],
        "stage_started_at": stage_started_at,
        "stage_timings": stage_timings,
        "result": result,
        "error": job["error"],
    }


@app.get("/api/logs/{service}")
def get_service_logs(service: str, tail: int = 200):
    if tail < 1 or tail > 1000:
        raise HTTPException(status_code=422, detail="Tail must be between 1 and 1000")

    try:
        parameters = urlencode({"tail": tail})
        url = f"http://controller:8090/logs/{service}?{parameters}"

        with urlopen(url, timeout=20) as response:
            result = json.load(response)

        return result
    except HTTPError as error:
        status_code = 404 if error.code == 404 else 503
        detail = (
            "Log service not found" if status_code == 404 else "Log gateway unavailable"
        )
        raise HTTPException(status_code=status_code, detail=detail) from error

    except (URLError, TimeoutError) as error:
        raise HTTPException(
            status_code=503,
            detail="Log gateway unavailable",
        ) from error


@app.get("/api/visuals/{visual_id}")
async def get_visual(visual_id: int):
    visual = database.get_visual(visual_id=visual_id)

    if visual is None:
        raise HTTPException(status_code=404, detail="Visual not found")

    visual["state"] = database.get_visual_state(visual_id=visual_id)

    return visual


@app.put("/api/visuals/{visual_id}/state")
async def save_visual_state(visual_id: int, state: ChecklistState):
    visual = database.get_visual(visual_id=visual_id)

    if visual is None:
        raise HTTPException(status_code=404, detail="Visual not found")

    if visual["spec"]["type"] != "checklist":
        raise HTTPException(
            status_code=400,
            detail="This visual does not support checklist state",
        )

    spec = ChecklistSpec.model_validate(visual["spec"])

    valid_ids = {item.id for item in spec.checklist_items}
    unknown_ids = set(state.checked) - valid_ids

    if unknown_ids:
        raise HTTPException(
            status_code=422,
            detail={
                "message": "Unknown checklist item IDs",
                "unknown_ids": sorted(unknown_ids),
            },
        )

    saved_state = state.model_dump()
    database.save_visual_state(
        visual_id=visual_id,
        state=saved_state,
    )

    return {"visual_id": visual_id, "state": saved_state}


@app.get("/api/conversations/{conversation_id}/skills/{skill_package_id}/review")
async def review_skill_package(
    conversation_id: int,
    skill_package_id: int,
):
    conversation = database.get_conversation(conversation_id=conversation_id)

    if conversation is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found.",
        )

    if not database.can_access_skill_package(
        conversation_id=conversation_id,
        skill_package_id=skill_package_id,
    ):
        raise HTTPException(
            status_code=404,
            detail="Skill package not found.",
        )

    skill_package = database.get_skill_package_by_id(skill_package_id=skill_package_id)

    if skill_package is None:
        raise HTTPException(status_code=404, detail="Skill package not found")

    try:
        skill_metadata = conversation_manager.review_skill_package(
            skill_package_id=skill_package_id
        )

        return skill_metadata

    except requests.exceptions.RequestException as error:
        raise github_http_exception(error) from error
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@app.post("/api/skills/{skill_package_id}/approve")
async def approve_skill_package(skill_package_id: int, data: ApproveSkillRequest):
    skill_package = database.get_skill_package_by_id(skill_package_id=skill_package_id)

    if skill_package is None:
        raise HTTPException(status_code=404, detail="Skill package not found")

    try:
        skill_metadata = conversation_manager.approve_reviewed_skill_package(
            skill_package_id=skill_package_id,
            expected_content_hash=data.expected_content_hash,
        )

        return skill_metadata

    except requests.exceptions.RequestException as error:
        raise github_http_exception(error) from error
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@app.get("/api/conversations/{conversation_id}/skill-install-requests")
async def list_skill_install_requests(conversation_id: int):
    try:
        requests = conversation_manager.get_skill_install_requests(
            conversation_id=conversation_id
        )

        return requests
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.get(
    "/api/conversations/{conversation_id}/skill-install-requests/{request_id}/review"
)
async def review_skill_install(conversation_id: int, request_id: int):
    request = database.get_skill_install_request(request_id=request_id)

    if request is None or request["conversation_id"] != conversation_id:
        raise HTTPException(
            status_code=404,
            detail="Skill installation request not found.",
        )

    try:
        return await conversation_manager.review_skill_install_request(
            conversation_id=conversation_id,
            request_id=request_id,
        )
    except requests.exceptions.RequestException as error:
        raise github_http_exception(error) from error
    except ValueError as error:
        raise HTTPException(
            status_code=409,
            detail=str(error),
        ) from error


@app.post(
    "/api/conversations/{conversation_id}/skill-install-requests/{request_id}/approve"
)
async def approve_skill_install(conversation_id: int, request_id: int):
    request = database.get_skill_install_request(request_id=request_id)

    if request is None or request["conversation_id"] != conversation_id:
        raise HTTPException(
            status_code=404,
            detail="Skill installation request not found.",
        )

    try:
        return await conversation_manager.approve_skill_install_request(
            conversation_id=conversation_id,
            request_id=request_id,
        )
    except requests.exceptions.RequestException as error:
        raise github_http_exception(error) from error
    except ValueError as error:
        raise HTTPException(
            status_code=409,
            detail=str(error),
        ) from error


@app.post(
    "/api/conversations/{conversation_id}/skill-install-requests/{request_id}/deny"
)
async def deny_skill_install(conversation_id: int, request_id: int):
    request = database.get_skill_install_request(request_id=request_id)

    if request is None or request["conversation_id"] != conversation_id:
        raise HTTPException(
            status_code=404,
            detail="Skill installation request not found.",
        )

    try:
        return conversation_manager.deny_skill_install_request(
            conversation_id=conversation_id,
            request_id=request_id,
        )
    except ValueError as error:
        raise HTTPException(
            status_code=409,
            detail=str(error),
        ) from error


@app.get("/api/conversations/{conversation_id}/skills")
async def get_conversation_skills(conversation_id: int):
    try:
        status = conversation_manager.get_conversation_skill_status(
            conversation_id=conversation_id
        )

        return status
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


async def handle_chat(websocket: WebSocket, data):
    conversation_id = data["conversation_id"]

    root_context = None
    job_started = False
    job_terminated = False

    try:
        message = data["message"]
        has_attachment = data.get("has_attachment", False)
        agent = conversation_manager.get_agent(conversation_id)

        if agent is None:
            try:
                await websocket.send_json(
                    {"type": "error", "data": "Conversation not found"}
                )
            except WebSocketDisconnect:
                pass

            return

        message_id = database.add_message(
            conversation_id=conversation_id, role="user", content=message
        )

        if has_attachment:
            event = asyncio.Event()
            pending_attachments[message_id] = event

        await websocket.send_json(
            {
                "type": "user_message_saved",
                "data": {"conversation_id": conversation_id, "message_id": message_id},
            }
        )

        if has_attachment:
            try:
                await asyncio.wait_for(event.wait(), timeout=30.0)

            except TimeoutError:
                await websocket.send_json(
                    {"type": "error", "data": "Attachment upload failed. (Timedout)"}
                )
                return

            finally:
                pending_attachments.pop(message_id, None)

        title = conversation_manager.set_title_from_message(conversation_id, message)

        await websocket.send_json(
            {
                "type": "conversation_title",
                "data": {"conversation_id": conversation_id, "title": title},
            }
        )

        async def on_create_visual(spec):
            nonlocal active_text_block_id, active_block_text
            ids = database.add_visual_block(
                assistant_message_id=assistant_message_id, spec=spec.model_dump()
            )

            event = {
                "type": "block_created",
                "conversation_id": conversation_id,
                "assistant_message_id": assistant_message_id,
                "data": {
                    "id": ids["block_id"],
                    "type": "visual",
                    "visual_id": ids["visual_id"],
                },
            }

            active_text_block_id = None
            active_block_text = ""

            await send_event(event=event)

            return ids

        async def send_event(event):
            nonlocal active_text_block_id, active_block_text, response_text
            if event["type"] == "content_delta":
                active_block_text += event["data"]
                response_text += event["data"]

                if active_text_block_id is None:
                    active_text_block_id = database.add_response_block(
                        assistant_message_id=assistant_message_id,
                        block_type="text",
                        content=active_block_text,
                    )
                else:
                    database.update_response_block(
                        block_id=active_text_block_id, content=active_block_text
                    )

                event["assistant_message_id"] = assistant_message_id
                event["block_id"] = active_text_block_id

            try:
                await websocket.send_json(event)
            except WebSocketDisconnect:
                pass

        attachments = conversation_manager.get_attachments_for_message(
            message_id=message_id
        )

        await llama_cpp_server.ensure_running()

        active_text_block_id = None
        active_block_text = ""
        response_text = ""

        assistant_message_id = database.add_message(
            conversation_id=conversation_id, role="assistant", content="", thinking=""
        )

        root_context = create_root_context(
            conversation_id=conversation_id, assistant_message_id=assistant_message_id
        )

        event = create_span_event(
            context=root_context, event_type="span_started", span_type="job"
        )

        # print("ROOT CONTEXT", root_context)

        record_event = database.add_execution_event
        record_event(deepcopy(event))

        job_started = True

        await send_event(deepcopy(event))

        visual_tool = CreateVisual(on_create_visual=on_create_visual)
        agent.tool_manager.register(visual_tool)

        print("CHAT START", conversation_id)

        try:
            assistant = await agent.chat(
                message,
                attachments=attachments,
                on_event=send_event,
                assistant_message_id=assistant_message_id,
                record_event=record_event,
                execution_context=root_context,
            )
        finally:
            if agent.tool_manager.tools.get("create_visual") is visual_tool:
                del agent.tool_manager.tools["create_visual"]

        print("CHAT END", conversation_id)  # temporary debug

        database.update_message(
            message_id=assistant_message_id,
            content=response_text,
            thinking=assistant["thinking"],
        )

        event = create_span_event(
            context=root_context, event_type="span_completed", span_type="job"
        )
        record_event(deepcopy(event))

        job_terminated = True

        await send_event(deepcopy(event))

        await websocket.send_json({"type": "done", "conversation_id": conversation_id})

    except WebSocketDisconnect:
        if job_started and not job_terminated:
            event = create_span_event(
                context=root_context,
                event_type="span_interrupted",
                span_type="job",
            )

            record_event(deepcopy(event))
            job_terminated = True

    except Exception as e:
        if job_started and not job_terminated:
            event = create_span_event(
                context=root_context,
                event_type="span_failed",
                span_type="job",
            )

            record_event(deepcopy(event))
            job_terminated = True

            await send_event(deepcopy(event))

        try:
            await websocket.send_json(
                {
                    "type": "error",
                    "data": str(e),
                }
            )
        except WebSocketDisconnect:
            pass

    except asyncio.CancelledError:
        if job_started and not job_terminated:
            event = create_span_event(
                context=root_context,
                event_type="span_cancelled",
                span_type="job",
            )

            record_event(deepcopy(event))
            job_terminated = True

            await send_event(deepcopy(event))

        try:
            await websocket.send_json(
                {
                    "type": "cancelled",
                    "conversation_id": conversation_id,
                }
            )
        except WebSocketDisconnect:
            pass

        raise

    finally:
        current_task = asyncio.current_task()
        stored_task = chat_tasks.get(conversation_id)

        if stored_task is current_task:
            chat_tasks.pop(conversation_id, None)


@app.websocket("/ws/chat")
async def websocket_chat(websocket: WebSocket):
    await websocket.accept()

    try:
        while True:
            data = await websocket.receive_json()
            conversation_id = data["conversation_id"]

            if data.get("type") == "cancel":
                chat = chat_tasks.get(conversation_id)

                if chat is not None:
                    chat.cancel()
                    await websocket.send_json(
                        {"type": "cancelled", "conversation_id": conversation_id}
                    )

            else:
                chat = asyncio.create_task(handle_chat(websocket, data))
                chat_tasks[conversation_id] = chat

    except WebSocketDisconnect:
        active_tasks = list(chat_tasks.values())

        for task in active_tasks:
            task.cancel()


def github_http_exception(
    error: requests.exceptions.RequestException,
) -> HTTPException:
    if isinstance(error, requests.exceptions.Timeout):
        return HTTPException(
            status_code=504,
            detail="GitHub did not respond in time. Please try again later.",
        )

    if isinstance(error, requests.exceptions.ConnectionError):
        return HTTPException(
            status_code=503,
            detail="GitHub is temporarily unreachable. Please try again later.",
        )

    if isinstance(error, requests.exceptions.HTTPError):
        response = error.response

        # Error responses can evaluate as False, so check explicitly.
        if response is not None:
            status = response.status_code

            rate_limited = status == 429 or (
                status == 403
                and (
                    str(response.headers.get("X-RateLimit-Remaining", "")).strip()
                    == "0"
                    or bool(response.headers.get("Retry-After"))
                )
            )

            if rate_limited:
                return HTTPException(
                    status_code=503,
                    detail="GitHub rate limit reached. Please try again later.",
                )

            if 500 <= status < 600:
                return HTTPException(
                    status_code=503,
                    detail=(
                        "GitHub is temporarily unavailable. Please try again later."
                    ),
                )

            if status == 401:
                return HTTPException(
                    status_code=502,
                    detail=(
                        "GitHub authentication failed. "
                        "Check the server's GitHub credentials."
                    ),
                )

        return HTTPException(
            status_code=502,
            detail="GitHub could not provide the requested content.",
        )

    return HTTPException(
        status_code=502,
        detail="The GitHub request could not be completed.",
    )
