import type { Ref } from 'react';

/** Draws one picture from the extension. Bytes, not a data URL: a page's policy may block those. */
export async function drawFrame(canvas: HTMLCanvasElement, base64: string): Promise<void> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  if (canvas.width !== image.width) canvas.width = canvas.height = image.width;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  image.close();
}

/** You, in the corner where the recording will draw you. */
export function CameraPreview({
  ref,
  picture,
}: {
  ref: Ref<HTMLCanvasElement>;
  picture: 'starting' | 'live' | 'failed';
}) {
  return (
    <div className="preview" role="img" aria-label="Camera preview" data-picture={picture}>
      <canvas ref={ref} width={320} height={320} />
      {picture !== 'live' && (
        <span>{picture === 'failed' ? 'Camera unavailable' : 'Starting camera…'}</span>
      )}
    </div>
  );
}
