/**
 * Cryptographic APK Signature Scheme v2 / v3 Verifier & v1 JAR Digest Checker.
 *
 * Uses Node's built-in `node:crypto` to:
 *  - Locate and structurally validate the APK Signing Block ("APK Sig Block 42")
 *    directly before the ZIP Central Directory.
 *  - Extract embedded DER X.509 certificates from v2 (0x7109871a) and v3 (0xf05368c0)
 *    signer blocks, including multi-signer sets and v3 signer rotation lineage markers.
 *  - Recompute the 1 MB chunked Merkle content digest (0xa5 leaf / 0x5a root) over the
 *    ZIP contents, Central Directory, and CD-offset-patched EOCD.
 *  - Cryptographically verify RSA-PKCS1-v1_5, RSA-PSS, and ECDSA signatures over
 *    `signedData` and verify public key equality with the leaf X.509 certificate.
 *  - Verify v1 JAR MANIFEST.MF entry SHA-256 / SHA-1 digests when present.
 *  - Honestly report v4 (external .idsig) and unrecognized schemes as unsupported rather
 *    than fabricating a pass.
 */

import crypto from 'node:crypto';
import type JSZip from 'jszip';

export type ApkSchemeVerificationStatus =
  | 'verified'
  | 'invalid'
  | 'present_unverified'
  | 'absent'
  | 'unsupported';

export type ApkOverallVerificationState =
  | 'verified'
  | 'invalid'
  | 'parsed_unverified'
  | 'unsigned'
  | 'scheme_unsupported';

export interface VerifiedApkSignerInfo {
  scheme: 'v2' | 'v3';
  algorithmId: string;
  algorithmName: string;
  digestMatched: boolean;
  signatureValid: boolean;
  publicKeyMatchesCert: boolean;
  minSdk?: number;
  maxSdk?: number;
  hasProofOfRotation?: boolean;
  certificateSha256: string | null;
  certificateSubject: string | null;
  certificateIssuer: string | null;
  certificateSerial: string | null;
  validFrom: string | null;
  validTo: string | null;
  publicKeyType: string;
  isSelfSigned: boolean;
  error?: string;
}

export interface ApkCryptoVerificationReport {
  hasSigningBlock: boolean;
  schemes: {
    v1: ApkSchemeVerificationStatus;
    v2: ApkSchemeVerificationStatus;
    v3: ApkSchemeVerificationStatus;
    v4: ApkSchemeVerificationStatus;
  };
  cryptographicallyVerified: boolean;
  overallState: ApkOverallVerificationState;
  hasMultipleSigners: boolean;
  hasSignerRotationLineage: boolean;
  verifiedSchemes: Array<'v2' | 'v3'>;
  signers: VerifiedApkSignerInfo[];
  v1ManifestCheck?: {
    checkedEntries: number;
    mismatchedEntries: string[];
    sfPresent: boolean;
  };
  errors: string[];
  notes: string[];
}

const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');
const APK_SIG_SCHEME_V2_ID = 0x7109871a;
const APK_SIG_SCHEME_V3_ID = 0xf05368c0;
const APK_SIG_SCHEME_V31_ID = 0x1b93ad61;
const V3_PROOF_OF_ROTATION_ATTR_ID = 0x3ba06f8c;
const CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MiB per APK Signature Scheme v2/v3 spec
const MAX_SIGNERS = 16;

interface AlgDescriptor {
  name: string;
  contentDigest: 'sha256' | 'sha512' | 'verity_sha256';
  verifyDigest: 'sha256' | 'sha512';
  kind: 'rsa_pss' | 'rsa_pkcs1' | 'ecdsa' | 'dsa';
  saltLength?: number;
}

