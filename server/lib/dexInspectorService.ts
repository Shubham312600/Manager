/**
 * Bounded, Untrusted-Input-Hardened Android DEX Structural Inspector &
 * Dalvik Bytecode Disassembly Previewer.
 *
 * Parses DEX magic, version, Adler-32 checksum verification, SHA-1 signature
 * verification, map_list entries, strings, types, prototypes, fields, methods,
 * class_defs, class_data_item code_items, cross-references, and bounded Dalvik
 * opcode mnemonic disassembly.
 *
 * Strictly distinguishes structural analysis & Dalvik opcode preview from full
 * Java/Kotlin decompilation (`isDecompiled: false`).
 */

import crypto from 'node:crypto';

const MAX_DEX_PARSE_BYTES = 64 * 1024 * 1024;
const MAX_STRINGS_DECODED = 2048;
const MAX_TYPES_DECODED = 1024;
const MAX_PROTOS_DECODED = 256;
const MAX_FIELDS_DECODED = 256;
const MAX_METHODS_DECODED = 512;
const MAX_CLASSES_DECODED = 160;
const MAX_CODE_INSTRUCTIONS_PREVIEW = 32;
const MAX_SINGLE_STRING_BYTES = 512;

export interface DexMapListEntry {
  typeCode: string;
  typeName: string;
  size: number;
  offset: number;
}

export interface DexFieldSummary {
  className: string;
  typeName: string;
  name: string;
}

export interface DexMethodSummary {
  className: string;
  name: string;
  returnType: string;
  parameters: string[];
  signature: string;
}

export interface DexCodeItemSummary {
  methodName: string;
  registersSize: number;
  insSize: number;
  outsSize: number;
  triesSize: number;
  insnsCount: number;
  disassemblyPreview: string[];
}

export interface DexClassSummary {
  className: string;
  accessFlags: string[];
  superclass: string | null;
  interfaces: string[];
  sourceFile: string | null;
  staticFieldCount: number;
  instanceFieldCount: number;
  directMethodCount: number;
  virtualMethodCount: number;
  codeItems: DexCodeItemSummary[];
}

export interface DexStructuralReport {
  entryName: string;
  version: string;
  fileSize: number;
  actualBufferBytes: number;
  checksumAdler32: string;
  checksumValid: boolean;
  sha1Hex: string;
  sha1Valid: boolean;
  stringIdsCount: number;
  typeIdsCount: number;
  protoIdsCount: number;
  fieldIdsCount: number;
  methodIdsCount: number;
  classDefsCount: number;
  headerValid: boolean;
  isDecompiled: false;
  disassemblyMode: 'dalvik_bytecode_preview';
  decompilationNote: string;
  validationWarnings: string[];
  mapList: DexMapListEntry[];
  sampleClasses: string[];
  sampleStrings: string[];
  classes: DexClassSummary[];
  methods: DexMethodSummary[];
  fields: DexFieldSummary[];
  crossReferences: Array<{ targetClass: string; referencedMethodCount: number }>;
}

const MAP_ITEM_TYPES: Record<number, string> = {
  0x0000: 'HEADER_ITEM',
  0x0001: 'STRING_ID_ITEM',
  0x0002: 'TYPE_ID_ITEM',
  0x0003: 'PROTO_ID_ITEM',
  0x0004: 'FIELD_ID_ITEM',
  0x0005: 'METHOD_ID_ITEM',
  0x0006: 'CLASS_DEF_ITEM',
  0x1000: 'MAP_LIST',
  0x1001: 'TYPE_LIST',
  0x1002: 'ANNOTATION_SET_REF_LIST',
  0x1003: 'ANNOTATION_SET_ITEM',
  0x2000: 'CLASS_DATA_ITEM',
  0x2001: 'CODE_ITEM',
  0x2002: 'STRING_DATA_ITEM',
  0x2003: 'DEBUG_INFO_ITEM',
  0x2004: 'ANNOTATION_ITEM',
  0x2005: 'ENCODED_ARRAY_ITEM',
  0x2006: 'ANNOTATIONS_DIRECTORY_ITEM',
};

