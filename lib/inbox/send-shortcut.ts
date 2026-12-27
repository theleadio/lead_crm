// Cmd+Enter (Mac) or Ctrl+Enter (Windows) sends the WhatsApp reply from the
// inbox text box. Plain Enter keeps adding a new line. It never sends an empty
// reply, never sends while a send is running, never sends while Chinese (or
// other) text is still being composed, and ignores a held-down key.
export type ShortcutEvent = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  // Some browsers report 229 for a key pressed during composition.
  keyCode?: number;
};

export function shouldSendOnKey(
  event: ShortcutEvent,
  state: { text: string; busy: boolean },
): boolean {
  if (event.key !== "Enter") return false;
  if (!event.metaKey && !event.ctrlKey) return false;
  if (event.repeat) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  if (state.busy) return false;
  return state.text.trim().length > 0;
}
