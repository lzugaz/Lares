/** Bump when the wording changes. */
export const MODEL_SELECTION_PROMPT_VERSION = "model-selection-v1";
const NOTE_CHARS = 500;

/**
 * The chat model as its own memory selector (the strong no-Laya baseline): it sees the same
 * candidates Laya weighs and lists the ones the message needs.
 */
export function modelSelectionPrompt(message: string, notes: string[]): string {
  const listed = notes
    .map((note, index) => `${index + 1}. ${note.slice(0, NOTE_CHARS)}`)
    .join("\n");
  return `A bot is about to answer this message:\n${message}\n\nNotes from its memory:\n${listed}\n\nWhich notes does it need to answer well? A note is needed when it is about what the message asks or changes how to answer it. Reply with JSON only: {"needed": [note numbers]}. Use an empty list when none is needed.`;
}

/** Ollama structured-output schema for the reply. */
export const MODEL_SELECTION_FORMAT = {
  type: "object",
  properties: { needed: { type: "array", items: { type: "integer" } } },
  required: ["needed"],
};

/**
 * Instructions some embedding models expect before a query or document. Unknown models get
 * none; the model's own card is the reference.
 */
export function embeddingInstructions(model: string): { query: string; document: string } {
  if (model.startsWith("qwen3-embedding"))
    return {
      query:
        "Instruct: Given a message to a chatbot, retrieve memory notes that help answer it\nQuery: ",
      document: "",
    };
  if (model.startsWith("nomic-embed-text"))
    return { query: "search_query: ", document: "search_document: " };
  if (model.startsWith("embeddinggemma"))
    return { query: "task: search result | query: ", document: "title: none | text: " };
  if (model.startsWith("mxbai-embed"))
    return { query: "Represent this sentence for searching relevant passages: ", document: "" };
  return { query: "", document: "" };
}
