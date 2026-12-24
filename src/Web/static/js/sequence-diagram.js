import { formatDuration } from "./sequence-data.js";
import { saveUIState } from "./ui-state.js";
import {
  initializeSequenceInspector,
  isSequenceInspectorOpen,
  closeSequenceInspector,
  getSelectedSpanId,
  selectInspectorSpan,
  refreshInspectorSpan,
  resetInspectorSectionPreferences,
} from "./sequence-inspector.js";

import {
  initializeSequenceNavigation,
  attachSequenceNavigation,
  detachSequenceNavigation,
  resetSequenceNavigation,
  cancelSequenceNavigationInteraction,
} from "./sequence-navigation.js";

const workspace = document.getElementById("trace-workspace");
const sequenceSelect = document.getElementById("trace-sequence-select");
const sequenceStatus = document.getElementById("trace-sequence-status");
const canvas = document.getElementById("trace-sequence-canvas");
const filterContainer = document.getElementById("trace-filter-container");
const filterToggle = document.getElementById("trace-filter-toggle");
const filterMenu = document.getElementById("trace-filter-menu");
const filterLabel = document.getElementById("trace-filter-label");
const filterReset = document.getElementById("trace-filter-reset");
const filterSelectAll = document.getElementById("trace-filter-select-all");
const filterParticipants = document.getElementById("trace-filter-participants");
const filterStatuses = document.getElementById("trace-filter-statuses");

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

const EXECUTION_STATUSES = [
  {
    id: "running",
    name: "Running",
    color: "#e0ae62",
  },
  {
    id: "completed",
    name: "Completed",
    color: "#57b98a",
  },
  {
    id: "failed",
    name: "Failed",
    color: "#e08080",
  },
  {
    id: "cancelled",
    name: "Cancelled",
    color: "#e0ae62",
  },
  {
    id: "interrupted",
    name: "Interrupted",
    color: "#e0ae62",
  },
];

const expandedAgents = new Set();

const SEQUENCE_ANIMATION = {
  horizontalDuration: 380,
  verticalDuration: 340,
  arrowDuration: 100,
  labelDuration: 100,
  collapseFadeDuration: 90,

  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

let renderedJobId = null;
let renderedConversationId = null;

let sequenceSVG = null;
let sequenceLayers = null;

const sequenceElements = {
  participants: new Map(),
  lifelines: new Map(),
  activations: new Map(),
  messages: new Map(),
};

let sequenceAnimationFrame = null;
let animationSequence = null;

let renderImmediately = true;

const participantMotion = new Map();
const messageMotion = new Map();
const arrowMotion = new Map();
const knownMessageIds = new Set();
let activeHighlight = null;
let filterDropdownOpen = false;

let filterSequenceKey = null;

const filterOptions = new Map();
const excludedParticipants = new Set();

const statusFilterOptions = new Map();
const excludedStatuses = new Set();

let filterPreview = null;

const highlightListeners = new WeakSet();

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
  initializeSequenceFilters();
  initializeSequenceInspector(applyHighlighting);
  initializeSequenceNavigation(canvas);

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
  renderImmediately = true;

  workspace.hidden = false;

  renderSequenceWorkspace();
}

export function hideSequenceWorkspace() {
  cancelSequenceNavigationInteraction();

  workspace.hidden = true;

  setFilterDropdownOpen(false);

  closeSequenceInspector();

  clearSequenceHighlight();

  stopSequenceAnimation();
}

