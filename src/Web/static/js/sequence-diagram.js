import { formatDuration } from "./sequence-data.js";

const workspace = document.getElementById("trace-workspace");

const sequenceSelect = document.getElementById("trace-sequence-select");

const sequenceStatus = document.getElementById("trace-sequence-status");

const canvas = document.getElementById("trace-sequence-canvas");

let currentSequenceData = null;
let selectedJobId = null;
let currentConversationId = null;

let responseNumbers = new Map();

let followLatest = true;

export function initializeSequenceWorkspace() {
  sequenceSelect.addEventListener("change", () => {
    selectedJobId = sequenceSelect.value || null;

    followLatest = false;

    renderSelectedSequence();
  });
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

  canvas.replaceChildren();

  const summary = document.createElement("p");

  summary.id = "trace-sequence-empty";

  if (!sequence) {
    sequenceStatus.textContent = "";

    summary.textContent = "No sequence data available for this conversation.";

    canvas.appendChild(summary);

    return;
  }

  sequenceStatus.textContent = `${sequence.status} · ${formatDuration(sequence.duration)}`;

  // Temporary summary for Phase 5C.5.1.
  // Replaced by SVG rendering in Phase 5C.5.2.

  const modelCount = sequence.spans.filter(
    (span) => span.spanType === "model_iteration",
  ).length;

  const toolCount = sequence.spans.filter(
    (span) => span.spanType === "tool_execution",
  ).length;

  summary.textContent =
    `${modelCount} model iterations · ` +
    `${toolCount} tool executions · ` +
    `${sequence.messages.length} messages`;

  canvas.appendChild(summary);
}
