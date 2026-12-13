// A software WebAuthn authenticator for Node tests: a P-256 key, "none" attestation, and
// assertions whose every field a test can bend (origin, RP ID, user verification, counter,
// challenge), so the server's checks can each be shown to refuse. Browser tests use Chromium's
// virtual authenticator instead.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/* ---- A minimal CBOR encoder: unsigned and negative ints, byte and text strings, maps ---- */
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);

  if (n < 256) return Buffer.from([(major << 5) | 24, n]);

  if (n < 65536) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);

    return b;
  }

  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);

  return b;
}

type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);

  if (typeof v === "string") {
    const s = Buffer.from(v, "utf8");

    return Buffer.concat([head(3, s.length), s]);
  }

  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);

  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export interface AssertOptions {
  origin?: string;
  rpId?: string;
  uv?: boolean;
  counter?: number;
  type?: string;
}

export function softAuthenticator(defaults: { origin: string; rpId: string }) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credId = randomBytes(16);
  const userHandle = randomBytes(16);
  let counter = 0;

  const flags = (uv: boolean, at = false) => 0x01 | (uv ? 0x04 : 0) | (at ? 0x40 : 0);

  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);

    return b;
  };

  const clientData = (type: string, challenge: string, origin: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), "utf8");

  return {
    id: b64u(credId),
    /** A registration response for these options (`challenge` is base64url, as the server sent it). */
    register(challenge: string, o: AssertOptions = {}) {
      const cose = new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]);

      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);

      const authData = Buffer.concat([
        sha256(o.rpId ?? defaults.rpId),
        Buffer.from([flags(o.uv ?? true, true)]),
        u32(0),
        Buffer.alloc(16),
        len,
        credId,
        cbor(cose),
      ]);

      const attestationObject = cbor(
        new Map<Cbor, Cbor>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      );

      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(clientData("webauthn.create", challenge, o.origin ?? defaults.origin)),
          attestationObject: b64u(attestationObject),
          transports: ["internal"],
        },
      };
    },
    /** An assertion over `challenge` (base64url), shaped as `serializeAssertion` sends it. */
    assert(challenge: string, o: AssertOptions = {}) {
      counter = o.counter ?? counter + 1;

      const authData = Buffer.concat([
        sha256(o.rpId ?? defaults.rpId),
        Buffer.from([flags(o.uv ?? true)]),
        u32(counter),
      ]);

      const cd = clientData(o.type ?? "webauthn.get", challenge, o.origin ?? defaults.origin);
      const signature = sign("sha256", Buffer.concat([authData, sha256(cd)]), privateKey);

      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64u(cd),
          authenticatorData: b64u(authData),
          signature: b64u(signature),
          userHandle: b64u(userHandle),
        },
      };
    },
  };
}
