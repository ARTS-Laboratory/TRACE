import asyncio
import json
from copy import deepcopy

from Functions.Agent.executionContext import (
    ExecutionContext,
    create_agent_context,
    create_child_context,
    create_span_event,
)
from Functions.Agent.streaming import streamResponse
from Functions.responseStats import ResponseStats
from Skills.provenance import collect_skill_context


class Agent:
    def __init__(
        self, tool_manager, conversation, mcp_manager, model_manager, conversation_id
    ):
        self.tool_manager = tool_manager
        self.conversation = conversation
        self.mcp_manager = mcp_manager
        self.model_manager = model_manager
        self.conversation_id = conversation_id

    async def chat(
        self,
        user_input,
        attachments=None,
        on_event=None,
        assistant_message_id=None,
        execution_context: ExecutionContext | None = None,
        record_event=None,
    ):
        stats = ResponseStats()
        stats.set_model(self.model_manager.info)
        self.conversation.add_user(user_input, attachments)
        model_iteration = 0

        agent_context = None
        agent_started = False
        agent_terminated = False

        try:
            if execution_context is not None:
                agent_context = create_agent_context(
                    execution_context, agent_id="glorp-cat-agent"
                )

                agent_event = create_span_event(
                    context=agent_context, event_type="span_started", span_type="agent"
                )
                if record_event:
                    record_event(deepcopy(agent_event))

                agent_started = True

                if on_event:
                    await on_event(deepcopy(agent_event))

            else:
                agent_context = None

            # print("AGENT CONTEXT", agent_context) #temporary debug

            while True:
                visual_created = False

                model_messages = self.conversation.get_model_messages()

                if visual_created:
                    reminder = (
                        "\n\nCurrent-turn visual output rule:\n"
                        "A create_visual call has succeeded. The application displays "
                        "that visual automatically. Do not repeat its contents as a "
                        "Markdown table, checklist, list, or prose summary unless the "
                        "user explicitly requested duplicate output. "
                        "Provide only a brief confirmation and any requested source "
                        "links or additional explanation. Additional explanation "
                        "must add information rather than reconstruct the visual. "
                        "Do not mention internal IDs or output-format compliance. "
                        "Continue using tools if needed to complete the remaining "
                        "request, but do not recreate an already completed visual "
                        "merely to acknowledge it."
                    )

                    model_messages[0] = {
                        **model_messages[0],
                        "content": model_messages[0]["content"] + reminder,
                    }

                skill_context = collect_skill_context(model_messages)
                model_iteration += 1

                model_name = self.model_manager.info.name
                model_context = None
                model_started = False
                model_terminated = False

                if agent_context is not None:
                    model_context = create_child_context(agent_context)

                try:
                    if model_context is not None:
                        model_event = create_span_event(
                            context=model_context,
                            event_type="span_started",
                            span_type="model_iteration",
                        )

                        model_event["data"]["model_name"] = model_name
                        model_event["data"]["model_iteration"] = model_iteration

                        if record_event:
                            record_event(deepcopy(model_event))

                        model_started = True

                        if on_event:
                            await on_event(deepcopy(model_event))

                    assistant = await streamResponse(
                        model_messages,
                        self.tool_manager,
                        stats,
                        on_event=on_event,
                        conversation_id=self.conversation_id,
                    )

                    if model_context is not None:
                        model_event = create_span_event(
                            context=model_context,
                            event_type="span_completed",
                            span_type="model_iteration",
                        )

                        model_event["data"]["statistics"] = stats.iteration_to_dict()
                        model_event["data"]["model_name"] = model_name
                        model_event["data"]["model_iteration"] = model_iteration

                        if record_event:
                            record_event(deepcopy(model_event))

                        model_terminated = True

                        if on_event:
                            await on_event(deepcopy(model_event))

                except asyncio.CancelledError:
                    try:
                        if (
                            model_started
                            and not model_terminated
                            and model_context is not None
                        ):
                            model_event = create_span_event(
                                context=model_context,
                                event_type="span_cancelled",
                                span_type="model_iteration",
                            )

                            model_event["data"]["model_name"] = model_name
                            model_event["data"]["model_iteration"] = model_iteration

                            if record_event:
                                record_event(deepcopy(model_event))

                            model_terminated = True

                            if on_event:
                                await on_event(deepcopy(model_event))

                    except (Exception, asyncio.CancelledError) as error:
                        print(
                            f"Failed to emit model cancellation event: {error}",
                            flush=True,
                        )

                    raise

                except Exception:
                    try:
                        if (
                            model_started
                            and not model_terminated
                            and model_context is not None
                        ):
                            model_event = create_span_event(
                                context=model_context,
                                event_type="span_failed",
                                span_type="model_iteration",
                            )

                            model_event["data"]["model_name"] = model_name
                            model_event["data"]["model_iteration"] = model_iteration

                            if record_event:
                                record_event(deepcopy(model_event))

                            model_terminated = True

                            if on_event:
                                await on_event(deepcopy(model_event))

                    except (Exception, asyncio.CancelledError) as error:
                        print(
                            f"Failed to emit model failure event: {error}",
                            flush=True,
                        )

                    raise

                span_id = None
                if model_context is not None:
                    span_id = model_context.span_id

                context_event = {
                    "type": "model_response_context",
                    "conversation_id": self.conversation_id,
                    "assistant_message_id": assistant_message_id,
                    "tool_call_id": None,
                    "data": {
                        "model_iteration": model_iteration,
                        "skill_context": deepcopy(skill_context),
                        "span_id": span_id,
                    },
                }

                if record_event:
                    record_event(deepcopy(context_event))

                if on_event:
                    await on_event(deepcopy(context_event))

                # print("DEBUG: streamResponse returned", flush=True)

                self.conversation.add_assistant(
                    assistant["thinking"], assistant["content"], assistant["tool_calls"]
                )

                if record_event and assistant["thinking"]:
                    record_event(
                        {
                            "type": "thinking_block",
                            "conversation_id": self.conversation_id,
                            "assistant_message_id": assistant_message_id,
                            "tool_call_id": None,
                            "data": {
                                "text": assistant["thinking"],
                                "span_id": span_id,
                            },
                        }
                    )

                if not assistant["tool_calls"]:
                    break

                tool_messages = await self.tool_manager.execute_calls(
                    stats,
                    assistant["tool_calls"],
                    on_event=on_event,
                    conversation_id=self.conversation_id,
                    assistant_message_id=assistant_message_id,
                    record_event=record_event,
                    skill_context=skill_context,
                    execution_context=agent_context,
                )

                self.conversation.add_tool_messages(tool_messages)

                for tool_message in tool_messages:
                    if tool_message.get("name") != "create_visual":
                        continue

                    result = json.loads(tool_message["content"])

                    if (
                        isinstance(result, dict)
                        and "error" not in result
                        and "visual_id" in result
                        and "block_id" in result
                    ):
                        visual_created = True

            # print("DEBUG: starting load_active", flush=True)
            await self.model_manager.load()
            # print("DEBUG: load_active returned", flush=True)

            stats.finish()

            response_stats = {
                "type": "response_stats",
                "conversation_id": self.conversation_id,
                "assistant_message_id": assistant_message_id,
                "tool_call_id": None,
                "data": stats.to_dict(),
            }

            if record_event:
                record_event(deepcopy(response_stats))

            if on_event:
                await on_event(deepcopy(response_stats))

            stats.print_stats()

            if agent_context is not None:
                agent_event = create_span_event(
                    context=agent_context,
                    event_type="span_completed",
                    span_type="agent",
                )

                if record_event:
                    record_event(deepcopy(agent_event))

                agent_terminated = True

                if on_event:
                    await on_event(deepcopy(agent_event))

            return {"content": assistant["content"], "thinking": assistant["thinking"]}

        except asyncio.CancelledError:
            try:
                if agent_started and not agent_terminated and agent_context is not None:
                    event = create_span_event(
                        context=agent_context,
                        event_type="span_cancelled",
                        span_type="agent",
                    )

                    if record_event:
                        record_event(deepcopy(event))

                    agent_terminated = True

                    if on_event:
                        await on_event(deepcopy(event))

            except (Exception, asyncio.CancelledError) as error:
                print(
                    f"Failed to emit agent cancellation event: {error}",
                    flush=True,
                )

            raise

        except Exception:
            try:
                if agent_started and not agent_terminated and agent_context is not None:
                    event = create_span_event(
                        context=agent_context,
                        event_type="span_failed",
                        span_type="agent",
                    )

                    if record_event:
                        record_event(deepcopy(event))

                    agent_terminated = True

                    if on_event:
                        await on_event(deepcopy(event))

            except (Exception, asyncio.CancelledError) as error:
                print(
                    f"Failed to emit agent failure event: {error}",
                    flush=True,
                )

            raise
