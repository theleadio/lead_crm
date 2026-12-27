// What the chat list shows for a message that holds a file. The CRM saves
// "[image]" or "[image] caption" (lib/wati/media.ts), which reads like a
// glitch in the list; staff should see "Picture" or "Picture: caption".
const WORDS: Record<string, string> = {
  image: "Picture",
  audio: "Voice message",
  voice: "Voice message",
  ptt: "Voice message",
  video: "Video",
  document: "Document",
  sticker: "Sticker",
};

export function previewOf(body: string | null): string | null {
  if (!body) return body;
  const m = body.match(
    /^\[(image|audio|voice|ptt|video|document|sticker)\]\s*/,
  );
  if (!m) return body;
  const caption = body.slice(m[0].length).trim();
  return caption ? `${WORDS[m[1]]}: ${caption}` : WORDS[m[1]];
}
