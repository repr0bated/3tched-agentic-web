// Ed25519 signature check in plain JavaScript (RFC 8032, section 5.1.7), used only when
// the browser's Web Crypto has no Ed25519. It needs BigInt and SHA-512 from Web Crypto,
// which every current browser has. It checks; it never signs, so it holds no secret and
// its speed and timing do not matter for safety.
//
// The check is the cofactorless one: R must equal the encoding of [S]B - [k]A, byte for
// byte. That is what OpenSSL, and so Node and Chrome's Web Crypto, do.

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function pow(base, exp) {
  let result = 1n;
  let b = mod(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) {
      result = mod(result * b);
    }
    b = mod(b * b);
    e >>= 1n;
  }
  return result;
}

function inv(a) {
  return pow(a, P - 2n);
}

const D = mod(-121665n * inv(121666n));
const D2 = mod(2n * D);
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

// Points in extended coordinates (X, Y, Z, T) with x = X/Z, y = Y/Z, xy = T/Z.
const ZERO = [0n, 1n, 1n, 0n];
const BASE_Y = mod(4n * inv(5n));
const BASE_X = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BASE = [BASE_X, BASE_Y, 1n, mod(BASE_X * BASE_Y)];

// The unified addition formula for a = -1 twisted Edwards curves; it also doubles.
function add(p, q) {
  const [x1, y1, z1, t1] = p;
  const [x2, y2, z2, t2] = q;
  const a = mod((y1 - x1) * (y2 - x2));
  const b = mod((y1 + x1) * (y2 + x2));
  const c = mod(t1 * D2 * t2);
  const d = mod(2n * z1 * z2);
  const e = b - a;
  const f = d - c;
  const g = d + c;
  const h = b + a;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function negate(p) {
  const [x, y, z, t] = p;
  return [mod(-x), y, z, mod(-t)];
}

function multiply(p, scalar) {
  let result = ZERO;
  let addend = p;
  let n = scalar;
  while (n > 0n) {
    if (n & 1n) {
      result = add(result, addend);
    }
    addend = add(addend, addend);
    n >>= 1n;
  }
  return result;
}

function bytesToNumberLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    n = (n << 8n) | BigInt(bytes[i]);
  }
  return n;
}

function encode(point) {
  const [x, y, z] = point;
  const zi = inv(z);
  const ax = mod(x * zi);
  let ay = mod(y * zi);
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = Number(ay & 255n);
    ay >>= 8n;
  }
  if (ax & 1n) {
    out[31] |= 0x80;
  }
  return out;
}

function decode(bytes) {
  const copy = Uint8Array.from(bytes);
  const sign = (copy[31] & 0x80) !== 0;
  copy[31] &= 0x7f;
  const y = bytesToNumberLE(copy);
  if (y >= P) {
    return null;
  }
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  // x = u v^3 (u v^7)^((p-5)/8), then fix it up with sqrt(-1) if needed.
  let x = mod(u * pow(v, 3n) * pow(mod(u * pow(v, 7n)), (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 === u) {
    // x is right.
  } else if (vx2 === mod(-u)) {
    x = mod(x * SQRT_M1);
  } else {
    return null;
  }
  if (x === 0n && sign) {
    return null;
  }
  if ((x & 1n) !== (sign ? 1n : 0n)) {
    x = mod(-x);
  }
  return [x, y, 1n, mod(x * y)];
}

function sameBytes(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Check an Ed25519 signature without Web Crypto's Ed25519.
 *
 * :param publicKey: The 32-byte public key.
 * :param signature: The 64-byte signature.
 * :param message: The signed bytes.
 * :return: true when the signature is good.
 */
export async function verifyEd25519(publicKey, signature, message) {
  if (publicKey.length !== 32 || signature.length !== 64) {
    return false;
  }
  const a = decode(publicKey);
  if (!a) {
    return false;
  }
  const r = signature.subarray(0, 32);
  const s = bytesToNumberLE(signature.subarray(32, 64));
  if (s >= L) {
    return false;
  }
  const joined = new Uint8Array(64 + message.length);
  joined.set(r, 0);
  joined.set(publicKey, 32);
  joined.set(message, 64);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", joined));
  const k = mod(bytesToNumberLE(digest), L);
  const check = add(multiply(BASE, s), negate(multiply(a, k)));
  return sameBytes(encode(check), r);
}
