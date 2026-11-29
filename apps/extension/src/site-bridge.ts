/**
 * Runs on the Cuecast website only. Lets that site list and play the recordings stored in this
 * extension: the page asks with window.postMessage, this script asks the extension and answers.
 * It must not import anything: Chrome loads content scripts as classic scripts.
 */
const FROM_PAGE = 'cuecast-page';
const FROM_EXT = 'cuecast-ext';

function reply(data: Record<string, unknown>): void {
  window.postMessage({ source: FROM_EXT, ...data }, location.origin);
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const d = event.data as {
    source?: string;
    type?: string;
    reqId?: number;
    id?: string;
    offset?: number;
    length?: number;
  } | null;
  if (!d || d.source !== FROM_PAGE) return;
  if (d.type === 'ping') {
    reply({ type: 'hello' });
    return;
  }
  const request =
    d.type === 'list'
      ? { target: 'background', type: 'site.list' }
      : d.type === 'chunk'
        ? {
            target: 'background',
            type: 'site.chunk',
            id: String(d.id),
            offset: Number(d.offset),
            length: Number(d.length),
          }
        : null;
  if (!request) return;
  chrome.runtime.sendMessage(request).then(
    (r: { ok?: boolean; result?: unknown; error?: string } | undefined) =>
      reply({ type: 'reply', reqId: d.reqId, ok: !!r?.ok, result: r?.result, error: r?.error }),
    (e: Error) => reply({ type: 'reply', reqId: d.reqId, ok: false, error: e.message }),
  );
});

reply({ type: 'hello' });
