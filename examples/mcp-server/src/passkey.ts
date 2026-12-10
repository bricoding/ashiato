/**
 * The passkey gate on the server ledger (D36). Written fresh for a server-owned ledger; grocery's
 * `server/webauthn.ts` does the same job for a page-owned one. Duplicated in spirit, not code: the
 * enrolment code, user verification, origin and RP ID checks, and "place exactly the frozen
 * `after`, once per record". What differs here:
 *
 * - There is no verify endpoint. The ledger's own `verify` runs in-process and checks the assertion.
 * - The WebAuthn challenge is the ledger's nonce (server-made, `crypto.randomUUID()`, single use, kept
 *   by the ledger with its record), as base64url. `verify` gets the stored `Challenge`, so the binding to
 *   the record is the ledger's own: a confirm can only use the challenge issued for that record.
 * - Credentials are discoverable (resident keys): `PasskeyRequestOptions` has no `allowCredentials`,
 *   so the page asks for any passkey for this RP and the server looks the credential up by id among
 *   this person's own.
 */
import {
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON, WebAuthnCredential } from "@simplewebauthn/server";
import type { Challenge, ChangeRecord } from "@ashiato/core";

export const RP_NAME = "Ashiato MCP example";
const REGISTRATION_TTL_MS = 2 * 60_000;

/** The ledger nonce as the WebAuthn challenge: base64url of its UTF-8 bytes. The page does the same. */
export const webauthnChallenge = (nonce: string) => Buffer.from(nonce, "utf8").toString("base64url");

export interface Passkeys {
  credentials: Map<string, WebAuthnCredential>;
  registration?: { challenge: string; expires: number };
}

export const newPasskeys = (): Passkeys => ({ credentials: new Map() });

/** The challenge inside an assertion's clientDataJSON, trusting nothing else in it. */
function challengeOf(proof: unknown): string | undefined {
  const data = (proof as { response?: { clientDataJSON?: unknown } } | null)?.response?.clientDataJSON;

  if (typeof data !== "string") return undefined;

  try {
    const c = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as { challenge?: unknown };

    return typeof c.challenge === "string" ? c.challenge : undefined;
  } catch {
    return undefined;
  }
}

export interface Site {
  origin: string;
  rpId: string;
  log(message: string): void;
}

export async function registrationOptions(site: Site, keys: Passkeys, person: { id: string; name: string }) {
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: site.rpId,
    userName: person.id,
    userDisplayName: person.name,
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: [...keys.credentials.values()].map((c) => ({ id: c.id })),
  });

  keys.registration = { challenge: options.challenge, expires: Date.now() + REGISTRATION_TTL_MS };

  return options;
}

/** Checks a registration against the options issued after the code was given. Single use, good or bad. */
export async function register(site: Site, keys: Passkeys, response: unknown): Promise<boolean> {
  const pending = keys.registration;
  delete keys.registration;

  if (!pending || pending.expires < Date.now()) return false;

  try {
    const v = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: pending.challenge,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      requireUserVerification: true,
    });

    if (!v.verified) return false;
    keys.credentials.set(v.registrationInfo.credential.id, v.registrationInfo.credential);

    return true;
  } catch (e) {
    site.log(`[passkey] registration: ${e instanceof Error ? e.message : String(e)}`);

    return false;
  }
}

/**
 * The ledger's `verify` for `order.place`: a WebAuthn assertion with user verification, from one of
 * this person's passkeys, for this site's origin and RP ID, over this record's own nonce, with a
 * signature counter that moved on. Anything else is `false`.
 */
export async function verifyAssertion(
  site: Site,
  keys: Passkeys,
  req: { record: ChangeRecord; challenge: Challenge; proof: unknown },
): Promise<boolean> {
  const { record, challenge, proof } = req;

  if (record.action !== "order.place" || challenge.recordId !== record.id) return false;
  const expected = webauthnChallenge(challenge.nonce);

  if (challengeOf(proof) !== expected) return false;
  const id = (proof as { id?: unknown }).id;
  const credential = typeof id === "string" ? keys.credentials.get(id) : undefined;

  if (!credential) return false;

  try {
    const v = await verifyAuthenticationResponse({
      response: proof as AuthenticationResponseJSON,
      expectedChallenge: expected,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      credential,
      requireUserVerification: true,
    });

    if (!v.verified) return false;
    credential.counter = v.authenticationInfo.newCounter;

    return true;
  } catch (e) {
    site.log(`[passkey] verify: ${e instanceof Error ? e.message : String(e)}`);

    return false;
  }
}