const SIGNATURE_ALGORITHMS: Record<number, AlgDescriptor> = {
  0x0101: { name: 'RSASSA-PSS with SHA-256', contentDigest: 'sha256', verifyDigest: 'sha256', kind: 'rsa_pss', saltLength: 32 },
  0x0102: { name: 'RSASSA-PSS with SHA-512', contentDigest: 'sha512', verifyDigest: 'sha512', kind: 'rsa_pss', saltLength: 64 },
  0x0103: { name: 'RSASSA-PKCS1-v1_5 with SHA-256', contentDigest: 'sha256', verifyDigest: 'sha256', kind: 'rsa_pkcs1' },
  0x0104: { name: 'RSASSA-PKCS1-v1_5 with SHA-512', contentDigest: 'sha512', verifyDigest: 'sha512', kind: 'rsa_pkcs1' },
  0x0201: { name: 'ECDSA with SHA-256', contentDigest: 'sha256', verifyDigest: 'sha256', kind: 'ecdsa' },
  0x0202: { name: 'ECDSA with SHA-512', contentDigest: 'sha512', verifyDigest: 'sha512', kind: 'ecdsa' },
  0x0301: { name: 'DSA with SHA-256', contentDigest: 'sha256', verifyDigest: 'sha256', kind: 'dsa' },
  0x0421: { name: 'Verity RSASSA-PKCS1-v1_5 with SHA-256', contentDigest: 'verity_sha256', verifyDigest: 'sha256', kind: 'rsa_pkcs1' },
  0x0423: { name: 'Verity ECDSA with SHA-256', contentDigest: 'verity_sha256', verifyDigest: 'sha256', kind: 'ecdsa' },
};

class LengthPrefixedReader {
  private offset: number;
  private readonly end: number;

  constructor(private readonly buf: Buffer, start = 0, end = buf.length) {
    this.offset = start;
    this.end = end;
  }

  remaining(): number {
    return Math.max(0, this.end - this.offset);
  }

  readUInt32LE(): number {
    if (this.offset + 4 > this.end) {
      throw new Error('Unexpected EOF reading uint32 in APK signing block.');
    }
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  readLengthPrefixedSlice(): Buffer {
    const len = this.readUInt32LE();
    if (len > this.remaining()) {
      throw new Error(`Length-prefixed field (${len} bytes) exceeds remaining signing block bounds.`);
    }
    const slice = this.buf.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }
}

function findZipEocd(buf: Buffer): { eocdOffset: number; cdOffset: number; cdSize: number } | null {
  if (buf.length < 22) return null;
  const maxBack = Math.min(buf.length, 65535 + 22);
  const minOffset = buf.length - maxBack;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        const cdSize = buf.readUInt32LE(i + 12);
        const cdOffset = buf.readUInt32LE(i + 16);
        return { eocdOffset: i, cdOffset, cdSize };
      }
    }
  }
  return null;
}

function computeApkChunkedDigest(
  buf: Buffer,
  signingBlockOffset: number,
  cdOffset: number,
  eocdOffset: number,
  hashAlg: 'sha256' | 'sha512'
): Buffer {
  // Patch EOCD Central Directory offset field (offset +16) to point to signingBlockOffset
  const eocdPatched = Buffer.from(buf.subarray(eocdOffset));
  eocdPatched.writeUInt32LE(signingBlockOffset >>> 0, 16);

  const sections = [
    buf.subarray(0, signingBlockOffset),
    buf.subarray(cdOffset, eocdOffset),
    eocdPatched,
  ];

  const chunkDigests: Buffer[] = [];
  const leafPrefix = Buffer.alloc(5);
  leafPrefix[0] = 0xa5;

  for (const section of sections) {
    for (let off = 0; off < section.length; off += CHUNK_SIZE_BYTES) {
      const end = Math.min(section.length, off + CHUNK_SIZE_BYTES);
      const chunk = section.subarray(off, end);
      leafPrefix.writeUInt32LE(chunk.length >>> 0, 1);
      const h = crypto.createHash(hashAlg);
      h.update(leafPrefix);
      h.update(chunk);
      chunkDigests.push(h.digest());
    }
  }

  const rootPrefix = Buffer.alloc(5);
  rootPrefix[0] = 0x5a;
  rootPrefix.writeUInt32LE(chunkDigests.length >>> 0, 1);
  const rootHash = crypto.createHash(hashAlg);
  rootHash.update(rootPrefix);
  for (const d of chunkDigests) {
    rootHash.update(d);
  }
  return rootHash.digest();
}