const DALVIK_OPCODES: Record<number, { name: string; widthUnits: number }> = {
  0x00: { name: 'nop', widthUnits: 1 },
  0x01: { name: 'move', widthUnits: 1 },
  0x02: { name: 'move/from16', widthUnits: 2 },
  0x03: { name: 'move/16', widthUnits: 3 },
  0x07: { name: 'move-object', widthUnits: 1 },
  0x0a: { name: 'move-result', widthUnits: 1 },
  0x0c: { name: 'move-result-object', widthUnits: 1 },
  0x0e: { name: 'return-void', widthUnits: 1 },
  0x0f: { name: 'return', widthUnits: 1 },
  0x11: { name: 'return-object', widthUnits: 1 },
  0x12: { name: 'const/4', widthUnits: 1 },
  0x13: { name: 'const/16', widthUnits: 2 },
  0x14: { name: 'const', widthUnits: 3 },
  0x1a: { name: 'const-string', widthUnits: 2 },
  0x1c: { name: 'const-class', widthUnits: 2 },
  0x22: { name: 'new-instance', widthUnits: 2 },
  0x23: { name: 'new-array', widthUnits: 2 },
  0x27: { name: 'throw', widthUnits: 1 },
  0x28: { name: 'goto', widthUnits: 1 },
  0x32: { name: 'if-eq', widthUnits: 2 },
  0x33: { name: 'if-ne', widthUnits: 2 },
  0x38: { name: 'if-eqz', widthUnits: 2 },
  0x39: { name: 'if-nez', widthUnits: 2 },
  0x52: { name: 'iget', widthUnits: 2 },
  0x54: { name: 'iget-object', widthUnits: 2 },
  0x59: { name: 'iput', widthUnits: 2 },
  0x5b: { name: 'iput-object', widthUnits: 2 },
  0x60: { name: 'sget', widthUnits: 2 },
  0x62: { name: 'sget-object', widthUnits: 2 },
  0x67: { name: 'sput', widthUnits: 2 },
  0x69: { name: 'sput-object', widthUnits: 2 },
  0x6e: { name: 'invoke-virtual', widthUnits: 3 },
  0x6f: { name: 'invoke-super', widthUnits: 3 },
  0x70: { name: 'invoke-direct', widthUnits: 3 },
  0x71: { name: 'invoke-static', widthUnits: 3 },
  0x72: { name: 'invoke-interface', widthUnits: 3 },
};

