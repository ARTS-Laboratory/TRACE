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

  messageGap: 48,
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

  const {
    paddingX,
    paddingY,
    participantHeight,
    messageGap,
    bottomPadding,
    minimumHeight,
  } = SEQUENCE_LAYOUT;

  const lastParticipant = layouts[layouts.length - 1];

  const diagramWidth = lastParticipant
    ? lastParticipant.x + lastParticipant.width + paddingX
    : paddingX * 2;

  const diagramHeight = Math.max(
    minimumHeight,

    paddingY +
      participantHeight +
      sequence.messages.length * messageGap +
      bottomPadding,
  );

  const svg = createSVGElement("svg", {
    class: "trace-sequence-svg",

    width: diagramWidth,
    height: diagramHeight,

    viewBox: `0 0 ${diagramWidth} ${diagramHeight}`,

    role: "group",
    "aria-label": "TRACE execution sequence diagram",
  });

  // Lifelines form the background layer.
  for (const layout of layouts) {
    renderParticipantLifeline(svg, layout, diagramHeight);
  }

  // Participant headers form the foreground layer.
  for (const layout of layouts) {
    renderParticipantHeader(svg, layout);
  }

  canvas.appendChild(svg);
}
