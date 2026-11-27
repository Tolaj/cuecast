import { OAuth2Client } from 'google-auth-library';
import type { GoogleProfile } from '../db/repos';

export interface GoogleVerifier {
  /** Verifies a Google ID token and returns the profile, or throws. */
  verify(idToken: string): Promise<GoogleProfile>;
}

export class GoogleIdTokenVerifier implements GoogleVerifier {
  private readonly client = new OAuth2Client();

  constructor(private readonly audiences: string[]) {}

  async verify(idToken: string): Promise<GoogleProfile> {
    if (!this.audiences.length)
      throw new Error('Google sign-in is not configured (GOOGLE_CLIENT_IDS)');
    // Checks signature, expiry, issuer and that the token was minted for one of our client IDs.
    const ticket = await this.client.verifyIdToken({ idToken, audience: this.audiences });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email) throw new Error('Google token is missing subject or email');
    if (p.email_verified === false) throw new Error('Google email is not verified');
    return { sub: p.sub, email: p.email, name: p.name ?? p.email, picture: p.picture ?? null };
  }
}
