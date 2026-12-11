const START_EVENTS = new Set([
    "span_started",
    "tool_started"
]);

const TERMINAL_EVENTS = new Map([
    ["span_completed", "completed"],
    ["span_failed", "failed"],
    ["span_cancelled", "cancelled"],
    ["span_interrupted", "interrupted"],
    ["tool_finished", "completed"],
    ["tool_failed", "failed"],
    ["tool_cancelled", "cancelled"],
    ["tool_interrupted", "interrupted"]
]);


function parseTimestampMicroseconds(timestamp) {
    if (typeof timestamp !== "string") {
        return NaN;
    }

    const match = timestamp.match(
        /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/
    );

    if (!match) return NaN;

    const [, base, fraction = "", timezone] = match;

    const milliseconds = Date.parse(`${base}${timezone}`);

    if (!Number.isFinite(milliseconds)) {
        return NaN;
    }

    const microseconds = Number(
        fraction.padEnd(6, "0")
    );

    return milliseconds * 1000 + microseconds;
}


export function formatDuration(seconds) {
    if (
        !Number.isFinite(seconds) ||
        seconds < 0
    ) {
        return "—";
    }

    if (seconds < 0.001) {
        return `${Math.round(seconds * 1e6)} µs`;
    }

    if (seconds < 1) {
        return `${(seconds * 1000).toFixed(2)} ms`;
    }

    return `${seconds.toFixed(2)} s`;
}

export function reconstructSpans(events = []) {
    const spans = new Map();

    const orderedEvents = [...events].sort(
        (a, b) => a.id - b.id
    );

    for (const event of orderedEvents) {
        const type = event.event_type;
        const data = event.data ?? {};
        const spanId = data.span_id;

        // Historical events may not contain span identities.
        if (!spanId) continue;

        if (START_EVENTS.has(type)) {
            if (spans.has(spanId)) continue;

            spans.set(spanId, {
                spanId,
                spanType: data.span_type,
                parentSpanId: data.parent_span_id ?? null,

                jobId: data.job_id,
                agentId: data.agent_id,
                agentInvocationId: data.agent_invocation_id,

                conversationId: event.conversation_id,
                assistantMessageId: event.assistant_message_id,
                toolCallId: event.tool_call_id ?? null,

                name: data.name ?? data.model_name ?? null,
                modelIteration: data.model_iteration ?? null,

                status: "running",

                startedAt: data.timestamp ?? null,
                endedAt: null,
                duration: null,

                startEvent: event,
                terminalEvent: null,
                relatedEvents: []
            });

            continue;
        }

        const span = spans.get(spanId);

        if (!span) continue;

        if (TERMINAL_EVENTS.has(type)) {
            // Preserve the first recorded terminal event.
            if (span.terminalEvent !== null) continue;

            span.status = TERMINAL_EVENTS.get(type);
            span.endedAt = data.timestamp ?? null;
            span.terminalEvent = event;

            const startTime = parseTimestampMicroseconds(
                span.startedAt
            );

            const endTime = parseTimestampMicroseconds(
                span.endedAt
            );

            if (
                Number.isFinite(startTime) &&
                Number.isFinite(endTime) &&
                endTime >= startTime
            ) {
                span.duration = (endTime - startTime) / 1e6;
            }

            continue;
        }

        // Thinking, skill context, and future linked records.
        span.relatedEvents.push(event);
    }

    return Array.from(spans.values());
}

