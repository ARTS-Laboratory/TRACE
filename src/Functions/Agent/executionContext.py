from dataclasses import dataclass, replace
from uuid import uuid4
from datetime import datetime, timezone
from dataclasses import asdict

@dataclass(frozen=True)
class ExecutionContext:
    conversation_id: int
    assistant_message_id: int | None
    job_id: str
    agent_id: str | None
    agent_invocation_id: str | None
    span_id: str
    parent_span_id: str | None


def create_root_context(
    conversation_id: int, assistant_message_id: int | None
) -> ExecutionContext:

    root_context = ExecutionContext(
        conversation_id=conversation_id,
        assistant_message_id=assistant_message_id,
        job_id=str(uuid4()),
        agent_id=None,
        agent_invocation_id=None,
        span_id=str(uuid4()),
        parent_span_id=None,
    )

    return root_context


def create_child_context(parent: ExecutionContext) -> ExecutionContext:

    child = replace(
        parent,
        parent_span_id=parent.span_id,
    )

    child = replace(
        child,
        span_id=str(uuid4()),
    )

    return child


def create_agent_context(parent: ExecutionContext, agent_id: str) -> ExecutionContext:
    child = create_child_context(parent)

    return replace(
        child,
        agent_id=agent_id,
        agent_invocation_id=child.span_id,
    )

def create_span_event(
    context: ExecutionContext,
    event_type: str,
    span_type: str
) -> dict:
    time = datetime.now(timezone.utc).isoformat()

    
    return {
        "type": event_type,
        "conversation_id": context.conversation_id,
        "assistant_message_id": context.assistant_message_id,
        "tool_call_id": None,
        "data": {
            "span_type": span_type,
            "job_id": context.job_id,
            "agent_id": context.agent_id,
            "agent_invocation_id": context.agent_invocation_id,
            "span_id": context.span_id,
            "parent_span_id": context.parent_span_id,
            "timestamp": time,
        },
    }