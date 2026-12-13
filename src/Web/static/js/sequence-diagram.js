import { formatDuration } from "./sequence-data.js";
import { saveUIState } from "./ui-state.js";

const workspace = document.getElementById("trace-workspace");
const sequenceSelect = document.getElementById("trace-sequence-select");
const sequenceStatus = document.getElementById("trace-sequence-status");
const canvas = document.getElementById("trace-sequence-canvas");

let currentSequenceData = null;
let selectedJobId = null;
let currentConversationId = null;

let responseNumbers = new Map();

let followLatest = true;

const SVG_NS = "http://www.w3.org/2000/svg";

const SEQUENCE_LAYOUT = {
  paddingX: 32,
  paddingY: 24,

  participantWidth: 160,
  participantHeight: 36,
  participantGap: 80,

  activationWidth: 12,

  messageGap: 48,
  messageStartGap: 48,
  messageLabelOffset: 9,

  bottomPadding: 40,
  minimumHeight: 500,
};

const PARTICIPANT_COLORS = {
  user: {
    fill: "#77504f",
    stroke: "#a37472",
  },
  agent: {
    fill: "#365e5e",
    stroke: "#689c99",
  },
  model: {
    fill: "#4e617e",
    stroke: "#8399b8",
  },
};

const TOOL_COLORS = [
  { fill: "#746039", stroke: "#a38d59" },
  { fill: "#435e46", stroke: "#789a78" },
  { fill: "#655275", stroke: "#9682ad" },
  { fill: "#655548", stroke: "#a18a75" },
  { fill: "#48666b", stroke: "#7b9da3" },
  { fill: "#694c5c", stroke: "#a17b91" },
];

const expandedAgents = new Set();

function saveSequenceSelection() {
  if (currentConversationId === null) return;

  saveUIState({
    traceSelectionConversationId: currentConversationId,
    traceSelectedJobId: selectedJobId,
    traceFollowLatest: followLatest,
  });
}

export function restoreSequenceSelection(savedState) {
  if (
    currentConversationId === null ||
    savedState.traceSelectionConversationId !== currentConversationId
  ) {
    return;
  }

  const sequences = currentSequenceData?.sequences ?? [];

  const savedSequence = sequences.find(
    (sequence) => sequence.jobId === savedState.traceSelectedJobId,
  );

  followLatest = savedState.traceFollowLatest !== false || !savedSequence;

  selectedJobId = followLatest
    ? (selectLatestSequence(sequences)?.jobId ?? null)
    : savedSequence.jobId;

  if (!workspace.hidden) {
    renderSequenceWorkspace();
  }
}

export function initializeSequenceWorkspace() {
  sequenceSelect.addEventListener("change", () => {
    expandedAgents.clear();

    canvas.scrollTop = 0;
    canvas.scrollLeft = 0;
    selectedJobId = sequenceSelect.value || null;

    followLatest = false;

    saveSequenceSelection();

    renderSelectedSequence();
  });

  window.addEventListener("pagehide", saveSequenceSelection);
}

export function getSelectedSequence() {
  return (
    currentSequenceData?.sequences.find(
      (sequence) => sequence.jobId === selectedJobId,
    ) ?? null
  );
}

function selectLatestSequence(sequences) {
  const running = [...sequences]
    .reverse()
    .find((sequence) => sequence.status === "running");

  return running ?? sequences[sequences.length - 1] ?? null;
}

export function updateSequenceWorkspace(data, conversation) {
  const previousJobId = selectedJobId;
  const conversationId = data?.conversationId ?? null;

  if (currentConversationId !== conversationId) {
    selectedJobId = null;
    followLatest = true;
  }

  currentConversationId = conversationId;
  currentSequenceData = data;

  responseNumbers = new Map();

  let responseNumber = 0;

  for (const message of conversation?.messages ?? []) {
    if (message.role !== "assistant") continue;

    responseNumber++;

    responseNumbers.set(message.id, responseNumber);
  }

  const sequences = data?.sequences ?? [];

  const selectionExists = sequences.some(
    (sequence) => sequence.jobId === selectedJobId,
  );

  if (followLatest || !selectionExists) {
    selectedJobId = selectLatestSequence(sequences)?.jobId ?? null;
  }

  if (previousJobId !== selectedJobId) {
    expandedAgents.clear();

    canvas.scrollTop = 0;
    canvas.scrollLeft = 0;
  }

  if (!workspace.hidden) {
    renderSequenceWorkspace();
  }
}

export function showSequenceWorkspace() {
  workspace.hidden = false;

  renderSequenceWorkspace();
}

export function hideSequenceWorkspace() {
  workspace.hidden = true;
}

