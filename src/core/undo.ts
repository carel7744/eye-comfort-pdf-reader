/**
 * The one undo/redo history for annotation edits in the open document.
 * It is emptied whenever another document is opened, so a command can never
 * be applied to the wrong file.
 */
import { History } from "./history";
import { emit, on, state } from "./store";

export const history = new History(200, () => emit("ui"));

let owner: string | null = null;
on("doc", () => {
  const id = state.doc?.record.id ?? null;
  if (id !== owner) {
    owner = id;
    history.clear();
  }
});