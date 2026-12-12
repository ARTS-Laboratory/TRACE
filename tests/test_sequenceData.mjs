import assert from "node:assert/strict";
import { test } from "node:test";

import {
  reconstructSpans,
  reconstructParticipants,
  reconstructMessages,
  reconstructSequences,
  formatDuration,
} from "../src/Web/static/js/sequence-data.js";

function makeEvent(id, type, spanId, timestamp, extraData = {}) {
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
      ...extraData,
    },
  };
}

test("Reconstruct completed model span", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.000000+00:00"),
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:02.500000+00:00",
    ),
  ];

  const spans = reconstructSpans(events);

  assert.equal(spans.length, 1);
  assert.equal(spans[0].status, "completed");
  assert.equal(spans[0].duration, 2.5);
  assert.equal(spans[0].parentSpanId, "agent-1");
});

test("Preserve sub-millisecond precision", () => {
  const events = [
    makeEvent(1, "tool_started", "tool-1", "2026-12-11T12:00:00.000100+00:00", {
      span_type: "tool_execution",
    }),
    makeEvent(
      2,
      "tool_finished",
      "tool-1",
      "2026-12-11T12:00:00.000142+00:00",
      { span_type: "tool_execution" },
    ),
  ];

  const [span] = reconstructSpans(events);

  assert.equal(span.duration, 0.000042);
  assert.equal(formatDuration(span.duration), "42 µs");
});

test("Preserve precision across second boundary", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.999900+00:00"),
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:01.000100+00:00",
    ),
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
      name: "get_weather",
    };

    events.push(
      makeEvent(
        i * 2 + 1,
        "tool_started",
        `tool-${i}`,
        "2026-12-11T12:00:00.000000+00:00",
        data,
      ),
      makeEvent(
        i * 2 + 2,
        "tool_finished",
        `tool-${i}`,
        "2026-12-11T12:00:00.500000+00:00",
        data,
      ),
    );
  }

  const spans = reconstructSpans(events);

  assert.equal(spans.length, 2);
  assert.equal(spans[0].name, spans[1].name);
  assert.notEqual(spans[0].spanId, spans[1].spanId);
});

test("Running spans remain open", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.000000+00:00"),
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
    ["tool_started", "tool_interrupted", "interrupted"],
  ];

  for (const [start, terminal, expected] of cases) {
    const events = [
      makeEvent(1, start, "span-1", "2026-12-11T12:00:00.000000+00:00"),
      makeEvent(2, terminal, "span-1", "2026-12-11T12:00:01.000000+00:00"),
    ];

    assert.equal(reconstructSpans(events)[0].status, expected);
  }
});

test("Related thinking and skill records are linked", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.000000+00:00"),
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:01.000000+00:00",
    ),
    {
      id: 3,
      event_type: "thinking_block",
      data: {
        span_id: "model-1",
        text: "Test reasoning",
      },
    },
    {
      id: 4,
      event_type: "model_response_context",
      data: {
        span_id: "model-1",
        skill_context: [],
      },
    },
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
      data: { name: "get_time" },
    },
    {
      id: 2,
      event_type: "tool_finished",
      data: { name: "get_time" },
    },
  ];

  assert.deepEqual(reconstructSpans(events), []);
});

test("Reconstruction does not modify original events", () => {
  const events = [
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:01.000000+00:00",
    ),
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.000000+00:00"),
  ];

  const original = structuredClone(events);

  const [span] = reconstructSpans(events);

  assert.deepEqual(events, original);
  assert.equal(span.status, "completed");
});

test("Duplicate terminal events preserve first outcome", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "2026-12-11T12:00:00.000000+00:00"),
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:01.000000+00:00",
    ),
    makeEvent(3, "span_failed", "model-1", "2026-12-11T12:00:02.000000+00:00"),
  ];

  const [span] = reconstructSpans(events);

  assert.equal(span.status, "completed");
  assert.equal(span.duration, 1);
});

test("Invalid timestamps do not produce durations", () => {
  const events = [
    makeEvent(1, "span_started", "model-1", "invalid"),
    makeEvent(
      2,
      "span_completed",
      "model-1",
      "2026-12-11T12:00:01.000000+00:00",
    ),
  ];

  assert.equal(reconstructSpans(events)[0].duration, null);
});

