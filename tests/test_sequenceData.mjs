import assert from "node:assert/strict";
import { test } from "node:test";

import {
    reconstructSpans,
    reconstructParticipants,
    formatDuration
} from "../src/Web/static/js/sequence-data.js";

function makeEvent(
    id,
    type,
    spanId,
    timestamp,
    extraData = {}
) {
    return {
        id,
        event_type: type,
        conversation_id: 1,
        assistant_message_id: 1,
        tool_call_id: null,
        data: {
            span_id: spanId,
            span_type: "model_iteration",
            parent_span_id: "agent-1",
            job_id: "job-1",
            agent_id: "glorp-cat-agent",
            agent_invocation_id: "agent-1",
            timestamp,
            ...extraData
        }
    };
}


test("Reconstruct completed model span", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.000000+00:00"
        ),
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:02.500000+00:00"
        )
    ];

    const spans = reconstructSpans(events);

    assert.equal(spans.length, 1);
    assert.equal(spans[0].status, "completed");
    assert.equal(spans[0].duration, 2.5);
    assert.equal(spans[0].parentSpanId, "agent-1");
});


test("Preserve sub-millisecond precision", () => {
    const events = [
        makeEvent(
            1, "tool_started", "tool-1",
            "2026-12-11T12:00:00.000100+00:00",
            { span_type: "tool_execution" }
        ),
        makeEvent(
            2, "tool_finished", "tool-1",
            "2026-12-11T12:00:00.000142+00:00",
            { span_type: "tool_execution" }
        )
    ];

    const [span] = reconstructSpans(events);

    assert.equal(span.duration, 0.000042);
    assert.equal(formatDuration(span.duration), "42 µs");
});


test("Preserve precision across second boundary", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.999900+00:00"
        ),
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:01.000100+00:00"
        )
    ];

    const [span] = reconstructSpans(events);

    assert.equal(span.duration, 0.0002);
    assert.equal(formatDuration(span.duration), "200 µs");
});


test("Repeated tools have independent spans", () => {
    const events = [];

    for (let i = 0; i < 2; i++) {
        const data = {
            span_type: "tool_execution",
            name: "get_weather"
        };

        events.push(
            makeEvent(
                i * 2 + 1, "tool_started", `tool-${i}`,
                "2026-12-11T12:00:00.000000+00:00",
                data
            ),
            makeEvent(
                i * 2 + 2, "tool_finished", `tool-${i}`,
                "2026-12-11T12:00:00.500000+00:00",
                data
            )
        );
    }

    const spans = reconstructSpans(events);

    assert.equal(spans.length, 2);
    assert.equal(spans[0].name, spans[1].name);
    assert.notEqual(spans[0].spanId, spans[1].spanId);
});


test("Running spans remain open", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.000000+00:00"
        )
    ];

    const [span] = reconstructSpans(events);

    assert.equal(span.status, "running");
    assert.equal(span.endedAt, null);
    assert.equal(span.duration, null);
    assert.equal(span.terminalEvent, null);
});


test("Terminal statuses are normalized", () => {
    const cases = [
        ["span_started", "span_failed", "failed"],
        ["span_started", "span_cancelled", "cancelled"],
        ["span_started", "span_interrupted", "interrupted"],
        ["tool_started", "tool_failed", "failed"],
        ["tool_started", "tool_cancelled", "cancelled"],
        ["tool_started", "tool_interrupted", "interrupted"]
    ];

    for (const [start, terminal, expected] of cases) {
        const events = [
            makeEvent(
                1, start, "span-1",
                "2026-12-11T12:00:00.000000+00:00"
            ),
            makeEvent(
                2, terminal, "span-1",
                "2026-12-11T12:00:01.000000+00:00"
            )
        ];

        assert.equal(
            reconstructSpans(events)[0].status,
            expected
        );
    }
});


test("Related thinking and skill records are linked", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.000000+00:00"
        ),
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:01.000000+00:00"
        ),
        {
            id: 3,
            event_type: "thinking_block",
            data: {
                span_id: "model-1",
                text: "Test reasoning"
            }
        },
        {
            id: 4,
            event_type: "model_response_context",
            data: {
                span_id: "model-1",
                skill_context: []
            }
        }
    ];

    const [span] = reconstructSpans(events);

    assert.equal(span.relatedEvents.length, 2);
    assert.equal(span.relatedEvents[0], events[2]);
    assert.equal(span.relatedEvents[1], events[3]);
});