export function clearSequenceWorkspace() {
  currentSequenceData = null;
  currentConversationId = null;
  selectedJobId = null;

  followLatest = true;

  responseNumbers.clear();

  expandedAgents.clear();

  resetSequenceNavigation();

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

function refreshSelectedInspector(sequence) {
  if (!sequence || !isSequenceInspectorOpen()) {
    return;
  }

  const spanId = getSelectedSpanId();

  if (!span) {
    closeSequenceInspector();

    return;
  }

  const span = sequence.spans.find((item) => item.spanId === spanId);

  if (!span) {
    closeSequenceInspector();

    return;
  }

  refreshInspectorSpan(span);
}

function renderSelectedSequence() {
  const sequence = getSelectedSequence();
  reconcileFilterOptions(sequence);

  const previousScrollTop = canvas.scrollTop;
  const previousScrollLeft = canvas.scrollLeft;

  const switchingSequence =
    renderedJobId !== sequence?.jobId ||
    renderedConversationId !== sequence?.conversationId;

  if (switchingSequence) {
    closeSequenceInspector();

    resetInspectorSectionPreferences();

    resetSequenceNavigation();
  }

  if (!sequence) {
    resetSequenceRenderer();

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

  if (!switchingSequence) {
    refreshSelectedInspector(sequence);
  }

  if (switchingSequence) {
    canvas.scrollTop = 0;
    canvas.scrollLeft = 0;
  } else {
    canvas.scrollTop = previousScrollTop;
    canvas.scrollLeft = previousScrollLeft;
  }
}

function createSVGElement(tag, attributes = {}) {
  const element = document.createElementNS(SVG_NS, tag);

  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }

  return element;
}

function resetSequenceRenderer() {
  stopSequenceAnimation();

  participantMotion.clear();
  messageMotion.clear();
  arrowMotion.clear();
  knownMessageIds.clear();

  animationSequence = null;

  renderImmediately = true;

  detachSequenceNavigation();

  canvas.replaceChildren();

  sequenceSVG = null;
  sequenceLayers = null;

  renderedJobId = null;
  renderedConversationId = null;

  activeHighlight = null;

  for (const elements of Object.values(sequenceElements)) {
    elements.clear();
  }
}

function initializeSequenceRenderer(sequence) {
  resetSequenceRenderer();

  sequenceSVG = createSVGElement("svg", {
    class: "trace-sequence-svg",

    role: "group",

    "aria-label": "TRACE execution sequence diagram",
  });

  createMessageMarkers(sequenceSVG);

  sequenceLayers = {
    lifelines: createSVGElement("g", {
      class: "trace-layer-lifelines",
    }),

    activations: createSVGElement("g", {
      class: "trace-layer-activations",
    }),

    messages: createSVGElement("g", {
      class: "trace-layer-messages",
    }),

    participants: createSVGElement("g", {
      class: "trace-layer-participants",
    }),
  };

  sequenceSVG.append(
    sequenceLayers.lifelines,
    sequenceLayers.activations,
    sequenceLayers.messages,
    sequenceLayers.participants,
  );

  canvas.appendChild(sequenceSVG);

  attachSequenceNavigation(sequenceSVG);

  renderedJobId = sequence.jobId;
  renderedConversationId = sequence.conversationId;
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

function isParticipantIncluded(participantId) {
  return (
    !excludedParticipants.has(participantId) ||
    (filterPreview?.type === "participant" &&
      filterPreview.id === participantId)
  );
}

function isStatusIncluded(status) {
  return (
    !excludedStatuses.has(status) ||
    (filterPreview?.type === "status" && filterPreview.id === status)
  );
}

function getIncludedSpanIds(sequence) {
  const includedSpanIds = new Set();

  const spansById = new Map(sequence.spans.map((span) => [span.spanId, span]));

  for (const participant of sequence.participants) {
    // Always preserve top-level execution context.
    for (const spanId of participant.spanIds ?? []) {
      includedSpanIds.add(spanId);
    }

    for (const child of participant.children ?? []) {
      if (!isParticipantIncluded(child.id)) {
        continue;
      }

      for (const spanId of child.spanIds ?? []) {
        const span = spansById.get(spanId);

        if (!span) continue;

        if (isStatusIncluded(span.status)) {
          includedSpanIds.add(spanId);
        }
      }
    }
  }

  return includedSpanIds;
}

function getVisibleParticipants(sequence, includedSpanIds) {
  const visible = [];

  for (const participant of sequence.participants) {
    visible.push(participant);

    if (participant.type === "agent" && expandedAgents.has(participant.id)) {
      const children = (participant.children ?? []).filter((child) =>
        (child.spanIds ?? []).some((spanId) => includedSpanIds.has(spanId)),
      );

      visible.push(...children);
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

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function interpolate(start, end, progress) {
  return start + (end - start) * progress;
}

function easeSequenceMotion(progress) {
  return 1 - Math.pow(1 - progress, 3);
}

function getMotionProgress(motion, now) {
  return Math.max(
    0,
    Math.min(
      1,
      (now - motion.startedAt) / SEQUENCE_ANIMATION.horizontalDuration,
    ),
  );
}

function getMotionX(motion, now) {
  const progress = getMotionProgress(motion, now);

  return interpolate(
    motion.fromX,
    motion.targetX,
    easeSequenceMotion(progress),
  );
}

function getVerticalMotionProgress(motion, now) {
  return Math.max(
    0,
    Math.min(1, (now - motion.startedAt) / SEQUENCE_ANIMATION.verticalDuration),
  );
}

function getMotionY(motion, now) {
  const progress = getVerticalMotionProgress(motion, now);

  return interpolate(
    motion.fromY,
    motion.targetY,
    easeSequenceMotion(progress),
  );
}

function getExitOpacity(motion, now) {
  if (!motion?.exiting) {
    return 1;
  }

  const progress = Math.max(
    0,
    Math.min(
      1,
      (now - motion.startedAt) / SEQUENCE_ANIMATION.collapseFadeDuration,
    ),
  );

  return 1 - easeSequenceMotion(progress);
}

function getMessageOpacity(messageId, now) {
  return getExitOpacity(messageMotion.get(messageId), now);
}

function getParticipantOpacity(participantId, now) {
  return getExitOpacity(participantMotion.get(participantId), now);
}

function calculateMessageLayout(sequence, layouts, includedSpanIds) {
  const visibleIds = new Set(layouts.map((layout) => layout.participant.id));

  const { paddingY, participantHeight, messageStartGap, messageGap } =
    SEQUENCE_LAYOUT;

  const firstY = paddingY + participantHeight + messageStartGap;

  return sequence.messages
    .filter(
      (message) =>
        visibleIds.has(message.from) &&
        visibleIds.has(message.to) &&
        includedSpanIds.has(message.spanId),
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

  return group;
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

  return line;
}

function drawSequenceDiagram(sequence, layouts, messageLayouts, now) {
  const layoutById = new Map(
    layouts.map((layout) => [layout.participant.id, layout]),
  );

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

  const diagramWidth = layouts.reduce(
    (maximum, layout) => Math.max(maximum, layout.x + layout.width + paddingX),
    paddingX * 2,
  );

  const lastMessageY = messageLayouts.reduce(
    (maximum, layout) => Math.max(maximum, layout.y),

    paddingY + participantHeight,
  );

  const lastActivationY = activations.reduce(
    (maximum, activation) => Math.max(maximum, activation.endY),
    lastMessageY,
  );

  const diagramHeight = Math.max(
    minimumHeight,
    lastActivationY + bottomPadding,
  );

  sequenceSVG.setAttribute("width", diagramWidth);

  sequenceSVG.setAttribute("height", diagramHeight);

  sequenceSVG.setAttribute("viewBox", `0 0 ${diagramWidth} ${diagramHeight}`);

  // Layer 1: Lifelines.
  reconcileElements(
    sequenceElements.lifelines,
    layouts,

    (layout) => layout.participant.id,

    (layout) =>
      renderParticipantLifeline(
        sequenceLayers.lifelines,
        layout,
        diagramHeight,
      ),

    (element, layout) =>
      updateParticipantLifeline(element, layout, diagramHeight),
  );

  // Layer 2: Activations.
  reconcileElements(
    sequenceElements.activations,
    activations,

    (activation) => activation.span.spanId,

    (activation) => renderActivation(sequenceLayers.activations, activation),

    updateActivation,
  );

  // Layer 3: Directional messages.
  reconcileElements(
    sequenceElements.messages,
    messageLayouts,

    (layout) => layout.message.id,

    (layout) =>
      renderMessage(sequenceLayers.messages, layout, layoutById, activations),

    (element, layout) =>
      updateMessage(element, layout, layoutById, activations),
  );

  // Layer 4: Participant headers.
  reconcileElements(
    sequenceElements.participants,
    layouts,

    (layout) => layout.participant.id,

    (layout) => renderParticipantHeader(sequenceLayers.participants, layout),

    updateParticipantHeader,
  );

  for (const activation of activations) {
    if (activation.span.spanType !== "agent") continue;

    const element = sequenceElements.activations.get(activation.span.spanId);

    if (element && element !== sequenceLayers.activations.lastElementChild) {
      sequenceLayers.activations.appendChild(element);
    }
  }

  const orderedHeaders = [...layouts].sort(
    (a, b) =>
      Number(b.participant.type !== "agent") -
        Number(a.participant.type !== "agent") || b.x - a.x,
  );

  let previousElement = null;

  for (const layout of orderedHeaders) {
    const element = sequenceElements.participants.get(layout.participant.id);

    if (!element) continue;

    const expectedPosition = previousElement
      ? previousElement.nextElementSibling
      : sequenceLayers.participants.firstElementChild;

    if (element !== expectedPosition) {
      sequenceLayers.participants.insertBefore(element, expectedPosition);
    }

    previousElement = element;
  }

  updateContractionOpacity(layouts, messageLayouts, activations, now);
  updateArrowAnimations(messageLayouts, layoutById, activations, now);
  bindSequenceHighlighting();

  applyHighlighting();
}

function updateContractionOpacity(layouts, messageLayouts, activations, now) {
  // Fade headers removed by filtering.
  for (const layout of layouts) {
    const id = layout.participant.id;

    const element = sequenceElements.participants.get(id);

    if (!element) continue;

    const motion = participantMotion.get(id);

    element.setAttribute(
      "opacity",
      motion?.filteredExit ? getExitOpacity(motion, now) : 1,
    );
  }

  // Internal lifelines.
  for (const layout of layouts) {
    const id = layout.participant.id;

    const element = sequenceElements.lifelines.get(id);

    if (!element) continue;

    element.setAttribute("opacity", getParticipantOpacity(id, now));
  }

  // Internal activation rectangles.
  for (const activation of activations) {
    const participantId = activation.participantLayout.participant.id;

    const spanId = activation.span.spanId;

    const element = sequenceElements.activations.get(spanId);

    if (!element) continue;

    const participantOpacity = getParticipantOpacity(participantId, now);

    const executionOpacity = getMessageOpacity(`${spanId}:start`, now);

    element.setAttribute(
      "opacity",
      Math.min(participantOpacity, executionOpacity),
    );
  }

  // Internal arrows and their labels.
  for (const layout of messageLayouts) {
    const element = sequenceElements.messages.get(layout.message.id);

    if (!element) continue;

    element.setAttribute("opacity", getMessageOpacity(layout.message.id, now));
  }
}

function updateArrowAnimations(messageLayouts, layoutById, activations, now) {
  for (const layout of messageLayouts) {
    const { message, y } = layout;
    const group = sequenceElements.messages.get(message.id);

    if (!group) continue;

    const source = layoutById.get(message.from);
    const destination = layoutById.get(message.to);

    if (!source || !destination) continue;

    const x1 = getMessageEndpoint(source, destination, y, activations);
    const x2 = getMessageEndpoint(destination, source, y, activations);
    const progress = getArrowProgress(message.id, now);
    const labelProgress = getLabelProgress(message.id, now);
    const line = group.querySelector(".trace-sequence-message-line");
    const label = group.querySelector(".trace-sequence-message-label");
    const animatedX2 = interpolate(x1, x2, progress);
    const hitArea = group.querySelector(".trace-sequence-message-hit-area");

    hitArea.setAttribute("x1", x1);
    hitArea.setAttribute("x2", animatedX2);

    line.setAttribute("x1", x1);
    line.setAttribute("x2", animatedX2);

    const direction = Math.sign(destination.centerX - source.centerX);
    const availableDistance = (x2 - x1) * direction;
    const separationOpacity = Math.max(
      0,
      Math.min(1, (availableDistance - 8) / 24),
    );

    hitArea.setAttribute(
      "pointer-events",
      progress > 0 &&
        separationOpacity > 0 &&
        !messageMotion.get(message.id)?.exiting
        ? "stroke"
        : "none",
    );

    line.setAttribute("opacity", progress > 0 ? separationOpacity : 0);

    label.setAttribute("opacity", labelProgress * separationOpacity);
  }
}

function getEffectiveHighlight() {
  if (activeHighlight) {
    return activeHighlight;
  }

  const selectedSpanId = getSelectedSpanId();

  if (
    selectedSpanId &&
    sequenceElements.activations.has(selectedSpanId) &&
    !messageMotion.get(`${selectedSpanId}:start`)?.exiting
  ) {
    return {
      type: "span",
      id: selectedSpanId,
    };
  }

  return null;
}

function getHighlightMatches(sequence) {
  const participantIds = new Set();
  const spanIds = new Set();

  const highlight = getEffectiveHighlight();

  if (!highlight || !sequence) {
    return null;
  }

  if (highlight.type === "participant") {
    const id = highlight.id;

    participantIds.add(id);

    for (const message of sequence.messages) {
      if (message.from === id || message.to === id) {
        spanIds.add(message.spanId);
      }
    }
  }

  if (highlight.type === "span") {
    spanIds.add(highlight.id);
  }

  if (highlight.type === "status") {
    const includedSpanIds = getIncludedSpanIds(sequence);
    const spansById = new Map(
      sequence.spans.map((span) => [span.spanId, span]),
    );

    for (const participant of sequence.participants) {
      if (participant.type !== "agent" || !expandedAgents.has(participant.id)) {
        continue;
      }

      for (const child of participant.children ?? []) {
        for (const spanId of child.spanIds ?? []) {
          if (!includedSpanIds.has(spanId)) {
            continue;
          }

          const span = spansById.get(spanId);

          if (span?.status === highlight.id) {
            spanIds.add(spanId);
            participantIds.add(child.id);
          }
        }
      }
    }

    // Do not dim the diagram if nothing matches.
    if (spanIds.size === 0) {
      return null;
    }

    // Preserve the User participant.
    for (const participant of sequence.participants) {
      if (participant.type === "user") {
        participantIds.add(participant.id);
      }
    }
  }

  for (const message of sequence.messages) {
    if (!spanIds.has(message.spanId)) continue;

    participantIds.add(message.from);
    participantIds.add(message.to);
  }

  // Preserve the parent agent as execution context.
  for (const participant of sequence.participants) {
    if (participant.type !== "agent") continue;

    const containsMatch =
      participantIds.has(participant.id) ||
      participant.children?.some((child) => participantIds.has(child.id));

    if (containsMatch) {
      participantIds.add(participant.id);

      for (const spanId of participant.spanIds ?? []) {
        spanIds.add(spanId);
      }
    }
  }

  return {
    participantIds,
    spanIds,
  };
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

  const lastMessageY = messageLayouts.reduce(
    (maximum, layout) => Math.max(maximum, layout.y),
    0,
  );

  const activations = [];

  for (const span of sequence.spans) {
    const participantLayout = participantBySpan.get(span.spanId);

    if (!participantLayout) continue;

    const start = messageById.get(`${span.spanId}:start`);

    const end = messageById.get(`${span.spanId}:end`);

    if (!start) continue;

    const startY = start.y;

    const endY = end
      ? Math.max(startY, end.y)
      : Math.max(
          startY + SEQUENCE_LAYOUT.messageGap,
          lastMessageY + SEQUENCE_LAYOUT.messageGap,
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

  bindExecutionSelection(rectangle, span.spanId);

  svg.appendChild(rectangle);

  return rectangle;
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

  return definitions;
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

  const hitArea = createSVGElement("line", {
    x1,
    x2,

    y1: y,
    y2: y,

    class: "trace-sequence-message-hit-area",

    "aria-hidden": "true",
  });

  group.append(line, hitArea, label);

  bindExecutionSelection(group, message.spanId);

  svg.appendChild(group);

  return group;
}

function reconcileElements(
  elements,
  layouts,
  getId,
  createElement,
  updateElement,
) {
  const activeIds = new Set();

  for (const layout of layouts) {
    const id = getId(layout);

    activeIds.add(id);

    const existing = elements.get(id);

    if (existing) {
      updateElement(existing, layout);
    } else {
      const element = createElement(layout);

      if (element) {
        elements.set(id, element);
      }
    }
  }

  for (const [id, element] of elements) {
    if (!activeIds.has(id)) {
      element.remove();

      elements.delete(id);
    }
  }
}

function updateParticipantHeader(group, layout) {
  const { participant, x, centerX, width } = layout;

  const { paddingY, participantHeight } = SEQUENCE_LAYOUT;

  const rectangle = group.querySelector("rect");

  const label = group.querySelector(".trace-sequence-participant-label");

  const expandable =
    participant.type === "agent" && participant.children?.length > 0;

  const wasExpandable = group.classList.contains("trace-sequence-expandable");

  // An agent may discover its first internal
  // participant after its header was created.
  if (expandable !== wasExpandable) {
    const hadFocus = document.activeElement === group;

    const replacement = renderParticipantHeader(
      sequenceLayers.participants,
      layout,
    );

    group.replaceWith(replacement);

    sequenceElements.participants.set(participant.id, replacement);

    if (hadFocus) {
      replacement.focus({ preventScroll: true });
    }

    return;
  }

  rectangle.setAttribute("x", x);

  label.setAttribute("x", expandable ? centerX - 9 : centerX);

  const maxCharacters = expandable ? 16 : 19;

  label.textContent =
    participant.name.length > maxCharacters
      ? participant.name.slice(0, maxCharacters - 1) + "…"
      : participant.name;

  group.querySelector("title").textContent = participant.name;

  if (expandable) {
    const expanded = expandedAgents.has(participant.id);

    const chevron = group.querySelector(".trace-sequence-chevron");

    chevron.setAttribute(
      "d",
      expanded ? "M-4 -2 L0 2 L4 -2" : "M-2 -4 L2 0 L-2 4",
    );

    chevron.setAttribute(
      "transform",
      `translate(
        ${x + width - 16}
        ${paddingY + participantHeight / 2}
      )`,
    );

    group.setAttribute("aria-expanded", String(expanded));

    group.setAttribute(
      "aria-label",
      `${expanded ? "Collapse" : "Expand"} ${participant.name}`,
    );
  }
}

function updateParticipantLifeline(line, layout, diagramHeight) {
  line.setAttribute("x1", layout.centerX);
  line.setAttribute("x2", layout.centerX);

  line.setAttribute("y2", diagramHeight - SEQUENCE_LAYOUT.bottomPadding);
}

function updateActivation(rectangle, activation) {
  const { span, participantLayout, x, y, width, height } = activation;

  rectangle.setAttribute("x", x);
  rectangle.setAttribute("y", y);

  rectangle.setAttribute("width", width);
  rectangle.setAttribute("height", height);

  rectangle.setAttribute("data-status", span.status);

  const tooltip = rectangle.querySelector("title");

  tooltip.textContent = [
    span.name ?? participantLayout.participant.name,
    `Status: ${span.status}`,
    `Duration: ${formatDuration(span.duration)}`,
  ].join("\n");
}

function updateMessage(group, messageLayout, layoutById, activations) {
  const { message, y } = messageLayout;
  const source = layoutById.get(message.from);
  const destination = layoutById.get(message.to);

  if (!source || !destination) return;

  const x1 = getMessageEndpoint(source, destination, y, activations);
  const x2 = getMessageEndpoint(destination, source, y, activations);
  const line = group.querySelector(".trace-sequence-message-line");
  const label = group.querySelector(".trace-sequence-message-label");
  const hitArea = group.querySelector(".trace-sequence-message-hit-area");

  line.setAttribute("x1", x1);
  line.setAttribute("x2", x2);

  line.setAttribute("y1", y);
  line.setAttribute("y2", y);

  label.setAttribute("x", (x1 + x2) / 2);
  label.setAttribute("y", y - SEQUENCE_LAYOUT.messageLabelOffset);

  hitArea.setAttribute("x1", x1);
  hitArea.setAttribute("x2", x2);

  hitArea.setAttribute("y1", y);
  hitArea.setAttribute("y2", y);

  label.textContent =
    message.type === "return" && Number.isFinite(message.duration)
      ? `${message.label} · ${formatDuration(message.duration)}`
      : message.label;
}

function getParentAgentId(sequence, participantId) {
  for (const participant of sequence.participants) {
    if (participant.children?.some((child) => child.id === participantId)) {
      return participant.id;
    }
  }

  return null;
}

function getParticipantOrigin(sequence, layout, targetLayouts, now) {
  const parentId = getParentAgentId(sequence, layout.participant.id);

  if (!parentId) {
    return layout.x;
  }

  const parentMotion = participantMotion.get(parentId);

  const parentLayout = targetLayouts.find(
    (item) => item.participant.id === parentId,
  );

  const parentX = parentMotion
    ? getMotionX(parentMotion, now)
    : (parentLayout?.x ?? layout.x);

  const index = targetLayouts.findIndex(
    (item) => item.participant.id === layout.participant.id,
  );

  const previous = targetLayouts[index - 1];

  if (!previous) {
    return parentX;
  }

  const previousMotion = participantMotion.get(previous.participant.id);

  if (previousMotion && !previousMotion.exiting) {
    return getMotionX(previousMotion, now);
  }

  return parentX;
}

function reconcileParticipantMotion(
  sequence,
  targetLayouts,
  now,
  immediate = false,
) {
  const targetById = new Map(
    targetLayouts.map((layout) => [layout.participant.id, layout]),
  );

  if (immediate || prefersReducedMotion()) {
    participantMotion.clear();

    for (const layout of targetLayouts) {
      participantMotion.set(layout.participant.id, {
        layout,
        fromX: layout.x,
        targetX: layout.x,
        startedAt: now - SEQUENCE_ANIMATION.horizontalDuration,
        exiting: false,
      });
    }

    return;
  }

  // Create or update visible participants.
  for (const layout of targetLayouts) {
    const id = layout.participant.id;

    const existing = participantMotion.get(id);

    if (!existing) {
      const origin = getParticipantOrigin(sequence, layout, targetLayouts, now);

      participantMotion.set(id, {
        layout,
        fromX: origin,
        targetX: layout.x,
        startedAt: now,
        exiting: false,
      });

      continue;
    }

    // Always retain the latest participant metadata.
    existing.layout = layout;

    // Do not restart an unchanged animation.
    if (existing.targetX === layout.x && !existing.exiting) {
      continue;
    }

    existing.fromX = getMotionX(existing, now);

    existing.targetX = layout.x;
    existing.startedAt = now;
    existing.exiting = false;
    existing.filteredExit = false;
  }

  // Animate participants that are being collapsed.
  for (const [id, motion] of participantMotion) {
    if (targetById.has(id)) continue;

    const parentAgentId = getParentAgentId(sequence, id);

    const removedByFilter =
      parentAgentId !== null && expandedAgents.has(parentAgentId);

    if (removedByFilter) {
      if (motion.exiting && motion.filteredExit) {
        continue;
      }

      const currentX = getMotionX(motion, now);

      motion.fromX = currentX;
      motion.targetX = currentX;
      motion.startedAt = now;
      motion.exiting = true;
      motion.filteredExit = true;

      continue;
    }

    const parentId = getParentAgentId(sequence, id);

    const parentLayout = targetById.get(parentId);

    if (!parentLayout) {
      participantMotion.delete(id);
      continue;
    }

    if (
      motion.exiting &&
      !motion.filteredExit &&
      motion.targetX === parentLayout.x
    ) {
      continue;
    }

    motion.fromX = getMotionX(motion, now);

    motion.targetX = parentLayout.x;
    motion.startedAt = now;
    motion.exiting = true;
    motion.filteredExit = false;
  }
}

function getAnimatedParticipantLayouts(now) {
  const layouts = [];

  for (const [id, motion] of participantMotion) {
    const progress = getMotionProgress(motion, now);

    const exitFinished = motion.filteredExit
      ? now - motion.startedAt >= SEQUENCE_ANIMATION.collapseFadeDuration
      : progress >= 1;

    if (motion.exiting && exitFinished) {
      participantMotion.delete(id);
      continue;
    }

    const x = getMotionX(motion, now);

    layouts.push({
      ...motion.layout,

      x,

      centerX: x + motion.layout.width / 2,
    });
  }

  return layouts;
}

function hasActiveParticipantMotion(now) {
  for (const motion of participantMotion.values()) {
    if (getMotionProgress(motion, now) < 1) {
      return true;
    }
  }

  return false;
}
function stopSequenceAnimation() {
  if (sequenceAnimationFrame !== null) {
    cancelAnimationFrame(sequenceAnimationFrame);

    sequenceAnimationFrame = null;
  }
}

function animateSequenceFrame(now) {
  sequenceAnimationFrame = null;

  if (!animationSequence || !sequenceSVG || workspace.hidden) {
    return;
  }

  const layouts = getAnimatedParticipantLayouts(now);

  const messageLayouts = getAnimatedMessageLayouts(
    animationSequence,
    layouts,
    now,
  );

  drawSequenceDiagram(animationSequence, layouts, messageLayouts, now);

  const horizontalActive = hasActiveParticipantMotion(now);

  const verticalActive = hasActiveMessageMotion(now);

  const arrowActive = hasActiveArrowMotion(now);

  if (horizontalActive || verticalActive || arrowActive) {
    sequenceAnimationFrame = requestAnimationFrame(animateSequenceFrame);
  }
}

function renderSequenceDiagram(sequence) {
  const switchingSequence =
    !sequenceSVG ||
    renderedJobId !== sequence.jobId ||
    renderedConversationId !== sequence.conversationId;

  if (switchingSequence) {
    initializeSequenceRenderer(sequence);
  }

  animationSequence = sequence;

  const includedSpanIds = getIncludedSpanIds(sequence);

  const targetLayouts = calculateParticipantLayout(
    getVisibleParticipants(sequence, includedSpanIds),
  );

  const targetMessageLayouts = calculateMessageLayout(
    sequence,
    targetLayouts,
    includedSpanIds,
  );

  const now = performance.now();

  const immediate = switchingSequence || renderImmediately;

  reconcileParticipantMotion(sequence, targetLayouts, now, immediate);
  reconcileMessageMotion(targetMessageLayouts, now, immediate);
  reconcileArrowMotion(sequence, targetMessageLayouts, now, immediate);

  renderImmediately = false;

  stopSequenceAnimation();

  animateSequenceFrame(now);
}

function getMessageOrigin(targetLayouts, index, now) {
  const message = targetLayouts[index].message;

  if (message.type === "return") {
    const activation = sequenceElements.activations.get(message.spanId);

    if (activation) {
      const y = Number(activation.getAttribute("y"));

      const height = Number(activation.getAttribute("height"));

      if (Number.isFinite(y) && Number.isFinite(height)) {
        return y + height;
      }
    }
  }

  if (index === 0) {
    return targetLayouts[index].y;
  }

  const previous = targetLayouts[index - 1];

  const previousMotion = messageMotion.get(previous.message.id);

  if (previousMotion && !previousMotion.exiting) {
    return getMotionY(previousMotion, now);
  }

  return previous.y;
}
function reconcileMessageMotion(targetLayouts, now, immediate = false) {
  const targetById = new Map(
    targetLayouts.map((layout) => [layout.message.id, layout]),
  );

  if (immediate || prefersReducedMotion()) {
    messageMotion.clear();

    for (const layout of targetLayouts) {
      messageMotion.set(layout.message.id, {
        layout,

        fromY: layout.y,
        targetY: layout.y,

        startedAt: now - SEQUENCE_ANIMATION.verticalDuration,

        exiting: false,
      });
    }

    return;
  }

  // Create or update visible messages.
  for (const [index, layout] of targetLayouts.entries()) {
    const id = layout.message.id;

    const existing = messageMotion.get(id);

    if (!existing) {
      const origin = getMessageOrigin(targetLayouts, index, now);

      messageMotion.set(id, {
        layout,

        fromY: origin,
        targetY: layout.y,

        startedAt: now,

        exiting: false,
      });

      continue;
    }

    existing.layout = layout;

    // Preserve animations with unchanged targets.
    if (existing.targetY === layout.y && !existing.exiting) {
      continue;
    }

    existing.fromY = getMotionY(existing, now);

    existing.targetY = layout.y;
    existing.startedAt = now;
    existing.exiting = false;
  }

  // Retract messages hidden by agent contraction.
  for (const [id, motion] of messageMotion) {
    if (targetById.has(id)) continue;

    if (motion.exiting) continue;

    const currentY = getMotionY(motion, now);

    const previous = targetLayouts
      .filter((layout) => layout.y <= currentY)
      .at(-1);

    const targetY = previous?.y ?? targetLayouts[0]?.y ?? currentY;

    motion.fromY = currentY;
    motion.targetY = targetY;

    motion.startedAt = now;
    motion.exiting = true;
  }
}

function reconcileArrowMotion(
  sequence,
  targetMessageLayouts,
  now,
  immediate = false,
) {
  const visibleIds = new Set(
    targetMessageLayouts.map((layout) => layout.message.id),
  );

  if (immediate || prefersReducedMotion()) {
    arrowMotion.clear();
    knownMessageIds.clear();

    for (const message of sequence.messages) {
      knownMessageIds.add(message.id);
    }

    return;
  }

  for (const message of sequence.messages) {
    const id = message.id;

    if (knownMessageIds.has(id)) continue;

    knownMessageIds.add(id);

    if (!visibleIds.has(id)) continue;

    arrowMotion.set(id, {
      startedAt: now,
    });
  }

  // Stop entrance animations for messages
  // that are being hidden.
  for (const id of arrowMotion.keys()) {
    if (!visibleIds.has(id)) {
      arrowMotion.delete(id);
    }
  }
}

function getArrowProgress(messageId, now) {
  const motion = arrowMotion.get(messageId);

  if (!motion) return 1;

  return Math.max(
    0,
    Math.min(1, (now - motion.startedAt) / SEQUENCE_ANIMATION.arrowDuration),
  );
}

function getLabelProgress(messageId, now) {
  const motion = arrowMotion.get(messageId);

  if (!motion) return 1;

  return Math.max(
    0,
    Math.min(1, (now - motion.startedAt) / SEQUENCE_ANIMATION.labelDuration),
  );
}

function hasActiveArrowMotion(now) {
  const duration = Math.max(
    SEQUENCE_ANIMATION.arrowDuration,
    SEQUENCE_ANIMATION.labelDuration,
  );

  for (const [id, motion] of arrowMotion) {
    if (now - motion.startedAt >= duration) {
      arrowMotion.delete(id);
    }
  }

  return arrowMotion.size > 0;
}

function getAnimatedMessageLayouts(sequence, participantLayouts, now) {
  const visibleIds = new Set(
    participantLayouts.map((layout) => layout.participant.id),
  );

  const layouts = [];

  for (const message of sequence.messages) {
    const motion = messageMotion.get(message.id);

    if (!motion) continue;

    const progress = getVerticalMotionProgress(motion, now);

    if (motion.exiting && progress >= 1) {
      messageMotion.delete(message.id);
      continue;
    }

    if (!visibleIds.has(message.from) || !visibleIds.has(message.to)) {
      continue;
    }

    layouts.push({
      message,
      y: getMotionY(motion, now),
    });
  }

  return layouts;
}

function hasActiveMessageMotion(now) {
  for (const motion of messageMotion.values()) {
    if (getVerticalMotionProgress(motion, now) < 1) {
      return true;
    }
  }

  return false;
}

function applyHighlighting() {
  const sequence = animationSequence;

  const matches = getHighlightMatches(sequence);
  const selectedSpanId = getSelectedSpanId();

  function apply(element, highlighted) {
    element.setAttribute(
      "data-highlight",
      !matches ? "normal" : highlighted ? "active" : "dimmed",
    );
  }

  // Participant headers.
  for (const [id, element] of sequenceElements.participants) {
    apply(element, matches?.participantIds.has(id));
  }

  // Participant lifelines.
  for (const [id, element] of sequenceElements.lifelines) {
    apply(element, matches?.participantIds.has(id));
  }

  // Activation rectangles.
  for (const [id, element] of sequenceElements.activations) {
    apply(element, matches?.spanIds.has(id));

    const selected = id === selectedSpanId;

    element.setAttribute("data-selected", String(selected));

    element.setAttribute("aria-pressed", String(selected));
  }

  // Request and return arrows.
  for (const element of sequenceElements.messages.values()) {
    const spanId = element.getAttribute("data-span-id");

    apply(element, matches?.spanIds.has(spanId));

    const selected = spanId === selectedSpanId;

    element.setAttribute("data-selected", String(selected));

    element.setAttribute("aria-pressed", String(selected));
  }
}

function setSequenceHighlight(type, id) {
  if (!id) return;

  if (activeHighlight?.type === type && activeHighlight?.id === id) {
    return;
  }

  activeHighlight = {
    type,
    id,
  };

  applyHighlighting();
}

function clearSequenceHighlight() {
  if (!activeHighlight) return;

  activeHighlight = null;

  applyHighlighting();
}

function selectSequenceExecution(spanId) {
  const sequence = getSelectedSequence();

  if (!sequence || workspace.hidden) {
    return;
  }

  const span = sequence.spans.find((item) => item.spanId === spanId);

  if (!span) return;

  if (messageMotion.get(`${spanId}:start`)?.exiting) {
    return;
  }

  selectInspectorSpan(span);
}

function bindExecutionSelection(element, spanId) {
  element.setAttribute("role", "button");

  element.setAttribute("tabindex", "0");

  element.setAttribute("aria-pressed", "false");

  element.setAttribute("aria-label", "Inspect execution");

  element.addEventListener("click", () => {
    selectSequenceExecution(spanId);
  });

  element.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    selectSequenceExecution(spanId);
  });
}

function bindHighlightEvents(element, type, id) {
  if (highlightListeners.has(element)) return;

  highlightListeners.add(element);

  element.addEventListener("pointerenter", () => {
    if (filterPreview) return;

    setSequenceHighlight(type, id);
  });

  element.addEventListener("pointerleave", () => {
    if (filterPreview) return;

    if (activeHighlight?.type === type && activeHighlight?.id === id) {
      clearSequenceHighlight();
    }
  });
}

function bindSequenceHighlighting() {
  if (activeHighlight?.type === "participant") {
    const visible = sequenceElements.participants.has(activeHighlight.id);

    const previewed =
      filterPreview?.type === "participant" &&
      filterPreview.id === activeHighlight.id &&
      filterOptions.has(activeHighlight.id);

    if (!visible && !previewed) {
      activeHighlight = null;
    }
  }

  if (activeHighlight?.type === "span") {
    if (!sequenceElements.activations.has(activeHighlight.id)) {
      activeHighlight = null;
    }
  }

  if (activeHighlight?.type === "status") {
    const previewed =
      filterPreview?.type === "status" &&
      filterPreview.id === activeHighlight.id &&
      statusFilterOptions.has(activeHighlight.id);

    if (!previewed) {
      activeHighlight = null;
    }
  }

  for (const [id, element] of sequenceElements.participants) {
    bindHighlightEvents(element, "participant", id);
  }

  for (const [id, element] of sequenceElements.lifelines) {
    bindHighlightEvents(element, "participant", id);
  }

  for (const [id, element] of sequenceElements.activations) {
    bindHighlightEvents(element, "span", id);
  }

  for (const element of sequenceElements.messages.values()) {
    const spanId = element.getAttribute("data-span-id");

    bindHighlightEvents(element, "span", spanId);
  }
}

function setFilterDropdownOpen(open, refresh = true) {
  if (!filterContainer || !filterMenu || !filterToggle) {
    return;
  }

  if (open && filterToggle.disabled) {
    return;
  }

  filterDropdownOpen = open;

  if (!open && filterMenu.contains(document.activeElement)) {
    filterToggle.focus({ preventScroll: true });
  }

  filterContainer.classList.toggle("is-open", open);

  filterToggle.setAttribute("aria-expanded", String(open));

  filterMenu.inert = !open;

  if (!open) {
    clearFilterPreview(null, null, refresh);
  }
}

function toggleFilterDropdown() {
  setFilterDropdownOpen(!filterDropdownOpen);
}

function getFilterCheckboxes() {
  return Array.from(
    filterMenu.querySelectorAll('input[type="checkbox"]:not(:disabled)'),
  );
}

function handleFilterKeyboard(event) {
  if (!filterDropdownOpen) return;

  const checkboxes = getFilterCheckboxes();

  if (checkboxes.length === 0) return;

  const currentIndex = checkboxes.indexOf(document.activeElement);

  let nextIndex;

  switch (event.key) {
    case "ArrowDown":
      nextIndex = Math.min(currentIndex + 1, checkboxes.length - 1);
      break;

    case "ArrowUp":
      nextIndex =
        currentIndex === -1
          ? checkboxes.length - 1
          : Math.max(currentIndex - 1, 0);
      break;

    case "Home":
      nextIndex = 0;
      break;

    case "End":
      nextIndex = checkboxes.length - 1;
      break;

    case "Enter":
      if (currentIndex !== -1) {
        event.preventDefault();
        event.stopPropagation();

        checkboxes[currentIndex].click();
      }
      return;

    default:
      return;
  }

  event.preventDefault();
  event.stopPropagation();

  checkboxes[nextIndex].focus({
    preventScroll: true,
  });

  checkboxes[nextIndex].scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}

function isPreviewExcluded(preview) {
  if (!preview) return false;

  if (preview.type === "participant") {
    return excludedParticipants.has(preview.id);
  }

  if (preview.type === "status") {
    return excludedStatuses.has(preview.id);
  }

  return false;
}

function previewFilter(type, id) {
  if (!filterDropdownOpen) return;

  if (filterPreview?.type === type && filterPreview?.id === id) {
    return;
  }

  const previous = filterPreview;

  const next = {
    type,
    id,
  };

  const layoutChanged = isPreviewExcluded(previous) || isPreviewExcluded(next);

  filterPreview = next;

  setSequenceHighlight(type, id);

  if (layoutChanged) {
    refreshFilteredSequence();
  }
}

function previewFilterParticipant(participantId) {
  previewFilter("participant", participantId);
}

function previewFilterStatus(status) {
  previewFilter("status", status);
}

function clearFilterPreview(type = null, id = null, refresh = true) {
  if (!filterPreview) return;

  if (type !== null && filterPreview.type !== type) {
    return;
  }

  if (id !== null && filterPreview.id !== id) {
    return;
  }

  const previous = filterPreview;

  const layoutChanged = isPreviewExcluded(previous);

  filterPreview = null;

  if (
    activeHighlight?.type === previous.type &&
    activeHighlight?.id === previous.id
  ) {
    clearSequenceHighlight();
  }

  if (layoutChanged && refresh) {
    refreshFilteredSequence();
  }
}

function getFilterableParticipants(sequence) {
  if (!sequence) return [];

  const participants = [];

  for (const agent of sequence.participants) {
    if (agent.type !== "agent") continue;

    for (const child of agent.children ?? []) {
      if (child.type === "model" || child.type === "tool") {
        participants.push(child);
      }
    }
  }

  return participants;
}

function createFilterOption(participant) {
  const row = document.createElement("label");

  row.className = "trace-filter-option";

  row.dataset.participantId = participant.id;

  const checkbox = document.createElement("input");

  checkbox.type = "checkbox";

  checkbox.checked = !excludedParticipants.has(participant.id);

  const name = document.createElement("span");

  name.className = "trace-filter-option-name";
  name.textContent = participant.name;

  const color = document.createElement("span");

  color.className = "trace-filter-color";

  color.style.background = getParticipantColor(participant).stroke;

  color.setAttribute("aria-hidden", "true");

  row.append(checkbox, name, color);

  checkbox.addEventListener("change", () => {
    if (checkbox.checked) {
      excludedParticipants.delete(participant.id);
    } else {
      excludedParticipants.add(participant.id);
    }

    updateFilterControls();
    refreshFilteredSequence();
  });

  row.addEventListener("pointerenter", () => {
    previewFilterParticipant(participant.id);
  });

  row.addEventListener("pointerleave", () => {
    clearFilterPreview("participant", participant.id);
  });

  checkbox.addEventListener("focus", () => {
    if (checkbox.matches(":focus-visible")) {
      previewFilterParticipant(participant.id);
    }
  });

  checkbox.addEventListener("blur", () => {
    if (!row.matches(":hover")) {
      clearFilterPreview("participant", participant.id);
    }
  });

  return {
    row,
    checkbox,
    name,
    color,
  };
}

function createStatusFilterOption(status) {
  const row = document.createElement("label");

  row.className = "trace-filter-option";

  row.dataset.executionStatus = status.id;

  const checkbox = document.createElement("input");

  checkbox.type = "checkbox";

  checkbox.checked = !excludedStatuses.has(status.id);

  const name = document.createElement("span");

  name.className = "trace-filter-option-name";
  name.textContent = status.name;

  const color = document.createElement("span");

  color.className = "trace-filter-color trace-filter-status-color";

  color.style.background = status.color;

  color.setAttribute("aria-hidden", "true");

  row.append(checkbox, name, color);

  checkbox.addEventListener("change", () => {
    if (checkbox.checked) {
      excludedStatuses.delete(status.id);
    } else {
      excludedStatuses.add(status.id);
    }

    updateFilterControls();
    refreshFilteredSequence();
  });

  row.addEventListener("pointerenter", () => {
    previewFilterStatus(status.id);
  });

  row.addEventListener("pointerleave", () => {
    clearFilterPreview("status", status.id);
  });

  checkbox.addEventListener("focus", () => {
    if (checkbox.matches(":focus-visible")) {
      previewFilterStatus(status.id);
    }
  });

  checkbox.addEventListener("blur", () => {
    if (!row.matches(":hover")) {
      clearFilterPreview("status", status.id);
    }
  });

  return {
    row,
    checkbox,
    name,
    color,
  };
}

function initializeStatusFilters() {
  if (!filterStatuses) return;

  if (statusFilterOptions.size > 0) return;

  const heading = document.createElement("div");

  heading.className = "trace-filter-heading";

  heading.textContent = "Execution Status";

  filterStatuses.appendChild(heading);

  for (const status of EXECUTION_STATUSES) {
    const option = createStatusFilterOption(status);

    statusFilterOptions.set(status.id, option);

    filterStatuses.appendChild(option.row);
  }
}

function reconcileFilterOptions(sequence) {
  if (!filterParticipants) return;

  const sequenceKey = sequence
    ? `${sequence.conversationId}:${sequence.jobId}`
    : null;

  if (sequenceKey !== filterSequenceKey) {
    setFilterDropdownOpen(false, false);

    filterSequenceKey = sequenceKey;

    excludedParticipants.clear();
    excludedStatuses.clear();

    filterOptions.clear();

    filterParticipants.replaceChildren();
  }

  const participants = getFilterableParticipants(sequence);

  const activeIds = new Set(participants.map((participant) => participant.id));

  // Remove options that no longer exist.
  for (const [id, option] of filterOptions) {
    if (activeIds.has(id)) continue;

    clearFilterPreview("participant", id, false);

    option.row.remove();

    filterOptions.delete(id);
    excludedParticipants.delete(id);
  }

  // Add newly discovered participants.
  for (const participant of participants) {
    if (filterOptions.has(participant.id)) {
      const option = filterOptions.get(participant.id);

      option.name.textContent = participant.name;

      continue;
    }

    filterOptions.set(participant.id, createFilterOption(participant));
  }

  // Keep the options grouped by participant type.
  const groups = [
    {
      name: "Model",
      type: "model",
    },
    {
      name: "Tools",
      type: "tool",
    },
  ];

  let previousElement = null;

  for (const group of groups) {
    const members = participants.filter(
      (participant) => participant.type === group.type,
    );

    let heading = filterParticipants.querySelector(
      `[data-filter-group="${group.type}"]`,
    );

    if (members.length === 0) {
      heading?.remove();
      continue;
    }

    if (!heading) {
      heading = document.createElement("div");

      heading.className = "trace-filter-heading";

      heading.dataset.filterGroup = group.type;

      heading.textContent = group.name;
    }

    const elements = [
      heading,
      ...members.map((participant) => filterOptions.get(participant.id).row),
    ];

    for (const element of elements) {
      const expectedPosition = previousElement
        ? previousElement.nextElementSibling
        : filterParticipants.firstElementChild;

      if (element !== expectedPosition) {
        filterParticipants.insertBefore(element, expectedPosition);
      }

      previousElement = element;
    }
  }

  updateFilterControls();
}

function updateFilterControls() {
  if (!filterToggle || !filterReset || !filterSelectAll || !filterLabel) {
    return;
  }

  const hasParticipants = filterOptions.size > 0;

  const total = filterOptions.size + statusFilterOptions.size;

  let selected = 0;

  // Participant checkboxes.
  for (const [id, option] of filterOptions) {
    const checked = !excludedParticipants.has(id);

    option.checkbox.checked = checked;

    if (checked) {
      selected++;
    }
  }

  // Execution status checkboxes.
  for (const [id, option] of statusFilterOptions) {
    const checked = !excludedStatuses.has(id);

    option.checkbox.checked = checked;
    option.checkbox.disabled = !hasParticipants;

    if (checked) {
      selected++;
    }
  }

  filterSelectAll.checked = total > 0 && selected === total;

  filterSelectAll.indeterminate = selected > 0 && selected < total;

  filterSelectAll.disabled = !hasParticipants;

  filterToggle.disabled = !hasParticipants;
  filterReset.disabled = !hasParticipants;

  filterLabel.textContent =
    selected === total ? "All executions" : `${selected} selected`;

  if (!hasParticipants) {
    setFilterDropdownOpen(false);
  }
}

function refreshFilteredSequence() {
  const sequence = getSelectedSequence();

  if (!sequence || workspace.hidden) {
    return;
  }

  renderSequenceDiagram(sequence);
}

function selectAllFilterParticipants(checked) {
  excludedParticipants.clear();
  excludedStatuses.clear();

  if (!checked) {
    for (const id of filterOptions.keys()) {
      excludedParticipants.add(id);
    }

    for (const id of statusFilterOptions.keys()) {
      excludedStatuses.add(id);
    }
  }

  updateFilterControls();
  refreshFilteredSequence();
}

function initializeSequenceFilters() {
  if (
    !filterContainer ||
    !filterToggle ||
    !filterMenu ||
    !filterSelectAll ||
    !filterReset
  ) {
    return;
  }

  filterToggle.addEventListener("click", toggleFilterDropdown);

  filterMenu.addEventListener("keydown", handleFilterKeyboard);

  filterToggle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    setFilterDropdownOpen(true);

    const checkboxes = getFilterCheckboxes();

    const target =
      event.key === "ArrowDown" ? checkboxes[0] : checkboxes.at(-1);

    target?.focus();
  });

  filterReset.addEventListener("click", resetSequenceFilters);

  filterSelectAll.addEventListener("change", () => {
    selectAllFilterParticipants(filterSelectAll.checked);
  });

  document.addEventListener("pointerdown", (event) => {
    if (!filterDropdownOpen) return;

    if (!filterContainer.contains(event.target)) {
      setFilterDropdownOpen(false);
    }
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") {
        return;
      }

      // First priority: filter dropdown.
      if (filterDropdownOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();

        setFilterDropdownOpen(false);

        filterToggle.focus({
          preventScroll: true,
        });

        return;
      }

      // Second priority: metadata inspector.
      if (isSequenceInspectorOpen()) {
        event.preventDefault();
        event.stopImmediatePropagation();

        closeSequenceInspector();

        return;
      }

      // Otherwise allow the existing TRACE
      // workspace Escape handler to execute.
    },
    { capture: true },
  );

  initializeStatusFilters();

  updateFilterControls();
}

function resetSequenceFilters() {
  excludedParticipants.clear();
  excludedStatuses.clear();

  clearFilterPreview();
  clearSequenceHighlight();

  updateFilterControls();
  refreshFilteredSequence();
}