test("Duration formatting uses appropriate units", () => {
  assert.equal(formatDuration(0), "0 µs");
  assert.equal(formatDuration(0.000042), "42 µs");
  assert.equal(formatDuration(0.00085), "850 µs");
  assert.equal(formatDuration(0.001), "1.00 ms");
  assert.equal(formatDuration(0.00125), "1.25 ms");
  assert.equal(formatDuration(0.042), "42.00 ms");
  assert.equal(formatDuration(1.254), "1.25 s");
  assert.equal(formatDuration(null), "—");
  assert.equal(formatDuration(-1), "—");
  assert.equal(formatDuration(NaN), "—");
});

function makeSpan(id, spanType, spanId, extra = {}) {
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
    ...extra,
  };
}

function makeParticipantTestSpans() {
  return [
    makeSpan(1, "job", "job-1", {
      parentSpanId: null,
      agentId: null,
    }),

    makeSpan(2, "agent", "agent-1", {
      parentSpanId: "job-1",
    }),

    makeSpan(3, "model_iteration", "model-1", {
      name: "Nemotron",
    }),

    makeSpan(4, "tool_execution", "tool-1", {
      name: "get_time",
    }),

    makeSpan(5, "model_iteration", "model-2", {
      name: "Nemotron",
    }),

    makeSpan(6, "tool_execution", "tool-2", {
      name: "get_weather",
    }),

    makeSpan(7, "model_iteration", "model-3", {
      name: "Qwen",
    }),

    makeSpan(8, "tool_execution", "tool-3", {
      name: "get_time",
    }),
  ];
}

test("Empty spans produce only the User participant", () => {
  const participants = reconstructParticipants([]);

  assert.deepEqual(participants, [
    {
      id: "user",
      type: "user",
      name: "User",
    },
  ]);
});

test("User is first and job spans create no participants", () => {
  const spans = makeParticipantTestSpans();
  const participants = reconstructParticipants(spans);

  assert.equal(participants.length, 2);
  assert.equal(participants[0].type, "user");
  assert.equal(participants[1].type, "agent");

  assert.equal(participants[1].name, "GlorpCat");

  assert.ok(!participants.some((p) => p.type === "job"));
});

test("Models and tools are internal agent participants", () => {
  const spans = makeParticipantTestSpans();
  const participants = reconstructParticipants(spans);

  const agent = participants[1];

  assert.equal(agent.children.length, 3);

  assert.deepEqual(
    agent.children.map((p) => p.type),
    ["model", "tool", "tool"],
  );

  for (const child of agent.children) {
    assert.equal(child.agentId, agent.agentId);
  }
});

test("Different models share one agent-local LLM column", () => {
  const spans = makeParticipantTestSpans();
  const [, agent] = reconstructParticipants(spans);

  const models = agent.children.filter((p) => p.type === "model");

  assert.equal(models.length, 1);
  assert.equal(models[0].name, "LLM");

  assert.deepEqual(models[0].spanIds, ["model-1", "model-2", "model-3"]);
});

test("Repeated tools reuse their participant column", () => {
  const spans = makeParticipantTestSpans();
  const [, agent] = reconstructParticipants(spans);

  const tools = agent.children.filter((p) => p.type === "tool");

  assert.equal(tools.length, 2);

  const time = tools.find((p) => p.name === "get_time");

  const weather = tools.find((p) => p.name === "get_weather");

  assert.deepEqual(time.spanIds, ["tool-1", "tool-3"]);

  assert.deepEqual(weather.spanIds, ["tool-2"]);
});

test("Participants follow first execution order", () => {
  const spans = makeParticipantTestSpans().reverse();
  const [, agent] = reconstructParticipants(spans);

  assert.deepEqual(
    agent.children.map((p) => p.name),
    ["LLM", "get_time", "get_weather"],
  );
});

test("Every internal execution retains its span ID", () => {
  const spans = makeParticipantTestSpans();
  const [, agent] = reconstructParticipants(spans);

  const spanIds = agent.children.flatMap((p) => p.spanIds);

  assert.equal(spanIds.length, 6);
  assert.equal(new Set(spanIds).size, 6);

  assert.deepEqual([...spanIds].sort(), [
    "model-1",
    "model-2",
    "model-3",
    "tool-1",
    "tool-2",
    "tool-3",
  ]);
});

test("Repeated agent invocations reuse their participant", () => {
  const spans = makeParticipantTestSpans();

  spans.push(
    makeSpan(9, "agent", "agent-2", {
      parentSpanId: "job-1",
      agentInvocationId: "agent-2",
    }),

    makeSpan(10, "model_iteration", "model-4", {
      parentSpanId: "agent-2",
      agentInvocationId: "agent-2",
      name: "Nemotron",
    }),
  );

  const participants = reconstructParticipants(spans);

  assert.equal(participants.length, 2);

  const agent = participants[1];

  assert.deepEqual(agent.spanIds, ["agent-1", "agent-2"]);

  const model = agent.children.find((p) => p.type === "model");

  assert.deepEqual(model.spanIds, ["model-1", "model-2", "model-3", "model-4"]);
});

