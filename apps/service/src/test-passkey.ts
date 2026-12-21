// テスト用の、ソフトウェアのパスキー (WebAuthn の認証器の代わり)。ブラウザと端末がすることを、ここで真似る。
//   - 登録: P-256 の鍵を作り、attestation 'none' の答えを作る
//   - ログイン: 認証器のデータと clientDataJSON に、秘密鍵で署名する
// 本人の確かめ (UV) は、いつも済んだことにする (uv: false で、済んでいない答えも作れる)。

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

const b64u = (b: Buffer | Uint8Array): string => Buffer.from(b).toString('base64url');
const sha256 = (b: Buffer | string): Buffer => createHash('sha256').update(b).digest();

// ---- 小さな CBOR の書き出し (このテストで使う形だけ: 正負の整数・バイト列・文字列・マップ)
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}
type Cbor = number | string | Buffer | Map<Cbor, Cbor>;
function cbor(v: Cbor): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') {
    const s = Buffer.from(v, 'utf8');
    return Buffer.concat([head(3, s.length), s]);
  }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  const parts = [head(5, v.size)];
  for (const [k, x] of v) parts.push(cbor(k), cbor(x));
  return Buffer.concat(parts);
}

export interface PasskeyOptionsJSON {
  challenge: string;
  rp?: { id?: string };
  rpId?: string;
  user?: { id: string };
}

export class SoftPasskey {
  readonly id = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cose: Buffer;
  private counter = 0;
  userHandle: string | null = null;

  constructor(
    /** 答えに入れるサイトの起点 (テストでサーバーを起動し直すと、ポートが変わるので、書き換えられる) */
    public origin: string,
    private readonly rpId: string,
  ) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    this.cose = cbor(
      new Map<Cbor, Cbor>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x, 'base64url')],
        [-3, Buffer.from(jwk.y, 'base64url')],
      ]),
    );
  }

  get credentialId(): string {
    return b64u(this.id);
  }

  private clientData(type: string, challenge: string, origin = this.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
  }

  /** 登録の答え (navigator.credentials.create の結果を JSON にしたもの) */
  register(options: PasskeyOptionsJSON, over: { origin?: string; uv?: boolean; aaguid?: string } = {}) {
    this.userHandle = options.user?.id ?? null;
    const flags = 0x01 | (over.uv === false ? 0 : 0x04) | 0x40; // UP | UV | AT
    const counter = Buffer.alloc(4);
    const credLen = Buffer.from([this.id.length >> 8, this.id.length & 255]);
    const authData = Buffer.concat([sha256(this.rpId), Buffer.from([flags]), counter, over.aaguid ? Buffer.from(over.aaguid.replace(/-/g, ''), 'hex') : Buffer.alloc(16), credLen, this.id, this.cose]);
    const attestationObject = cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      response: { clientDataJSON: b64u(this.clientData('webauthn.create', options.challenge, over.origin)), attestationObject: b64u(attestationObject), transports: ['internal'] },
      clientExtensionResults: {},
    };
  }

  /** ログイン・確かめ直しの答え (navigator.credentials.get の結果を JSON にしたもの) */
  assert(options: PasskeyOptionsJSON, over: { origin?: string; uv?: boolean } = {}) {
    this.counter += 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter, 0);
    const flags = 0x01 | (over.uv === false ? 0 : 0x04);
    const authenticatorData = Buffer.concat([sha256(this.rpId), Buffer.from([flags]), counter]);
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, over.origin);
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha256(clientDataJSON)]), this.privateKey);
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature), ...(this.userHandle ? { userHandle: this.userHandle } : {}) },
      clientExtensionResults: {},
    };
  }
}