export function clearSequenceWorkspace() {
  currentSequenceData = null;
  currentConversationId = null;
  selectedJobId = null;

  followLatest = true;

  responseNumbers.clear();

  expandedAgents.clear();

  canvas.scrollTop = 0;
  canvas.scrollLeft = 0;

  renderSequenceWorkspace();
}

function renderSequenceWorkspace() {
  const sequences = currentSequenceData?.sequences ?? [];

  sequenceSelect.replaceChildren();

  if (sequences.length === 0) {
    const option = document.createElement("option");

    option.value = "";
    option.textContent = "No recorded sequences";

    sequenceSelect.appendChild(option);
    sequenceSelect.disabled = true;
  } else {
    sequenceSelect.disabled = false;

    for (const sequence of sequences) {
      const option = document.createElement("option");

      const number = responseNumbers.get(sequence.assistantMessageId);

      option.value = sequence.jobId;

      option.textContent =
        number !== undefined
          ? `Response ${number} · ${sequence.status}`
          : `Message ${sequence.assistantMessageId} · ${sequence.status}`;

      sequenceSelect.appendChild(option);
    }

    sequenceSelect.value = selectedJobId ?? "";
  }

  renderSelectedSequence();
}

function renderSelectedSequence() {
  const sequence = getSelectedSequence();

  const previousScrollTop = canvas.scrollTop;
  const previousScrollLeft = canvas.scrollLeft;

  canvas.replaceChildren();

  if (!sequence) {
    sequenceStatus.textContent = "";

    const empty = document.createElement("p");

    empty.id = "trace-sequence-empty";

    empty.textContent = "No sequence data available for this conversation.";

    canvas.appendChild(empty);

    return;
  }

  sequenceStatus.textContent =
    `${sequence.status} · ` + `${formatDuration(sequence.duration)}`;

  renderSequenceDiagram(sequence);

  canvas.scrollTop = previousScrollTop;
  canvas.scrollLeft = previousScrollLeft;
}

function createSVGElement(tag, attributes = {}) {
  const element = document.createElementNS(SVG_NS, tag);

  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }

  return element;
}

function getParticipantColor(participant) {
  if (participant.type !== "tool") {
    return PARTICIPANT_COLORS[participant.type] ?? PARTICIPANT_COLORS.agent;
  }

  let hash = 0;

  for (const character of participant.name) {
    hash = (Math.imul(31, hash) + character.charCodeAt(0)) | 0;
  }

  return TOOL_COLORS[(hash >>> 0) % TOOL_COLORS.length];
}

function getVisibleParticipants(sequence) {
  const visible = [];

  for (const participant of sequence.participants) {
    visible.push(participant);

    if (participant.type === "agent" && expandedAgents.has(participant.id)) {
      visible.push(...(participant.children ?? []));
    }
  }

  return visible;
}

function calculateParticipantLayout(participants) {
  const { paddingX, participantWidth, participantGap } = SEQUENCE_LAYOUT;

  return participants.map((participant, index) => {
    const x = paddingX + index * (participantWidth + participantGap);

    return {
      participant,
      x,
      centerX: x + participantWidth / 2,
      width: participantWidth,
    };
  });
}

function calculateMessageLayout(sequence, layouts) {
  const visibleIds = new Set(layouts.map((layout) => layout.participant.id));

  const { paddingY, participantHeight, messageStartGap, messageGap } =
    SEQUENCE_LAYOUT;

  const firstY = paddingY + participantHeight + messageStartGap;

  return sequence.messages
    .filter(
      (message) => visibleIds.has(message.from) && visibleIds.has(message.to),
    )
    .map((message, index) => ({
      message,
      y: firstY + index * messageGap,
    }));
}