test("Different agents have independent internal participants", () => {
  const spans = makeParticipantTestSpans();

  spans.push(
    makeSpan(9, "agent", "agent-2", {
      agentId: "diagnostic-agent",
      agentInvocationId: "agent-2",
      parentSpanId: "job-1",
    }),

    makeSpan(10, "model_iteration", "model-4", {
      agentId: "diagnostic-agent",
      agentInvocationId: "agent-2",
      parentSpanId: "agent-2",
      name: "Nemotron",
    }),

    makeSpan(11, "tool_execution", "tool-4", {
      agentId: "diagnostic-agent",
      agentInvocationId: "agent-2",
      parentSpanId: "agent-2",
      name: "get_time",
    }),
  );

  const participants = reconstructParticipants(spans);

  assert.equal(participants.length, 3);

  const [, firstAgent, secondAgent] = participants;

  assert.equal(secondAgent.agentId, "diagnostic-agent");

  const firstTool = firstAgent.children.find((p) => p.name === "get_time");

  const secondTool = secondAgent.children.find((p) => p.name === "get_time");

  assert.notEqual(firstTool.id, secondTool.id);

  assert.deepEqual(firstTool.spanIds, ["tool-1", "tool-3"]);

  assert.deepEqual(secondTool.spanIds, ["tool-4"]);
});

test("Orphaned internal spans are ignored", () => {
  const spans = makeParticipantTestSpans();

  spans.push(
    makeSpan(9, "tool_execution", "orphan-1", {
      parentSpanId: "missing-agent",
      name: "orphan_tool",
    }),
  );

  const [, agent] = reconstructParticipants(spans);

  assert.ok(!agent.children.some((p) => p.name === "orphan_tool"));
});

test("Participant reconstruction preserves original spans", () => {
  const spans = makeParticipantTestSpans();
  const original = structuredClone(spans);

  reconstructParticipants(spans);

  assert.deepEqual(spans, original);
});

function makeMessageTestSpans() {
  const definitions = [
    [
      1,
      8,
      "job",
      "job-1",
      {
        parentSpanId: null,
        agentId: null,
      },
    ],

    [
      2,
      7,
      "agent",
      "agent-1",
      {
        parentSpanId: "job-1",
      },
    ],

    [
      3,
      4,
      "model_iteration",
      "model-1",
      {
        name: "Nemotron",
        modelIteration: 1,
      },
    ],

    [
      5,
      6,
      "tool_execution",
      "tool-1",
      {
        name: "get_time",
      },
    ],
  ];

  return definitions.map(([startId, endId, type, spanId, extra]) =>
    makeSpan(startId, type, spanId, {
      startedAt: "2026-12-11T12:00:00.000000+00:00",

      endedAt: "2026-12-11T12:00:00.000042+00:00",

      duration: 0.000042,

      terminalEvent: {
        id: endId,
      },

      ...extra,
    }),
  );
}

test("Empty spans produce no messages", () => {
  assert.deepEqual(reconstructMessages([]), []);
});

test("Job spans do not produce arrows", () => {
  const spans = makeMessageTestSpans();
  const messages = reconstructMessages(spans);

  assert.equal(messages.length, 6);

  assert.ok(!messages.some((m) => m.spanId === "job-1"));
});

test("Agent request and return arrows are correct", () => {
  const messages = reconstructMessages(makeMessageTestSpans());

  const agentMessages = messages.filter((m) => m.spanId === "agent-1");

  const [request, response] = agentMessages;

  assert.equal(request.from, "user");
  assert.equal(request.to, "agent:glorp-cat-agent");
  assert.equal(request.type, "request");
  assert.equal(request.label, "User input");

  assert.equal(response.from, "agent:glorp-cat-agent");
  assert.equal(response.to, "user");
  assert.equal(response.type, "return");
  assert.equal(response.label, "Final response");
});

test("Model arrows connect the agent and its LLM", () => {
  const messages = reconstructMessages(makeMessageTestSpans());

  const [request, response] = messages.filter((m) => m.spanId === "model-1");

  assert.equal(request.from, "agent:glorp-cat-agent");

  assert.equal(request.to, "agent:glorp-cat-agent:model");

  assert.equal(request.label, "Inference 1");

  assert.equal(response.from, request.to);
  assert.equal(response.to, request.from);
  assert.equal(response.type, "return");
});

