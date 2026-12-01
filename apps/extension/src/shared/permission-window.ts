/**
 * Chrome asks for the microphone or camera only on a page the person can see. It opens as a small
 * window over what they're doing, so closing it leaves them exactly where they were.
 */
const WIDTH = 940;
const HEIGHT = 720;

export async function openPermissionWindow(device: 'mic' | 'camera'): Promise<void> {
  const url = chrome.runtime.getURL(`permission.html?need=${device}`);
  // Already asking: bring that window forward instead of opening another.
  const open = (await chrome.windows.getAll({ populate: true })).find((w) =>
    w.tabs?.some((t) => t.url === url),
  );
  if (open?.id !== undefined) {
    await chrome.windows.update(open.id, { focused: true });
    return;
  }
  const near = await chrome.windows.getLastFocused().catch(() => null);
  const base: chrome.windows.CreateData = {
    url,
    type: 'popup',
    width: WIDTH,
    height: HEIGHT,
    focused: true,
  };
  const placed =
    near?.left !== undefined && near.top !== undefined && near.width !== undefined
      ? { left: Math.round(near.left + (near.width - WIDTH) / 2), top: near.top + 40 }
      : {};
  // Chrome refuses spots it thinks are off screen: then let it choose.
  await chrome.windows.create({ ...base, ...placed }).catch(() => chrome.windows.create(base));
}