test("Historical events without span IDs are ignored", () => {
    const events = [
        {
            id: 1,
            event_type: "tool_started",
            data: { name: "get_time" }
        },
        {
            id: 2,
            event_type: "tool_finished",
            data: { name: "get_time" }
        }
    ];

    assert.deepEqual(reconstructSpans(events), []);
});


test("Reconstruction does not modify original events", () => {
    const events = [
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:01.000000+00:00"
        ),
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.000000+00:00"
        )
    ];

    const original = structuredClone(events);

    const [span] = reconstructSpans(events);

    assert.deepEqual(events, original);
    assert.equal(span.status, "completed");
});


test("Duplicate terminal events preserve first outcome", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1",
            "2026-12-11T12:00:00.000000+00:00"
        ),
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:01.000000+00:00"
        ),
        makeEvent(
            3, "span_failed", "model-1",
            "2026-12-11T12:00:02.000000+00:00"
        )
    ];

    const [span] = reconstructSpans(events);

    assert.equal(span.status, "completed");
    assert.equal(span.duration, 1);
});


test("Invalid timestamps do not produce durations", () => {
    const events = [
        makeEvent(
            1, "span_started", "model-1", "invalid"
        ),
        makeEvent(
            2, "span_completed", "model-1",
            "2026-12-11T12:00:01.000000+00:00"
        )
    ];

    assert.equal(
        reconstructSpans(events)[0].duration,
        null
    );
});


test("Duration formatting uses appropriate units", () => {
    assert.equal(formatDuration(0), "0 µs");
    assert.equal(formatDuration(0.000042), "42 µs");
    assert.equal(formatDuration(0.000850), "850 µs");
    assert.equal(formatDuration(0.001), "1.00 ms");
    assert.equal(formatDuration(0.00125), "1.25 ms");
    assert.equal(formatDuration(0.042), "42.00 ms");
    assert.equal(formatDuration(1.254), "1.25 s");
    assert.equal(formatDuration(null), "—");
    assert.equal(formatDuration(-1), "—");
    assert.equal(formatDuration(NaN), "—");
});

function makeSpan(
    id,
    spanType,
    spanId,
    extra = {}
) {
    return {
        spanId,
        spanType,
        parentSpanId: "agent-1",
        jobId: "job-1",
        agentId: "glorp-cat-agent",
        agentInvocationId: "agent-1",
        name: null,
        status: "completed",
        startEvent: { id },
        ...extra
    };
}


function makeParticipantTestSpans() {
    return [
        makeSpan(1, "job", "job-1", {
            parentSpanId: null,
            agentId: null
        }),

        makeSpan(2, "agent", "agent-1", {
            parentSpanId: "job-1"
        }),

        makeSpan(3, "model_iteration", "model-1", {
            name: "Nemotron"
        }),

        makeSpan(4, "tool_execution", "tool-1", {
            name: "get_time"
        }),

        makeSpan(5, "model_iteration", "model-2", {
            name: "Nemotron"
        }),

        makeSpan(6, "tool_execution", "tool-2", {
            name: "get_weather"
        }),

        makeSpan(7, "model_iteration", "model-3", {
            name: "Qwen"
        }),

        makeSpan(8, "tool_execution", "tool-3", {
            name: "get_time"
        })
    ];
}


test("Empty spans produce only the User participant", () => {
    const participants = reconstructParticipants([]);

    assert.deepEqual(participants, [
        {
            id: "user",
            type: "user",
            name: "User"
        }
    ]);
});


test("User is first and job spans create no participants", () => {
    const spans = makeParticipantTestSpans();
    const participants = reconstructParticipants(spans);

    assert.equal(participants.length, 2);
    assert.equal(participants[0].type, "user");
    assert.equal(participants[1].type, "agent");

    assert.equal(participants[1].name, "GlorpCat");

    assert.ok(
        !participants.some(p => p.type === "job")
    );
});


test("Models and tools are internal agent participants", () => {
    const spans = makeParticipantTestSpans();
    const participants = reconstructParticipants(spans);

    const agent = participants[1];

    assert.equal(agent.children.length, 3);

    assert.deepEqual(
        agent.children.map(p => p.type),
        ["model", "tool", "tool"]
    );

    for (const child of agent.children) {
        assert.equal(child.agentId, agent.agentId);
    }
});