export function reconstructParticipants(spans = []) {
    const participants = [
        {
            id: "user",
            type: "user",
            name: "User"
        }
    ];

    const agents = new Map();
    const agentInvocations = new Map();
    const internalParticipants = new Map();

    const orderedSpans = [...spans].sort(
        (a, b) => a.startEvent.id - b.startEvent.id
    );

    for (const span of orderedSpans) {
        if (span.spanType === "agent") {
            const agentId = span.agentId;

            if (!agentId) continue;

            if (!agents.has(agentId)) {
                const participant = {
                    id: `agent:${agentId}`,
                    type: "agent",
                    name: agentId === "glorp-cat-agent"
                        ? "GlorpCat"
                        : agentId,

                    agentId,
                    spanIds: [],
                    children: []
                };

                agents.set(agentId, participant);
                internalParticipants.set(agentId, new Map());
                participants.push(participant);
            }

            const agent = agents.get(agentId);

            agent.spanIds.push(span.spanId);
            agentInvocations.set(span.spanId, agent);

            continue;
        }

        if (
            span.spanType !== "model_iteration" &&
            span.spanType !== "tool_execution"
        ) {
            continue;
        }

        const agent = agentInvocations.get(
            span.parentSpanId
        );

        if (!agent) continue;

        const children = internalParticipants.get(
            agent.agentId
        );

        const isModel =
            span.spanType === "model_iteration";

        const name = isModel
            ? "LLM"
            : span.name ?? "Unknown tool";

        const participantId = isModel
            ? `${agent.id}:model`
            : `${agent.id}:tool:${name}`;

        if (!children.has(participantId)) {
            const participant = {
                id: participantId,
                type: isModel ? "model" : "tool",
                name,
                agentId: agent.agentId,
                spanIds: []
            };

            children.set(participantId, participant);
            agent.children.push(participant);
        }

        children.get(participantId).spanIds.push(
            span.spanId
        );
    }

    return participants;
}

export function reconstructMessages(
    spans = [],
    participants = reconstructParticipants(spans)
) {
    const messages = [];
    const participantBySpan = new Map();

    // Associate each execution span with its participant.
    for (const participant of participants) {
        for (const spanId of participant.spanIds ?? []) {
            participantBySpan.set(spanId, participant);
        }

        for (const child of participant.children ?? []) {
            for (const spanId of child.spanIds ?? []) {
                participantBySpan.set(spanId, child);
            }
        }
    }

    const terminalLabels = {
        failed: "Failed",
        cancelled: "Cancelled",
        interrupted: "Interrupted"
    };

    for (const span of spans) {
        const participant = participantBySpan.get(
            span.spanId
        );

        if (!participant) continue;

        let source;
        let requestLabel;
        let returnLabel;

        switch (span.spanType) {
            case "agent": {
                // Initial single-agent implementation.
                source = "user";
                requestLabel = "User input";
                returnLabel = "Final response";
                break;
            }

            case "model_iteration": {
                const parent = participantBySpan.get(
                    span.parentSpanId
                );

                if (!parent) continue;

                source = parent.id;

                requestLabel = span.modelIteration !== null
                    && span.modelIteration !== undefined
                    ? `Inference ${span.modelIteration}`
                    : "Inference";

                returnLabel = "Result";
                break;
            }

            case "tool_execution": {
                const parent = participantBySpan.get(
                    span.parentSpanId
                );

                if (!parent) continue;

                source = parent.id;
                requestLabel = "Tool call";
                returnLabel = "Result";
                break;
            }

            default:
                continue;
        }

        // Request arrow.
        messages.push({
            id: `${span.spanId}:start`,
            spanId: span.spanId,

            from: source,
            to: participant.id,

            type: "request",
            label: requestLabel,

            eventId: span.startEvent.id,
            timestamp: span.startedAt
        });

        // Running executions do not have return arrows.
        if (!span.terminalEvent) continue;

        // Return arrow.
        messages.push({
            id: `${span.spanId}:end`,
            spanId: span.spanId,

            from: participant.id,
            to: source,

            type: "return",
            label: terminalLabels[span.status]
                ?? returnLabel,

            eventId: span.terminalEvent.id,
            timestamp: span.endedAt,

            status: span.status,
            duration: span.duration
        });
    }

    return messages.sort(
        (a, b) => a.eventId - b.eventId
    );
}