function renderParticipantHeader(svg, layout) {
  const { participant, x, centerX, width } = layout;

  const { paddingY, participantHeight } = SEQUENCE_LAYOUT;

  const colors = getParticipantColor(participant);

  const group = createSVGElement("g", {
    class: "trace-sequence-participant",
    "data-participant-id": participant.id,
    "data-participant-type": participant.type,
  });

  const rectangle = createSVGElement("rect", {
    x,
    y: paddingY,
    width,
    height: participantHeight,
    rx: 5,
    fill: colors.fill,
    stroke: colors.stroke,
  });

  const expandable =
    participant.type === "agent" && participant.children?.length > 0;

  const label = createSVGElement("text", {
    x: expandable ? centerX - 9 : centerX,
    y: paddingY + participantHeight / 2,
    class: "trace-sequence-participant-label",
    "text-anchor": "middle",
    "dominant-baseline": "middle",
  });

  const maxCharacters = expandable ? 16 : 19;

  label.textContent =
    participant.name.length > maxCharacters
      ? participant.name.slice(0, maxCharacters - 1) + "…"
      : participant.name;

  const tooltip = createSVGElement("title");

  tooltip.textContent = participant.name;

  group.append(rectangle, label, tooltip);

  if (expandable) {
    const expanded = expandedAgents.has(participant.id);

    const chevron = createSVGElement("path", {
      d: expanded ? "M-4 -2 L0 2 L4 -2" : "M-2 -4 L2 0 L-2 4",

      transform: `translate(
        ${x + width - 16}
        ${paddingY + participantHeight / 2}
      )`,

      class: "trace-sequence-chevron",
    });

    group.appendChild(chevron);

    group.classList.add("trace-sequence-expandable");

    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");

    group.setAttribute("aria-expanded", String(expanded));

    group.setAttribute(
      "aria-label",
      `${expanded ? "Collapse" : "Expand"} ${participant.name}`,
    );

    const toggleAgent = () => {
      if (expandedAgents.has(participant.id)) {
        expandedAgents.delete(participant.id);
      } else {
        expandedAgents.add(participant.id);
      }

      renderSelectedSequence();

      const replacement = Array.from(
        canvas.querySelectorAll(".trace-sequence-expandable"),
      ).find((element) => element.dataset.participantId === participant.id);

      replacement?.focus({ preventScroll: true });
    };

    group.addEventListener("click", toggleAgent);

    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toggleAgent();
      }
    });
  }

  svg.appendChild(group);
}

function renderParticipantLifeline(svg, layout, diagramHeight) {
  const { paddingY, participantHeight, bottomPadding } = SEQUENCE_LAYOUT;

  const line = createSVGElement("line", {
    x1: layout.centerX,
    x2: layout.centerX,

    y1: paddingY + participantHeight,
    y2: diagramHeight - bottomPadding,

    class: "trace-sequence-lifeline",

    "data-participant-id": layout.participant.id,
  });

  svg.appendChild(line);
}

function renderSequenceDiagram(sequence) {
  const participants = getVisibleParticipants(sequence);

  const layouts = calculateParticipantLayout(participants);

  const layoutById = new Map(
    layouts.map((layout) => [layout.participant.id, layout]),
  );

  const messageLayouts = calculateMessageLayout(sequence, layouts);

  const activations = calculateActivationLayout(
    sequence,
    layouts,
    messageLayouts,
  );

  const {
    paddingX,
    paddingY,
    participantHeight,
    bottomPadding,
    minimumHeight,
  } = SEQUENCE_LAYOUT;

  const lastParticipant = layouts[layouts.length - 1];

  const diagramWidth = lastParticipant
    ? lastParticipant.x + lastParticipant.width + paddingX
    : paddingX * 2;

  const lastMessageY =
    messageLayouts[messageLayouts.length - 1]?.y ??
    paddingY + participantHeight;

  const lastActivationY = activations.reduce(
    (maximum, activation) => Math.max(maximum, activation.endY),
    lastMessageY,
  );

  const diagramHeight = Math.max(
    minimumHeight,
    lastActivationY + bottomPadding,
  );

  const svg = createSVGElement("svg", {
    class: "trace-sequence-svg",

    width: diagramWidth,
    height: diagramHeight,

    viewBox: `0 0 ${diagramWidth} ${diagramHeight}`,

    role: "group",

    "aria-label": "TRACE execution sequence diagram",
  });

  createMessageMarkers(svg);

  // Layer 1: Participant lifelines.
  for (const layout of layouts) {
    renderParticipantLifeline(svg, layout, diagramHeight);
  }

  // Layer 2: Execution activations.
  for (const activation of activations) {
    renderActivation(svg, activation);
  }

  // Layer 3: Directional messages.
  for (const messageLayout of messageLayouts) {
    renderMessage(svg, messageLayout, layoutById, activations);
  }

  // Layer 4: Participant headers.
  for (const layout of layouts) {
    renderParticipantHeader(svg, layout);
  }

  canvas.appendChild(svg);
}

