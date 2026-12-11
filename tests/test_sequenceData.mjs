import assert from "node:assert/strict";
import { test } from "node:test";

import {
    reconstructSpans,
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