test("Tool arrows connect the agent and its tool", () => {
  const messages = reconstructMessages(makeMessageTestSpans());

  const [request, response] = messages.filter((m) => m.spanId === "tool-1");

  assert.equal(request.from, "agent:glorp-cat-agent");

  assert.equal(request.to, "agent:glorp-cat-agent:tool:get_time");

  assert.equal(request.label, "Tool call");
  assert.equal(response.from, request.to);
  assert.equal(response.to, request.from);
  assert.equal(response.label, "Result");
});

test("Messages follow persisted event ordering", () => {
  const spans = makeMessageTestSpans().reverse();

  const messages = reconstructMessages(spans);

  assert.deepEqual(
    messages.map((m) => m.eventId),
    [2, 3, 4, 5, 6, 7],
  );

  assert.deepEqual(
    messages.map((m) => m.type),
    ["request", "request", "return", "request", "return", "return"],
  );
});

test("Running executions have no return arrow", () => {
  const spans = makeMessageTestSpans();

  const tool = spans.find((s) => s.spanId === "tool-1");

  tool.status = "running";
  tool.terminalEvent = null;
  tool.endedAt = null;
  tool.duration = null;

  const messages = reconstructMessages(spans);

  const toolMessages = messages.filter((m) => m.spanId === "tool-1");

  assert.equal(toolMessages.length, 1);
  assert.equal(toolMessages[0].type, "request");
});

test("Unsuccessful executions have correct terminal labels", () => {
  const cases = [
    ["failed", "Failed"],
    ["cancelled", "Cancelled"],
    ["interrupted", "Interrupted"],
  ];

  for (const [status, label] of cases) {
    const spans = makeMessageTestSpans();

    const tool = spans.find((s) => s.spanId === "tool-1");

    tool.status = status;

    const messages = reconstructMessages(spans);

    const terminal = messages.find(
      (m) => m.spanId === "tool-1" && m.type === "return",
    );

    assert.equal(terminal.status, status);
    assert.equal(terminal.label, label);
  }
});

test("Repeated tools have independent message pairs", () => {
  const spans = makeMessageTestSpans();

  spans.push(
    makeSpan(9, "tool_execution", "tool-2", {
      name: "get_time",
      terminalEvent: { id: 10 },
    }),
  );

  const messages = reconstructMessages(spans);

  const first = messages.filter((m) => m.spanId === "tool-1");

  const second = messages.filter((m) => m.spanId === "tool-2");

  assert.equal(first.length, 2);
  assert.equal(second.length, 2);

  assert.equal(first[0].to, second[0].to);
  assert.notEqual(first[0].id, second[0].id);
  assert.notEqual(first[1].id, second[1].id);
});

test("Message durations retain microsecond precision", () => {
  const messages = reconstructMessages(makeMessageTestSpans());

  const terminal = messages.find(
    (m) => m.spanId === "tool-1" && m.type === "return",
  );

  assert.equal(terminal.duration, 0.000042);

  assert.equal(formatDuration(terminal.duration), "42 µs");
});

test("Orphaned spans do not create messages", () => {
  const spans = makeMessageTestSpans();

  spans.push(
    makeSpan(9, "tool_execution", "orphan-1", {
      parentSpanId: "missing-agent",
      name: "orphan_tool",
      terminalEvent: { id: 10 },
    }),
  );

  const messages = reconstructMessages(spans);

  assert.ok(!messages.some((m) => m.spanId === "orphan-1"));
});

test("Message reconstruction preserves original data", () => {
  const spans = makeMessageTestSpans();

  const participants = reconstructParticipants(spans);

  const originalSpans = structuredClone(spans);

  const originalParticipants = structuredClone(participants);

  reconstructMessages(spans, participants);

  assert.deepEqual(spans, originalSpans);

  assert.deepEqual(participants, originalParticipants);
});

function makeSequenceTestEvents() {
  const events = [];
  let id = 1;

  function addJob(jobId, messageId, toolName) {
    const agentId = `${jobId}-agent`;
    const modelId = `${jobId}-model`;
    const toolId = `${jobId}-tool`;

    function add(type, spanId, spanType, parent, extra = {}) {
      const event = makeEvent(
        id++,
        type,
        spanId,
        "2026-12-11T12:00:00.000000+00:00",
        {
          span_type: spanType,
          job_id: jobId,
          parent_span_id: parent,
          agent_id: spanType === "job" ? null : "glorp-cat-agent",
          agent_invocation_id: spanType === "job" ? null : agentId,
          ...extra,
        },
      );

      event.assistant_message_id = messageId;

      events.push(event);
    }

    add("span_started", jobId, "job", null);

    add("span_started", agentId, "agent", jobId);

    add("span_started", modelId, "model_iteration", agentId, {
      model_name: "Nemotron",
      model_iteration: 1,
    });

    add("span_completed", modelId, "model_iteration", agentId);

    add("tool_started", toolId, "tool_execution", agentId, { name: toolName });

    add("tool_finished", toolId, "tool_execution", agentId, { name: toolName });

    add("span_completed", agentId, "agent", jobId);

    add("span_completed", jobId, "job", null);
  }

  addJob("job-1", 101, "get_time");
  addJob("job-2", 103, "get_weather");

  return events;
}

