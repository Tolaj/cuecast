import { handleApiRequest } from '@cuecast/api';

// The whole API (auth, links, signaling) as one serverless function. Long-polls wait up to 25 s.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: Ctx): Promise<Response> {
  const { path } = await params;
  try {
    return await handleApiRequest(req, `/${path.map(encodeURIComponent).join('/')}`);
  } catch (err) {
    console.error('[api] failed to start', err);
    return Response.json(
      { error: 'unavailable', message: 'The server is starting or misconfigured. Try again.' },
      { status: 503 },
    );
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE, handle as OPTIONS };
export { handle as HEAD };
