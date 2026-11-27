import type { HostRefusal } from '@cuecast/protocol';
import type { TokenService } from '../auth/tokens';
import type { Models } from '../db/mongo';
import { linkStatus, recordView } from '../db/repos';
import type { LinkAccess } from './hub';

/** MongoDB-backed ownership and status checks for the signaling hub. */
export function dbLinkAccess(m: Models, tokens: TokenService): LinkAccess {
  return {
    async authenticate(token) {
      return (await tokens.verifyAccess(token))?.userId ?? null;
    },

    async checkHost(userId, slugs) {
      const links = await m.shareLinks
        .find({ slug: { $in: slugs } }, { slug: 1, ownerId: 1, revokedAt: 1, expiresAt: 1 })
        .lean();
      const bySlug = new Map(links.map((l) => [l.slug, l]));
      return slugs.map((slug) => {
        const l = bySlug.get(slug);
        let reason: HostRefusal | null = null;
        if (!l) reason = 'not-found';
        else if (l.ownerId.toHexString() !== userId) reason = 'not-owner';
        else {
          const status = linkStatus(l);
          if (status !== 'active') reason = status;
        }
        return { slug, reason };
      });
    },

    async checkJoin(slug) {
      const l = await m.shareLinks.findOne({ slug }, { revokedAt: 1, expiresAt: 1 }).lean();
      if (!l) return 'not-found';
      const status = linkStatus(l);
      return status === 'active' ? 'ok' : status;
    },

    async delivered(slug, bytes, countryCode) {
      await recordView(m, slug, { bytes, completed: true, countryCode });
    },
  };
}