function calculateActivationLayout(sequence, layouts, messageLayouts) {
  const participantBySpan = new Map();
  const messageById = new Map();

  for (const layout of layouts) {
    for (const spanId of layout.participant.spanIds ?? []) {
      participantBySpan.set(spanId, layout);
    }
  }

  for (const layout of messageLayouts) {
    messageById.set(layout.message.id, layout);
  }

  const lastMessage = messageLayouts[messageLayouts.length - 1];

  const activations = [];

  for (const span of sequence.spans) {
    const participantLayout = participantBySpan.get(span.spanId);

    if (!participantLayout) continue;

    const start = messageById.get(`${span.spanId}:start`);

    const end = messageById.get(`${span.spanId}:end`);

    if (!start) continue;

    const startY = start.y;

    const endY = end
      ? end.y
      : Math.max(
          startY + SEQUENCE_LAYOUT.messageGap,
          (lastMessage?.y ?? startY) + SEQUENCE_LAYOUT.messageGap,
        );

    activations.push({
      span,
      participantLayout,

      x: participantLayout.centerX - SEQUENCE_LAYOUT.activationWidth / 2,

      y: startY,

      width: SEQUENCE_LAYOUT.activationWidth,

      height: endY - startY,
      endY,
    });
  }

  return activations;
}

function renderActivation(svg, activation) {
  const { span, participantLayout, x, y, width, height } = activation;

  const colors = getParticipantColor(participantLayout.participant);

  const rectangle = createSVGElement("rect", {
    x,
    y,
    width,
    height,

    fill: colors.fill,
    stroke: colors.stroke,

    class: "trace-sequence-activation",

    "data-span-id": span.spanId,
    "data-span-type": span.spanType,
    "data-status": span.status,

    "data-participant-id": participantLayout.participant.id,
  });

  const tooltip = createSVGElement("title");

  tooltip.textContent = [
    span.name ?? participantLayout.participant.name,
    `Status: ${span.status}`,
    `Duration: ${formatDuration(span.duration)}`,
  ].join("\n");

  rectangle.appendChild(tooltip);

  svg.appendChild(rectangle);
}

function createMessageMarkers(svg) {
  const definitions = createSVGElement("defs");

  const markers = [
    ["trace-arrow-default", "#bbb"],
    ["trace-arrow-failed", "#e08080"],
    ["trace-arrow-cancelled", "#e0ae62"],
  ];

  for (const [id, color] of markers) {
    const marker = createSVGElement("marker", {
      id,

      markerWidth: 9,
      markerHeight: 9,

      refX: 8,
      refY: 4,

      orient: "auto",

      markerUnits: "userSpaceOnUse",
      viewBox: "0 0 9 8",
    });

    const arrow = createSVGElement("path", {
      d: "M1 0 L8 4 L1 8",

      fill: "none",
      stroke: color,
      "stroke-width": 1.3,
      "stroke-linejoin": "round",
    });

    marker.appendChild(arrow);
    definitions.appendChild(marker);
  }

  svg.appendChild(definitions);
}

function getMessageEndpoint(participantLayout, otherLayout, y, activations) {
  const active = activations.some(
    (activation) =>
      activation.participantLayout.participant.id ===
        participantLayout.participant.id &&
      y >= activation.y &&
      y <= activation.endY,
  );

  if (!active) {
    return participantLayout.centerX;
  }

  const direction = Math.sign(otherLayout.centerX - participantLayout.centerX);

  return (
    participantLayout.centerX +
    (direction * SEQUENCE_LAYOUT.activationWidth) / 2
  );
}

function renderMessage(svg, messageLayout, layoutById, activations) {
  const { message, y } = messageLayout;

  const source = layoutById.get(message.from);
  const destination = layoutById.get(message.to);

  if (!source || !destination) return;

  const x1 = getMessageEndpoint(source, destination, y, activations);

  const x2 = getMessageEndpoint(destination, source, y, activations);

  const isReturn = message.type === "return";

  let markerId = "trace-arrow-default";

  if (message.status === "failed") {
    markerId = "trace-arrow-failed";
  } else if (
    message.status === "cancelled" ||
    message.status === "interrupted"
  ) {
    markerId = "trace-arrow-cancelled";
  }

  const group = createSVGElement("g", {
    class: "trace-sequence-message",

    "data-message-id": message.id,
    "data-span-id": message.spanId,
    "data-message-type": message.type,
    "data-status": message.status ?? "request",
  });

  const line = createSVGElement("line", {
    x1,
    x2,

    y1: y,
    y2: y,

    class: "trace-sequence-message-line",

    "marker-end": `url(#${markerId})`,
  });

  if (isReturn) {
    line.setAttribute("stroke-dasharray", "5 4");
  }

  const label = createSVGElement("text", {
    x: (x1 + x2) / 2,

    y: y - SEQUENCE_LAYOUT.messageLabelOffset,

    class: "trace-sequence-message-label",

    "text-anchor": "middle",
  });

  label.textContent =
    isReturn && Number.isFinite(message.duration)
      ? `${message.label} · ${formatDuration(message.duration)}`
      : message.label;

  group.append(line, label);

  svg.appendChild(group);
}
