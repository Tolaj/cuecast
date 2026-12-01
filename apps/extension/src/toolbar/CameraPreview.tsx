import { useCircleDrag, type CirclePosition, type CircleTravel } from '@cuecast/ui';
import type { Ref } from 'react';

/** Draws one picture from the extension. Bytes, not a data URL: a page's policy may block those. */
export async function drawFrame(
  canvases: (HTMLCanvasElement | null)[],
  base64: string,
): Promise<void> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  for (const canvas of canvases) {
    if (!canvas) continue;
    if (canvas.width !== image.width || canvas.height !== image.height) {
      canvas.width = image.width;
      canvas.height = image.height;
    }
    canvas.getContext('2d')?.drawImage(image, 0, 0);
  }
  image.close();
}

/** You, on the page, where the recording draws you. Drag it to move it there. */
export function CameraPreview({
  ref,
  picture,
  box,
  position,
  travel,
  onMove,
}: {
  ref: Ref<HTMLCanvasElement>;
  picture: 'starting' | 'live' | 'failed';
  /** The circle's square, in the page's pixels. */
  box: { left: number; top: number; size: number };
  position: CirclePosition;
  travel: () => CircleTravel;
  onMove: (position: CirclePosition) => void;
}) {
  const { handlers, dragging } = useCircleDrag(travel, position, onMove);
  return (
    <button
      type="button"
      className="preview"
      aria-label="Camera preview. Drag it, or use the arrow keys, to move it."
      title="Drag to move your camera"
      data-picture={picture}
      data-dragging={dragging}
      style={{ left: box.left, top: box.top, width: box.size, height: box.size }}
      {...handlers}
    >
      <canvas ref={ref} width={320} height={320} />
      {picture !== 'live' && (
        <span>{picture === 'failed' ? 'Camera unavailable' : 'Starting camera…'}</span>
      )}
    </button>
  );
}