function verifySignatureOverSignedData(
  signedData: Buffer,
  signatureBytes: Buffer,
  publicKey: crypto.KeyObject,
  alg: AlgDescriptor
): boolean {
  try {
    if (alg.kind === 'rsa_pss') {
      return crypto.verify(
        alg.verifyDigest,
        signedData,
        {
          key: publicKey,
          padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
          saltLength: alg.saltLength,
        },
        signatureBytes
      );
    }
    if (alg.kind === 'rsa_pkcs1') {
      return crypto.verify(
        alg.verifyDigest,
        signedData,
        {
          key: publicKey,
          padding: crypto.constants.RSA_PKCS1_PADDING,
        },
        signatureBytes
      );
    }
    // ECDSA / DSA
    return crypto.verify(alg.verifyDigest, signedData, publicKey, signatureBytes);
  } catch {
    return false;
  }
}

function parseAndVerifySchemeBlock(
  scheme: 'v2' | 'v3',
  blockValue: Buffer,
  apkBuf: Buffer,
  signingBlockOffset: number,
  cdOffset: number,
  eocdOffset: number,
  digestCache: Map<'sha256' | 'sha512', Buffer>
): { status: ApkSchemeVerificationStatus; signers: VerifiedApkSignerInfo[]; errors: string[] } {
  const signers: VerifiedApkSignerInfo[] = [];
  const errors: string[] = [];

  try {
    const outer = new LengthPrefixedReader(blockValue);
    const signersSlice = outer.readLengthPrefixedSlice();
    const signersReader = new LengthPrefixedReader(signersSlice);

    if (signersReader.remaining() === 0) {
      return { status: 'invalid', signers: [], errors: [`APK ${scheme} signing block contains zero signers.`] };
    }

    let anyUnsupportedOnly = false;
    let allSignersValid = true;

    while (signersReader.remaining() > 0 && signers.length < MAX_SIGNERS) {
      const signerSlice = signersReader.readLengthPrefixedSlice();
      const sr = new LengthPrefixedReader(signerSlice);

      const signedData = sr.readLengthPrefixedSlice();
      let outerMinSdk: number | undefined;
      let outerMaxSdk: number | undefined;
      if (scheme === 'v3') {
        outerMinSdk = sr.readUInt32LE();
        outerMaxSdk = sr.readUInt32LE();
      }
      const signaturesSlice = sr.readLengthPrefixedSlice();
      const publicKeyDer = sr.readLengthPrefixedSlice();

      // Parse signedData
      const sd = new LengthPrefixedReader(signedData);
      const digestsSlice = sd.readLengthPrefixedSlice();
      const certsSlice = sd.readLengthPrefixedSlice();
      let innerMinSdk: number | undefined;
      let innerMaxSdk: number | undefined;
      if (scheme === 'v3') {
        innerMinSdk = sd.readUInt32LE();
        innerMaxSdk = sd.readUInt32LE();
      }
      const attrsSlice = sd.remaining() >= 4 ? sd.readLengthPrefixedSlice() : Buffer.alloc(0);

      // Parse digests map
      const digestMap = new Map<number, Buffer>();
      const dr = new LengthPrefixedReader(digestsSlice);
      while (dr.remaining() > 0) {
        const entry = dr.readLengthPrefixedSlice();
        const er = new LengthPrefixedReader(entry);
        const algId = er.readUInt32LE();
        const digestBytes = er.readLengthPrefixedSlice();
        digestMap.set(algId, digestBytes);
      }

      // Parse certificates
      const certDers: Buffer[] = [];
      const cr = new LengthPrefixedReader(certsSlice);
      while (cr.remaining() > 0) {
        certDers.push(cr.readLengthPrefixedSlice());
      }

      // Check v3 proof-of-rotation attribute
      let hasProofOfRotation = false;
      if (attrsSlice.length > 0) {
        const ar = new LengthPrefixedReader(attrsSlice);
        while (ar.remaining() > 0) {
          const attr = ar.readLengthPrefixedSlice();
          if (attr.length >= 4 && attr.readUInt32LE(0) === V3_PROOF_OF_ROTATION_ATTR_ID) {
            hasProofOfRotation = true;
          }
        }
      }

      // Parse signatures list
      const sigList: Array<{ algId: number; bytes: Buffer }> = [];
      const sigReader = new LengthPrefixedReader(signaturesSlice);
      while (sigReader.remaining() > 0) {
        const entry = sigReader.readLengthPrefixedSlice();
        const er = new LengthPrefixedReader(entry);
        const algId = er.readUInt32LE();
        const bytes = er.readLengthPrefixedSlice();
        sigList.push({ algId, bytes });
      }

      if (certDers.length === 0) {
        allSignersValid = false;
        errors.push(`APK ${scheme} signer has no embedded X.509 certificate.`);
        continue;
      }

      let x509: crypto.X509Certificate;
      try {
        x509 = new crypto.X509Certificate(certDers[0]);
      } catch {
        allSignersValid = false;
        errors.push(`APK ${scheme} leaf X.509 certificate is malformed.`);
        continue;
      }

      const certSpki = x509.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
      const publicKeyMatchesCert =
        certSpki.length === publicKeyDer.length && crypto.timingSafeEqual(certSpki, publicKeyDer);

      if (scheme === 'v3' && (outerMinSdk !== innerMinSdk || outerMaxSdk !== innerMaxSdk)) {
        allSignersValid = false;
        errors.push(`APK v3 signer SDK bounds mismatch (outer ${outerMinSdk}-${outerMaxSdk} vs signed ${innerMinSdk}-${innerMaxSdk}).`);
      }

      // Find supported signature algorithm with standard chunked digest
      const supportedSig = sigList.find(
        (s) => SIGNATURE_ALGORITHMS[s.algId] && SIGNATURE_ALGORITHMS[s.algId].contentDigest !== 'verity_sha256'
      );

      if (!supportedSig) {
        anyUnsupportedOnly = true;
        allSignersValid = false;
        const firstAlgId = sigList[0]?.algId ?? 0;
        const algDesc = SIGNATURE_ALGORITHMS[firstAlgId];
        signers.push({
          scheme,
          algorithmId: `0x${firstAlgId.toString(16)}`,
          algorithmName: algDesc ? `${algDesc.name} (unsupported chunked-verity verifier)` : `Unknown algorithm 0x${firstAlgId.toString(16)}`,
          digestMatched: false,
          signatureValid: false,
          publicKeyMatchesCert,
          minSdk: outerMinSdk,
          maxSdk: outerMaxSdk,
          hasProofOfRotation,
          certificateSha256: x509.fingerprint256,
          certificateSubject: x509.subject.replace(/\n/g, ', '),
          certificateIssuer: x509.issuer.replace(/\n/g, ', '),
          certificateSerial: x509.serialNumber,
          validFrom: x509.validFrom,
          validTo: x509.validTo,
          publicKeyType: x509.publicKey.asymmetricKeyType || 'unknown',
          isSelfSigned: x509.subject === x509.issuer,
          error: 'Signature algorithm uses an unsupported digest mode (e.g. Verity 4KB tree) for pure-JS verifier.',
        });
        continue;
      }

      const alg = SIGNATURE_ALGORITHMS[supportedSig.algId];
      const expectedDigest = digestMap.get(supportedSig.algId);
      const hashAlg = alg.contentDigest as 'sha256' | 'sha512';
      let computedDigest = digestCache.get(hashAlg);
      if (!computedDigest) {
        computedDigest = computeApkChunkedDigest(apkBuf, signingBlockOffset, cdOffset, eocdOffset, hashAlg);
        digestCache.set(hashAlg, computedDigest);
      }

      const digestMatched = Boolean(
        expectedDigest &&
          expectedDigest.length === computedDigest.length &&
          crypto.timingSafeEqual(expectedDigest, computedDigest)
      );
      const signatureValid = verifySignatureOverSignedData(
        signedData,
        supportedSig.bytes,
        x509.publicKey,
        alg
      );

      const signerOk =
        publicKeyMatchesCert &&
        digestMatched &&
        signatureValid &&
        !(scheme === 'v3' && (outerMinSdk !== innerMinSdk || outerMaxSdk !== innerMaxSdk));

      if (!signerOk) {
        allSignersValid = false;
        if (!publicKeyMatchesCert) errors.push(`APK ${scheme} signer public key does not match leaf X.509 certificate.`);
        if (!digestMatched) errors.push(`APK ${scheme} content digest mismatch — archive bytes were modified after signing.`);
        if (!signatureValid) errors.push(`APK ${scheme} cryptographic signature verification failed.`);
      }

      signers.push({
        scheme,
        algorithmId: `0x${supportedSig.algId.toString(16)}`,
        algorithmName: alg.name,
        digestMatched,
        signatureValid,
        publicKeyMatchesCert,
        minSdk: outerMinSdk,
        maxSdk: outerMaxSdk,
        hasProofOfRotation,
        certificateSha256: x509.fingerprint256,
        certificateSubject: x509.subject.replace(/\n/g, ', '),
        certificateIssuer: x509.issuer.replace(/\n/g, ', '),
        certificateSerial: x509.serialNumber,
        validFrom: x509.validFrom,
        validTo: x509.validTo,
        publicKeyType: x509.publicKey.asymmetricKeyType || 'unknown',
        isSelfSigned: x509.subject === x509.issuer,
        ...(!signerOk
          ? {
              error: !digestMatched
                ? 'APK content digest mismatch (tampered APK).'
                : !signatureValid
                ? 'Cryptographic signature verification failed.'
                : 'Signer public key or SDK range mismatch.',
            }
          : {}),
      });
    }

    if (allSignersValid && signers.length > 0) {
      return { status: 'verified', signers, errors };
    }
    if (anyUnsupportedOnly && errors.length === 0) {
      return { status: 'unsupported', signers, errors };
    }
    return { status: 'invalid', signers, errors };
  } catch (err) {
    return {
      status: 'invalid',
      signers,
      errors: [`Malformed APK ${scheme} signing block: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

async function checkV1JarManifestDigests(
  zip: JSZip
): Promise<{ status: ApkSchemeVerificationStatus; checkedEntries: number; mismatchedEntries: string[]; sfPresent: boolean }> {
  const entries = Object.keys(zip.files);
  const sfEntries = entries.filter((n) => /^META-INF\/[^/]+\.SF$/i.test(n));
  const sigBlockEntries = entries.filter((n) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(n));
  const mfEntry = zip.files['META-INF/MANIFEST.MF'];
  const v1Present = sfEntries.length > 0 || sigBlockEntries.length > 0;
  if (!v1Present) {
    return { status: 'absent', checkedEntries: 0, mismatchedEntries: [], sfPresent: false };
  }
  if (!mfEntry || sfEntries.length === 0 || sigBlockEntries.length === 0) {
    return { status: 'invalid', checkedEntries: 0, mismatchedEntries: ['META-INF/MANIFEST.MF'], sfPresent: sfEntries.length > 0 };
  }

  // Parse MANIFEST.MF entry digests (unfolding continuation lines starting with a single space)
  const rawMf = (await mfEntry.async('nodebuffer')).toString('utf8');
  const unfolded = rawMf.replace(/\r?\n /g, '');
  const sections = unfolded.split(/\r?\n\r?\n/);
  const mismatchedEntries: string[] = [];
  let checkedEntries = 0;

  for (const sec of sections) {
    const lines = sec.split(/\r?\n/).filter(Boolean);
    let name: string | null = null;
    let sha256B64: string | null = null;
    let sha1B64: string | null = null;
    for (const line of lines) {
      if (line.startsWith('Name: ')) name = line.slice(6).trim();
      else if (line.startsWith('SHA-256-Digest: ')) sha256B64 = line.slice(16).trim();
      else if (line.startsWith('SHA1-Digest: ')) sha1B64 = line.slice(13).trim();
    }
    if (!name || (!sha256B64 && !sha1B64)) continue;
    const zEntry = zip.files[name];
    if (!zEntry || zEntry.dir) {
      mismatchedEntries.push(name);
      continue;
    }
    if (checkedEntries >= 250) break; // bounded safety cap
    const data = await zEntry.async('nodebuffer');
    checkedEntries++;
    if (sha256B64) {
      const actual = crypto.createHash('sha256').update(data).digest('base64');
      if (actual !== sha256B64) mismatchedEntries.push(name);
    } else if (sha1B64) {
      const actual = crypto.createHash('sha1').update(data).digest('base64');
      if (actual !== sha1B64) mismatchedEntries.push(name);
    }
  }

  // Note: Full PKCS#7 SignedData cryptographic verification of .SF/.RSA is not performed by raw manifest hash checks alone,
  // so valid manifest digests report 'present_unverified' while any digest mismatch reports 'invalid'.
  return {
    status: mismatchedEntries.length > 0 ? 'invalid' : 'present_unverified',
    checkedEntries,
    mismatchedEntries,
    sfPresent: true,
  };
}

export async function verifyApkSignatures(
  apkBuf: Buffer,
  zip?: JSZip
): Promise<ApkCryptoVerificationReport> {
  const errors: string[] = [];
  const notes: string[] = [];
  const signers: VerifiedApkSignerInfo[] = [];
  const verifiedSchemes: Array<'v2' | 'v3'> = [];

  const schemes: ApkCryptoVerificationReport['schemes'] = {
    v1: 'absent',
    v2: 'absent',
    v3: 'absent',
    v4: 'unsupported',
  };

  let v1ManifestCheck: ApkCryptoVerificationReport['v1ManifestCheck'];
  if (zip) {
    const v1Res = await checkV1JarManifestDigests(zip);
    schemes.v1 = v1Res.status;
    if (v1Res.status !== 'absent') {
      v1ManifestCheck = {
        checkedEntries: v1Res.checkedEntries,
        mismatchedEntries: v1Res.mismatchedEntries,
        sfPresent: v1Res.sfPresent,
      };
      if (v1Res.mismatchedEntries.length > 0) {
        errors.push(`JAR v1 MANIFEST.MF digest mismatch on ${v1Res.mismatchedEntries.length} entry(s): ${v1Res.mismatchedEntries.slice(0, 5).join(', ')}.`);
      }
    }
  }

  const eocd = findZipEocd(apkBuf);
  let hasSigningBlock = false;
  let hasUnknownSchemeOnly = false;

  if (eocd && eocd.cdOffset >= 32 && eocd.cdOffset <= eocd.eocdOffset) {
    const magicStart = eocd.cdOffset - 16;
    if (apkBuf.subarray(magicStart, eocd.cdOffset).equals(APK_SIG_BLOCK_MAGIC)) {
      hasSigningBlock = true;
      const footerSizeBig = apkBuf.readBigUInt64LE(eocd.cdOffset - 24);
      const footerSize = Number(footerSizeBig);
      const signingBlockOffset = eocd.cdOffset - (footerSize + 8);

      if (
        !Number.isSafeInteger(footerSize) ||
        footerSize < 24 ||
        signingBlockOffset < 0 ||
        signingBlockOffset + 8 > eocd.cdOffset - 24
      ) {
        errors.push('APK Signing Block size field is out of bounds.');
        schemes.v2 = 'invalid';
      } else {
        const headerSizeBig = apkBuf.readBigUInt64LE(signingBlockOffset);
        if (headerSizeBig !== footerSizeBig) {
          errors.push('APK Signing Block leading and trailing size fields do not match.');
          schemes.v2 = 'invalid';
        } else {
          // Walk ID-value pairs
          const pairsEnd = eocd.cdOffset - 24;
          let cursor = signingBlockOffset + 8;
          let foundV2: Buffer | null = null;
          let foundV3: Buffer | null = null;
          let foundV31 = false;
          let otherPairCount = 0;

          while (cursor + 12 <= pairsEnd) {
            const pairLen = Number(apkBuf.readBigUInt64LE(cursor));
            cursor += 8;
            if (!Number.isSafeInteger(pairLen) || pairLen < 4 || cursor + pairLen > pairsEnd) {
              errors.push('Malformed ID-value pair inside APK Signing Block.');
              break;
            }
            const id = apkBuf.readUInt32LE(cursor);
            const value = apkBuf.subarray(cursor + 4, cursor + pairLen);
            cursor += pairLen;

            if (id === APK_SIG_SCHEME_V2_ID) foundV2 = value;
            else if (id === APK_SIG_SCHEME_V3_ID) foundV3 = value;
            else if (id === APK_SIG_SCHEME_V31_ID) foundV31 = true;
            else otherPairCount++;
          }

          const digestCache = new Map<'sha256' | 'sha512', Buffer>();

          if (foundV2) {
            const r = parseAndVerifySchemeBlock('v2', foundV2, apkBuf, signingBlockOffset, eocd.cdOffset, eocd.eocdOffset, digestCache);
            schemes.v2 = r.status;
            signers.push(...r.signers);
            errors.push(...r.errors);
            if (r.status === 'verified') verifiedSchemes.push('v2');
          }
          if (foundV3) {
            const r = parseAndVerifySchemeBlock('v3', foundV3, apkBuf, signingBlockOffset, eocd.cdOffset, eocd.eocdOffset, digestCache);
            schemes.v3 = r.status;
            signers.push(...r.signers);
            errors.push(...r.errors);
            if (r.status === 'verified') verifiedSchemes.push('v3');
          }
          if (foundV31) {
            notes.push('APK Signature Scheme v3.1 block detected; v3.1 targeting rules require Android apksigner for full validation.');
          }
          if (!foundV2 && !foundV3 && (foundV31 || otherPairCount > 0)) {
            hasUnknownSchemeOnly = true;
          }
        }
      }
    }
  }

  notes.push('APK Signature Scheme v4 relies on an external .idsig sidecar file and is reported as unsupported for standalone APK buffer inspection.');

  const anyInvalid =
    schemes.v1 === 'invalid' ||
    schemes.v2 === 'invalid' ||
    schemes.v3 === 'invalid' ||
    errors.length > 0;
  const cryptographicallyVerified = verifiedSchemes.length > 0 && !anyInvalid;

  let overallState: ApkOverallVerificationState;
  if (anyInvalid) {
    overallState = 'invalid';
  } else if (cryptographicallyVerified) {
    overallState = 'verified';
  } else if (
    hasUnknownSchemeOnly ||
    schemes.v2 === 'unsupported' ||
    schemes.v3 === 'unsupported'
  ) {
    overallState = 'scheme_unsupported';
  } else if (schemes.v1 === 'present_unverified') {
    overallState = 'parsed_unverified';
  } else {
    overallState = 'unsigned';
  }

  const uniqueCertHashes = new Set(signers.map((s) => s.certificateSha256).filter(Boolean));
  const hasMultipleSigners = uniqueCertHashes.size > 1;
  const hasSignerRotationLineage = signers.some((s) => s.hasProofOfRotation);

  return {
    hasSigningBlock,
    schemes,
    cryptographicallyVerified,
    overallState,
    hasMultipleSigners,
    hasSignerRotationLineage,
    verifiedSchemes,
    signers,
    ...(v1ManifestCheck ? { v1ManifestCheck } : {}),
    errors,
    notes,
  };
}