test("Different models share one agent-local LLM column", () => {
    const spans = makeParticipantTestSpans();
    const [, agent] = reconstructParticipants(spans);

    const models = agent.children.filter(
        p => p.type === "model"
    );

    assert.equal(models.length, 1);
    assert.equal(models[0].name, "LLM");

    assert.deepEqual(models[0].spanIds, [
        "model-1",
        "model-2",
        "model-3"
    ]);
});


test("Repeated tools reuse their participant column", () => {
    const spans = makeParticipantTestSpans();
    const [, agent] = reconstructParticipants(spans);

    const tools = agent.children.filter(
        p => p.type === "tool"
    );

    assert.equal(tools.length, 2);

    const time = tools.find(
        p => p.name === "get_time"
    );

    const weather = tools.find(
        p => p.name === "get_weather"
    );

    assert.deepEqual(time.spanIds, [
        "tool-1",
        "tool-3"
    ]);

    assert.deepEqual(weather.spanIds, [
        "tool-2"
    ]);
});


test("Participants follow first execution order", () => {
    const spans = makeParticipantTestSpans().reverse();
    const [, agent] = reconstructParticipants(spans);

    assert.deepEqual(
        agent.children.map(p => p.name),
        ["LLM", "get_time", "get_weather"]
    );
});


test("Every internal execution retains its span ID", () => {
    const spans = makeParticipantTestSpans();
    const [, agent] = reconstructParticipants(spans);

    const spanIds = agent.children.flatMap(
        p => p.spanIds
    );

    assert.equal(spanIds.length, 6);
    assert.equal(new Set(spanIds).size, 6);

    assert.deepEqual(
        [...spanIds].sort(),
        [
            "model-1",
            "model-2",
            "model-3",
            "tool-1",
            "tool-2",
            "tool-3"
        ]
    );
});


test("Repeated agent invocations reuse their participant", () => {
    const spans = makeParticipantTestSpans();

    spans.push(
        makeSpan(9, "agent", "agent-2", {
            parentSpanId: "job-1",
            agentInvocationId: "agent-2"
        }),

        makeSpan(10, "model_iteration", "model-4", {
            parentSpanId: "agent-2",
            agentInvocationId: "agent-2",
            name: "Nemotron"
        })
    );

    const participants = reconstructParticipants(spans);

    assert.equal(participants.length, 2);

    const agent = participants[1];

    assert.deepEqual(agent.spanIds, [
        "agent-1",
        "agent-2"
    ]);

    const model = agent.children.find(
        p => p.type === "model"
    );

    assert.deepEqual(model.spanIds, [
        "model-1",
        "model-2",
        "model-3",
        "model-4"
    ]);
});


test("Different agents have independent internal participants", () => {
    const spans = makeParticipantTestSpans();

    spans.push(
        makeSpan(9, "agent", "agent-2", {
            agentId: "diagnostic-agent",
            agentInvocationId: "agent-2",
            parentSpanId: "job-1"
        }),

        makeSpan(10, "model_iteration", "model-4", {
            agentId: "diagnostic-agent",
            agentInvocationId: "agent-2",
            parentSpanId: "agent-2",
            name: "Nemotron"
        }),

        makeSpan(11, "tool_execution", "tool-4", {
            agentId: "diagnostic-agent",
            agentInvocationId: "agent-2",
            parentSpanId: "agent-2",
            name: "get_time"
        })
    );

    const participants = reconstructParticipants(spans);

    assert.equal(participants.length, 3);

    const [, firstAgent, secondAgent] = participants;

    assert.equal(secondAgent.agentId, "diagnostic-agent");

    const firstTool = firstAgent.children.find(
        p => p.name === "get_time"
    );

    const secondTool = secondAgent.children.find(
        p => p.name === "get_time"
    );

    assert.notEqual(firstTool.id, secondTool.id);

    assert.deepEqual(firstTool.spanIds, [
        "tool-1",
        "tool-3"
    ]);

    assert.deepEqual(secondTool.spanIds, [
        "tool-4"
    ]);
});


test("Orphaned internal spans are ignored", () => {
    const spans = makeParticipantTestSpans();

    spans.push(
        makeSpan(9, "tool_execution", "orphan-1", {
            parentSpanId: "missing-agent",
            name: "orphan_tool"
        })
    );

    const [, agent] = reconstructParticipants(spans);

    assert.ok(
        !agent.children.some(
            p => p.name === "orphan_tool"
        )
    );
});


test("Participant reconstruction preserves original spans", () => {
    const spans = makeParticipantTestSpans();
    const original = structuredClone(spans);

    reconstructParticipants(spans);

    assert.deepEqual(spans, original);
});