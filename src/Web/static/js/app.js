import { showLogsView, hideLogsView } from "./logs.js";
import {
  initializeTimeline,
  updateTimelineVisibility,
  restoreTraceState,
} from "./timeline.js";
import { readUIState, saveUIState } from "./ui-state.js";
import { showRagView, hideRagView } from "./rag.js";

import {
  initializeConversations,
  loadConversations,
  loadConversation,
  startNewChat,
} from "./conversations.js";

import {
  getResponseState,
  getConversationView,
  showConversationView,
  scrollToBottom,
  isNearBottom,
  sendMessage,
  stopChat,
  initializeChat,
  addUserMessage,
  addStoredAssistantMessage,
  restoreChatScrollPosition,
  enableChatScrollPersistence,
} from "./chat.js";

import { state } from "./state.js";

const messages = document.getElementById("messages");

const input = document.getElementById("message-input");

const inputContainer = document.getElementById("input-container");

const newChatButton = document.getElementById("new-chat-button");

const chatTitle = document.getElementById("chat-title");

const ragSectionButton = document.getElementById("rag-section-button");

const chat = document.getElementById("chat");

initializeConversations({
  chatTitle,
  chat,
  input,
  getConversationView,
  showConversationView,
  showChatSection,
  addUserMessage,
  addStoredAssistantMessage,
  scrollToBottom,
});

function initializeSidebarPersistence() {
  const sidebar = document.getElementById("conversation-list");

  if (!sidebar) return;

  sidebar.addEventListener(
    "scroll",
    () => {
      saveUIState({
        sidebarScrollTop: sidebar.scrollTop,
      });
    },
    { passive: true },
  );
}

async function initializeApp() {
  const savedState = readUIState();

  const conversations = await loadConversations();

  console.log("Loaded conversations:", conversations);

  const savedConversation = conversations.find(
    (conversation) => conversation.id === savedState.conversationId,
  );

  if (savedConversation) {
    await loadConversation(savedConversation.id);
  } else if (savedState.conversationId === null) {
    startNewChat();
  } else if (conversations.length > 0) {
    await loadConversation(conversations[0].id);
  } else {
    startNewChat();
  }

  if (savedState.activeSection === "rag") {
    showRagSection();
  } else if (savedState.activeSection === "logs") {
    showLogsSection();
  }
  const sidebar = document.getElementById("conversation-list");

  if (sidebar && Number.isFinite(savedState.sidebarScrollTop)) {
    sidebar.scrollTop = savedState.sidebarScrollTop;
  }

  initializeSidebarPersistence();
  await restoreTraceState(savedState);

  if (
    savedState.activeSection === "chat" ||
    savedState.activeSection === undefined
  ) {
    await new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(resolve);
      });
    });

    restoreChatScrollPosition(savedState);
  }

  enableChatScrollPersistence();
}

function showRagSection() {
  hideLogsView();
  messages.style.display = "none";
  inputContainer.style.display = "none";

  chatTitle.textContent = "";

  document.querySelectorAll(".conversation-item.active").forEach((item) => {
    item.classList.remove("active");
  });

  showRagView();
  updateTimelineVisibility("rag");
  saveUIState({ activeSection: "rag" });
}

function showChatSection() {
  hideLogsView();
  messages.style.display = "block";

  inputContainer.style.display = "flex";

  console.log(
    "inputContainer:",
    inputContainer,
    "display:",
    inputContainer.style.display,
  );

  hideRagView();

  if (state.currentConversationId !== null) {
    showConversationView(state.currentConversationId);
  }
  updateTimelineVisibility("chat");
  saveUIState({ activeSection: "chat" });
}

function showLogsSection() {
  messages.style.display = "none";
  inputContainer.style.display = "none";
  chatTitle.textContent = "";
  hideRagView();
  document.querySelectorAll(".conversation-item.active").forEach((item) => {
    item.classList.remove("active");
  });
  showLogsView();
  updateTimelineVisibility("logs");
  saveUIState({ activeSection: "logs" });
}

document
  .getElementById("logs-section-button")
  .addEventListener("click", showLogsSection);

newChatButton.addEventListener("click", startNewChat);

ragSectionButton.addEventListener("click", () => {
  console.log("RAG button clicked");
  showRagSection();
});

document.addEventListener("click", () => {
  document.querySelectorAll(".floating-conversation-menu").forEach((menu) => {
    menu.remove();
  });
});

initializeChat();
initializeTimeline();
initializeApp();
