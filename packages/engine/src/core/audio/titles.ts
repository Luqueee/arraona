/** The first title comes within the first interval between two of them, 16 kB in most servers. */
const MOST_BYTES = 80_000;
const TIMEOUT = 8000;

const utf8 = new TextDecoder("utf-8", { fatal: true });
const latin1 = new TextDecoder("latin1");

/**
 * Song playing on an Icecast or Shoutcast stream. The audio element cannot ask for it, so this opens the stream
 * a second time and hangs up at the first title. Null when the server does not send titles, or not to web pages.
 */
export async function readTitle(url: string): Promise<string | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  try {
    const { body, ok } = await fetch(url, { headers: { "Icy-MetaData": "1" }, signal: abort.signal });
    if (!body || !ok) return null;
    const reader = body.getReader();
    // One character per byte, so that text can be searched in the middle of the audio.
    let text = "";
    while (text.length < MOST_BYTES) {
      const { value, done } = await reader.read();
      if (done) return null;
      text += latin1.decode(value);
      const found = /StreamTitle='(.*?)';/s.exec(text);
      if (found) return clean(found[1]!);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

function clean(raw: string): string {
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  let title: string;
  try {
    title = utf8.decode(bytes);
  } catch {
    title = raw;
  }
  title = title.trim();
  // Some servers send only the separator between artist and song, others the name of the file.
  return /^[\s-]*$|^\S*_\S*$/.test(title) ? "" : title;
}