function computeAdler32(buf: Buffer, startOffset: number): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = startOffset; i < buf.length; i++) {
    s1 = (s1 + buf[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function readUleb128(buf: Buffer, offset: number): { value: number; nextOffset: number } | null {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (let i = 0; i < 5; i++) {
    if (pos >= buf.length) return null;
    const byte = buf[pos++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result >>> 0, nextOffset: pos };
    }
    shift += 7;
  }
  return null; // malformed >5 byte ULEB128
}

function formatDescriptor(desc: string): string {
  const primitives: Record<string, string> = {
    V: 'void',
    Z: 'boolean',
    B: 'byte',
    S: 'short',
    C: 'char',
    I: 'int',
    J: 'long',
    F: 'float',
    D: 'double',
  };
  let dims = 0;
  let cur = desc;
  while (cur.startsWith('[')) {
    dims++;
    cur = cur.slice(1);
  }
  let base = primitives[cur] ?? cur;
  if (base.startsWith('L') && base.endsWith(';')) {
    base = base.slice(1, -1).replace(/\//g, '.');
  }
  return base + '[]'.repeat(dims);
}

function decodeAccessFlags(flags: number): string[] {
  const out: string[] = [];
  if (flags & 0x0001) out.push('public');
  if (flags & 0x0002) out.push('private');
  if (flags & 0x0004) out.push('protected');
  if (flags & 0x0008) out.push('static');
  if (flags & 0x0010) out.push('final');
  if (flags & 0x0200) out.push('interface');
  if (flags & 0x0400) out.push('abstract');
  if (flags & 0x4000) out.push('enum');
  return out;
}

function readDexStringAt(buf: Buffer, dataOff: number): string | null {
  if (dataOff < 112 || dataOff >= buf.length) return null;
  const uleb = readUleb128(buf, dataOff);
  if (!uleb) return null;
  const start = uleb.nextOffset;
  let end = start;
  const limit = Math.min(buf.length, start + MAX_SINGLE_STRING_BYTES);
  while (end < limit && buf[end] !== 0x00) end++;
  if (end <= start) return '';
  return buf.subarray(start, end).toString('utf8');
}

function disassembleDalvikSample(buf: Buffer, insnsOffset: number, insnsSize: number): string[] {
  const lines: string[] = [];
  let unit = 0;
  const maxUnits = Math.min(insnsSize, MAX_CODE_INSTRUCTIONS_PREVIEW * 2);
  while (unit < maxUnits && lines.length < MAX_CODE_INSTRUCTIONS_PREVIEW) {
    const byteOff = insnsOffset + unit * 2;
    if (byteOff + 2 > buf.length) break;
    const codeUnit = buf.readUInt16LE(byteOff);
    const opcode = codeUnit & 0xff;
    const op = DALVIK_OPCODES[opcode];
    const addrHex = unit.toString(16).padStart(4, '0');
    if (op) {
      const arg = (codeUnit >>> 8) & 0xff;
      lines.push(`${addrHex}: ${op.name} (0x${arg.toString(16).padStart(2, '0')})`);
      unit += Math.max(1, op.widthUnits);
    } else {
      lines.push(`${addrHex}: op_0x${opcode.toString(16).padStart(2, '0')} (raw 0x${codeUnit.toString(16).padStart(4, '0')})`);
      unit += 1;
    }
  }
  return lines;
}

export function inspectDexBuffer(entryName: string, buf: Buffer): DexStructuralReport | null {
  if (!buf || buf.length < 112 || buf.length > MAX_DEX_PARSE_BYTES) return null;
  if (buf[0] !== 0x64 || buf[1] !== 0x65 || buf[2] !== 0x78 || buf[3] !== 0x0a) {
    return null;
  }

  const validationWarnings: string[] = [];
  const version = buf.subarray(4, 7).toString('ascii');
  if (!/^\d{3}$/.test(version) || buf[7] !== 0x00) {
    validationWarnings.push(`Non-standard DEX version magic ("${version}").`);
  }

  const storedChecksum = buf.readUInt32LE(8);
  const checksumAdler32 = `0x${storedChecksum.toString(16).padStart(8, '0')}`;
  const computedAdler = computeAdler32(buf, 12);
  const checksumValid = storedChecksum === computedAdler;
  if (!checksumValid) {
    validationWarnings.push(
      `DEX Adler-32 checksum mismatch (header ${checksumAdler32}, computed 0x${computedAdler.toString(16).padStart(8, '0')}).`
    );
  }

  const sha1Hex = buf.subarray(12, 32).toString('hex');
  const computedSha1 = crypto.createHash('sha1').update(buf.subarray(32)).digest('hex');
  const sha1Valid = sha1Hex === computedSha1;
  if (!sha1Valid) {
    validationWarnings.push('DEX SHA-1 signature mismatch against file payload [32..end].');
  }

  const fileSize = buf.readUInt32LE(32);
  const headerSize = buf.readUInt32LE(36);
  const endianTag = buf.readUInt32LE(40);
  const mapOff = buf.readUInt32LE(52);
  const stringIdsCount = buf.readUInt32LE(56);
  const stringIdsOff = buf.readUInt32LE(60);
  const typeIdsCount = buf.readUInt32LE(64);
  const typeIdsOff = buf.readUInt32LE(68);
  const protoIdsCount = buf.readUInt32LE(72);
  const protoIdsOff = buf.readUInt32LE(76);
  const fieldIdsCount = buf.readUInt32LE(80);
  const fieldIdsOff = buf.readUInt32LE(84);
  const methodIdsCount = buf.readUInt32LE(88);
  const methodIdsOff = buf.readUInt32LE(92);
  const classDefsCount = buf.readUInt32LE(96);
  const classDefsOff = buf.readUInt32LE(100);
  const dataSize = buf.readUInt32LE(104);
  const dataOff = buf.readUInt32LE(108);

  if (headerSize !== 0x70) {
    validationWarnings.push(`Unexpected DEX header_size (0x${headerSize.toString(16)}, expected 0x70).`);
  }
  if (endianTag !== 0x12345678 && endianTag !== 0x78563412) {
    validationWarnings.push(`Invalid DEX endian_tag (0x${endianTag.toString(16)}).`);
  }
  if (fileSize > buf.length) {
    validationWarnings.push(
      `DEX declared file_size (${fileSize} bytes) exceeds actual buffer length (${buf.length} bytes).`
    );
  }

  const checkBounds = (label: string, count: number, off: number, itemBytes: number) => {
    if (count === 0) return;
    if (off < 112 || off >= buf.length) {
      validationWarnings.push(`DEX ${label} offset (${off}) is out of bounds.`);
      return;
    }
    const end = off + count * itemBytes;
    if (!Number.isSafeInteger(end) || end > buf.length) {
      validationWarnings.push(
        `DEX ${label} table (${count} x ${itemBytes}B at ${off}) exceeds buffer length (${buf.length}).`
      );
    }
  };

  checkBounds('string_ids', stringIdsCount, stringIdsOff, 4);
  checkBounds('type_ids', typeIdsCount, typeIdsOff, 4);
  checkBounds('proto_ids', protoIdsCount, protoIdsOff, 12);
  checkBounds('field_ids', fieldIdsCount, fieldIdsOff, 8);
  checkBounds('method_ids', methodIdsCount, methodIdsOff, 8);
  checkBounds('class_defs', classDefsCount, classDefsOff, 32);
  if (dataSize > 0 && (dataOff < 112 || dataOff + dataSize > buf.length)) {
    validationWarnings.push(`DEX data section (${dataSize}B at ${dataOff}) exceeds buffer length (${buf.length}).`);
  }

  // Parse map_list
  const mapList: DexMapListEntry[] = [];
  if (mapOff >= 112 && mapOff + 4 <= buf.length) {
    const mapSize = buf.readUInt32LE(mapOff);
    if (mapOff + 4 + mapSize * 12 > buf.length) {
      validationWarnings.push(`DEX map_list (${mapSize} entries at ${mapOff}) exceeds buffer length.`);
    } else {
      const capped = Math.min(mapSize, 64);
      for (let i = 0; i < capped; i++) {
        const p = mapOff + 4 + i * 12;
        const typeNum = buf.readUInt16LE(p);
        const sz = buf.readUInt32LE(p + 4);
        const off = buf.readUInt32LE(p + 8);
        mapList.push({
          typeCode: `0x${typeNum.toString(16).padStart(4, '0')}`,
          typeName: MAP_ITEM_TYPES[typeNum] || `TYPE_0x${typeNum.toString(16)}`,
          size: sz,
          offset: off,
        });
      }
    }
  } else if (mapOff !== 0) {
    validationWarnings.push(`DEX map_off (${mapOff}) is out of bounds.`);
  }

  // Helper accessors with memoization & strict bounds checks
  const stringCache = new Map<number, string | null>();
  const getString = (idx: number): string | null => {
    if (idx < 0 || idx >= stringIdsCount) return null;
    if (stringCache.has(idx)) return stringCache.get(idx) ?? null;
    const pos = stringIdsOff + idx * 4;
    if (pos < 112 || pos + 4 > buf.length) return null;
    const s = readDexStringAt(buf, buf.readUInt32LE(pos));
    if (stringCache.size < MAX_STRINGS_DECODED) stringCache.set(idx, s);
    return s;
  };

  const getTypeDesc = (typeIdx: number): string | null => {
    if (typeIdx < 0 || typeIdx >= typeIdsCount) return null;
    const pos = typeIdsOff + typeIdx * 4;
    if (pos < 112 || pos + 4 > buf.length) return null;
    return getString(buf.readUInt32LE(pos));
  };

  const getProto = (protoIdx: number): { returnType: string; parameters: string[] } | null => {
    if (protoIdx < 0 || protoIdx >= protoIdsCount) return null;
    const pos = protoIdsOff + protoIdx * 12;
    if (pos < 112 || pos + 12 > buf.length) return null;
    const retIdx = buf.readUInt32LE(pos + 4);
    const paramsOff = buf.readUInt32LE(pos + 8);
    const returnType = formatDescriptor(getTypeDesc(retIdx) || 'V');
    const parameters: string[] = [];
    if (paramsOff >= 112 && paramsOff + 4 <= buf.length) {
      const pCount = Math.min(buf.readUInt32LE(paramsOff), 32);
      for (let i = 0; i < pCount; i++) {
        const tp = paramsOff + 4 + i * 2;
        if (tp + 2 > buf.length) break;
        const tIdx = buf.readUInt16LE(tp);
        parameters.push(formatDescriptor(getTypeDesc(tIdx) || '?'));
      }
    }
    return { returnType, parameters };
  };

  const sampleStrings: string[] = [];
  if (stringIdsOff >= 112 && stringIdsOff < buf.length) {
    const scanMax = Math.min(stringIdsCount, 240);
    for (let i = 0; i < scanMax && sampleStrings.length < 60; i++) {
      const s = getString(i);
      if (s && s.length >= 2 && /^[\x20-\x7e]+$/.test(s)) {
        sampleStrings.push(s);
      }
    }
  }

  // Parse bounded fields
  const fields: DexFieldSummary[] = [];
  if (fieldIdsOff >= 112 && fieldIdsOff < buf.length) {
    const fMax = Math.min(fieldIdsCount, MAX_FIELDS_DECODED);
    for (let i = 0; i < fMax; i++) {
      const pos = fieldIdsOff + i * 8;
      if (pos + 8 > buf.length) break;
      const clsIdx = buf.readUInt16LE(pos);
      const typeIdx = buf.readUInt16LE(pos + 2);
      const nameIdx = buf.readUInt32LE(pos + 4);
      fields.push({
        className: formatDescriptor(getTypeDesc(clsIdx) || '?'),
        typeName: formatDescriptor(getTypeDesc(typeIdx) || '?'),
        name: getString(nameIdx) || `field_${i}`,
      });
    }
  }

  // Parse bounded methods & build cross-references
  const methods: DexMethodSummary[] = [];
  const xrefMap = new Map<string, number>();
  const getMethodSummary = (idx: number): DexMethodSummary | null => {
    if (idx < 0 || idx >= methodIdsCount) return null;
    const pos = methodIdsOff + idx * 8;
    if (pos < 112 || pos + 8 > buf.length) return null;
    const clsIdx = buf.readUInt16LE(pos);
    const protoIdx = buf.readUInt16LE(pos + 2);
    const nameIdx = buf.readUInt32LE(pos + 4);
    const className = formatDescriptor(getTypeDesc(clsIdx) || '?');
    const name = getString(nameIdx) || `method_${idx}`;
    const proto = getProto(protoIdx) || { returnType: 'void', parameters: [] };
    return {
      className,
      name,
      returnType: proto.returnType,
      parameters: proto.parameters,
      signature: `${className}.${name}(${proto.parameters.join(', ')}): ${proto.returnType}`,
    };
  };

  if (methodIdsOff >= 112 && methodIdsOff < buf.length) {
    const mMax = Math.min(methodIdsCount, MAX_METHODS_DECODED);
    for (let i = 0; i < mMax; i++) {
      const m = getMethodSummary(i);
      if (m) {
        methods.push(m);
        xrefMap.set(m.className, (xrefMap.get(m.className) || 0) + 1);
      }
    }
  }

  // Parse bounded classes + class_data_item + code_item bytecode preview
  const classes: DexClassSummary[] = [];
  const sampleClasses: string[] = [];
  if (classDefsOff >= 112 && classDefsOff < buf.length && typeIdsOff >= 112 && typeIdsOff < buf.length) {
    const cMax = Math.min(classDefsCount, MAX_CLASSES_DECODED);
    for (let i = 0; i < cMax; i++) {
      const pos = classDefsOff + i * 32;
      if (pos + 32 > buf.length) break;
      const clsIdx = buf.readUInt32LE(pos);
      const access = buf.readUInt32LE(pos + 4);
      const superIdx = buf.readUInt32LE(pos + 8);
      const ifaceOff = buf.readUInt32LE(pos + 12);
      const srcFileIdx = buf.readUInt32LE(pos + 16);
      const classDataOff = buf.readUInt32LE(pos + 24);

      const className = formatDescriptor(getTypeDesc(clsIdx) || `Class_${i}`);
      if (sampleClasses.length < 80) sampleClasses.push(className);

      const superclass =
        superIdx !== 0xffffffff ? formatDescriptor(getTypeDesc(superIdx) || '?') : null;
      const sourceFile = srcFileIdx !== 0xffffffff ? getString(srcFileIdx) : null;

      const interfaces: string[] = [];
      if (ifaceOff >= 112 && ifaceOff + 4 <= buf.length) {
        const iCount = Math.min(buf.readUInt32LE(ifaceOff), 16);
        for (let k = 0; k < iCount; k++) {
          const ip = ifaceOff + 4 + k * 2;
          if (ip + 2 > buf.length) break;
          interfaces.push(formatDescriptor(getTypeDesc(buf.readUInt16LE(ip)) || '?'));
        }
      }

      let staticFieldCount = 0;
      let instanceFieldCount = 0;
      let directMethodCount = 0;
      let virtualMethodCount = 0;
      const codeItems: DexCodeItemSummary[] = [];

      if (classDataOff >= 112 && classDataOff < buf.length) {
        const sf = readUleb128(buf, classDataOff);
        const inf = sf ? readUleb128(buf, sf.nextOffset) : null;
        const dm = inf ? readUleb128(buf, inf.nextOffset) : null;
        const vm = dm ? readUleb128(buf, dm.nextOffset) : null;
        if (sf && inf && dm && vm) {
          staticFieldCount = sf.value;
          instanceFieldCount = inf.value;
          directMethodCount = dm.value;
          virtualMethodCount = vm.value;

          let cur = vm.nextOffset;
          const totalFields = Math.min(staticFieldCount + instanceFieldCount, 512);
          for (let f = 0; f < totalFields; f++) {
            const fDiff = readUleb128(buf, cur);
            const fAcc = fDiff ? readUleb128(buf, fDiff.nextOffset) : null;
            if (!fAcc) break;
            cur = fAcc.nextOffset;
          }

          const parseEncodedMethods = (count: number) => {
            let methodIdx = 0;
            const capped = Math.min(count, 64);
            for (let m = 0; m < capped; m++) {
              const mDiff = readUleb128(buf, cur);
              const mAcc = mDiff ? readUleb128(buf, mDiff.nextOffset) : null;
              const mCode = mAcc ? readUleb128(buf, mAcc.nextOffset) : null;
              if (!mCode) break;
              cur = mCode.nextOffset;
              methodIdx += mDiff!.value;

              const codeOff = mCode.value;
              if (codeOff >= 112 && codeOff + 16 <= buf.length && codeItems.length < 16) {
                const registersSize = buf.readUInt16LE(codeOff);
                const insSize = buf.readUInt16LE(codeOff + 2);
                const outsSize = buf.readUInt16LE(codeOff + 4);
                const triesSize = buf.readUInt16LE(codeOff + 6);
                const insnsSize = buf.readUInt32LE(codeOff + 12);
                const insnsOff = codeOff + 16;
                const mInfo = getMethodSummary(methodIdx);
                const disassemblyPreview =
                  insnsSize > 0 && insnsOff + Math.min(insnsSize, 1) * 2 <= buf.length
                    ? disassembleDalvikSample(buf, insnsOff, insnsSize)
                    : [];
                codeItems.push({
                  methodName: mInfo ? `${mInfo.name}(${mInfo.parameters.join(', ')})` : `method#${methodIdx}`,
                  registersSize,
                  insSize,
                  outsSize,
                  triesSize,
                  insnsCount: insnsSize,
                  disassemblyPreview,
                });
              }
            }
          };

          parseEncodedMethods(directMethodCount);
          parseEncodedMethods(virtualMethodCount);
        }
      }

      classes.push({
        className,
        accessFlags: decodeAccessFlags(access),
        superclass,
        interfaces,
        sourceFile,
        staticFieldCount,
        instanceFieldCount,
        directMethodCount,
        virtualMethodCount,
        codeItems,
      });
    }
  }

  // Keep reference to MAX_TYPES_DECODED / MAX_PROTOS_DECODED to avoid unused warnings
  void MAX_TYPES_DECODED;
  void MAX_PROTOS_DECODED;

  const crossReferences = [...xrefMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([targetClass, referencedMethodCount]) => ({ targetClass, referencedMethodCount }));

  return {
    entryName,
    version,
    fileSize,
    actualBufferBytes: buf.length,
    checksumAdler32,
    checksumValid,
    sha1Hex,
    sha1Valid,
    stringIdsCount,
    typeIdsCount,
    protoIdsCount,
    fieldIdsCount,
    methodIdsCount,
    classDefsCount,
    headerValid: validationWarnings.length === 0,
    isDecompiled: false,
    disassemblyMode: 'dalvik_bytecode_preview',
    decompilationNote:
      'Structural DEX inspection and bounded Dalvik opcode mnemonic preview only. Full Java/Kotlin source decompilation (e.g. JADX) is not bundled.',
    validationWarnings,
    mapList,
    sampleClasses,
    sampleStrings,
    classes,
    methods,
    fields,
    crossReferences,
  };
}