test("Empty events produce no sequences", () => {
  assert.deepEqual(reconstructSequences([]), []);
});

test("Historical events produce no sequences", () => {
  const events = [
    {
      id: 1,
      event_type: "tool_started",
      data: { name: "get_time" },
    },
    {
      id: 2,
      event_type: "tool_finished",
      data: { name: "get_time" },
    },
  ];

  assert.deepEqual(reconstructSequences(events), []);
});

test("Separate jobs produce independent sequences", () => {
  const sequences = reconstructSequences(makeSequenceTestEvents());

  assert.equal(sequences.length, 2);

  assert.equal(sequences[0].jobId, "job-1");
  assert.equal(sequences[1].jobId, "job-2");

  assert.equal(sequences[0].spans.length, 4);
  assert.equal(sequences[1].spans.length, 4);
});

test("Sequences retain assistant message identities", () => {
  const sequences = reconstructSequences(makeSequenceTestEvents());

  assert.equal(sequences[0].assistantMessageId, 101);
  assert.equal(sequences[1].assistantMessageId, 103);

  assert.equal(sequences[0].conversationId, 1);
  assert.equal(sequences[1].conversationId, 1);
});

test("Spans remain isolated within their jobs", () => {
  const sequences = reconstructSequences(makeSequenceTestEvents());

  for (const sequence of sequences) {
    for (const span of sequence.spans) {
      assert.equal(span.jobId, sequence.jobId);
    }
  }
});

test("Participant discovery resets between jobs", () => {
  const [first, second] = reconstructSequences(makeSequenceTestEvents());

  assert.deepEqual(
    first.participants[1].children.map((p) => p.name),
    ["LLM", "get_time"],
  );

  assert.deepEqual(
    second.participants[1].children.map((p) => p.name),
    ["LLM", "get_weather"],
  );
});

test("Messages remain isolated within their jobs", () => {
  const sequences = reconstructSequences(makeSequenceTestEvents());

  for (const sequence of sequences) {
    const spanIds = new Set(sequence.spans.map((span) => span.spanId));

    assert.equal(sequence.messages.length, 6);

    for (const message of sequence.messages) {
      assert.ok(spanIds.has(message.spanId));
    }
  }
});

test("Sequence status follows its root job span", () => {
  const sequences = reconstructSequences(makeSequenceTestEvents());

  for (const sequence of sequences) {
    assert.equal(sequence.status, "completed");
    assert.equal(sequence.duration, 0);
  }
});

test("Running jobs remain available as open sequences", () => {
  const events = makeSequenceTestEvents();

  const runningEvents = events.filter(
    (event) =>
      !(
        event.data.job_id === "job-2" &&
        event.event_type === "span_completed" &&
        event.data.span_type === "job"
      ),
  );

  const sequences = reconstructSequences(runningEvents);

  assert.equal(sequences[0].status, "completed");
  assert.equal(sequences[1].status, "running");
  assert.equal(sequences[1].endedAt, null);
  assert.equal(sequences[1].duration, null);
});

test("Cancelled jobs preserve their terminal status", () => {
  const events = makeSequenceTestEvents();

  const terminal = events.find(
    (event) =>
      event.data.job_id === "job-2" &&
      event.data.span_type === "job" &&
      event.event_type === "span_completed",
  );

  terminal.event_type = "span_cancelled";

  const sequences = reconstructSequences(events);

  assert.equal(sequences[1].status, "cancelled");
});

test("Jobs follow first execution order", () => {
  const events = makeSequenceTestEvents().reverse();

  const sequences = reconstructSequences(events);

  assert.deepEqual(
    sequences.map((sequence) => sequence.jobId),
    ["job-1", "job-2"],
  );
});

test("Sequence reconstruction preserves original events", () => {
  const events = makeSequenceTestEvents();
  const original = structuredClone(events);

  reconstructSequences(events);

  assert.deepEqual(events, original);
});
