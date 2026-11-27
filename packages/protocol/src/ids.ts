import { customAlphabet } from 'nanoid';
import { z } from 'zod';

// URL-safe and free of look-alike punctuation, so links survive chat apps and email clients.
const SLUG_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// 16 chars of base62 is ~95 bits of entropy: unguessable, and the spec asks for at least 14.
export const SLUG_LENGTH = 16;

export const slugSchema = z.string().regex(/^[0-9A-Za-z_-]{14,64}$/, 'invalid slug');

export const newSlug: () => string = customAlphabet(SLUG_ALPHABET, SLUG_LENGTH);

export const viewerIdSchema = z.string().min(8).max(64);
