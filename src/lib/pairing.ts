/**
 * Pairing payloads. A Hermes host (or you) can hand the app a connection via a
 * QR code or a `hermes://connect?...` deep link. Both resolve through here.
 *
 * Accepted shapes:
 *   hermes://connect?url=<gateway>&token=<token>&label=<name>
 *   https://…?url=…&token=…            (any URL carrying the params)
 *   {"url":"…","token":"…","label":"…"} (raw JSON in a QR)
 */

// Relative .ts import (not the @/ alias) so this module loads under plain node --test.
import { isPersona, type Persona } from './personas.ts';

export interface PairingPayload {
  url: string;
  token?: string;
  label?: string;
  /** Which world this agent belongs to (family/business/…); invalid values drop. */
  persona?: Persona;
}

export function parsePairing(raw: string): PairingPayload | null {
  const s = raw.trim();
  if (!s) return null;

  // JSON form
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s);
      const url = o.url ?? o.baseUrl ?? o.gateway;
      if (typeof url === 'string' && url) {
        return { url, token: o.token, label: o.label, persona: isPersona(o.persona) ? o.persona : undefined };
      }
    } catch {
      /* fall through */
    }
    return null;
  }

  // URL / deep-link form — pull params out tolerantly.
  const get = (key: string): string | undefined => {
    const m = s.match(new RegExp(`[?&]${key}=([^&\\s]+)`));
    return m ? safeDecode(m[1]) : undefined;
  };

  const url = get('url') ?? get('baseUrl') ?? get('gateway');
  if (url) {
    const persona = get('persona');
    return { url, token: get('token'), label: get('label'), persona: isPersona(persona) ? persona : undefined };
  }

  // Bare URL with no params — treat the whole thing as the gateway URL.
  if (/^https?:\/\//i.test(s)) return { url: s };

  return null;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
