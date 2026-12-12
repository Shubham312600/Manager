import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bitsToOctal,
  bitsToSymbolicRwx,
  DEFAULT_GROUP_OPTIONS,
  DEFAULT_OWNER_OPTIONS,
  formatMtDateTime,
  formatMtSizeCompact,
  formatMtSizeWithBytes,
  formatPosixDisplay,
  formatPosixSymbolic,
  mergeIdentityOptions,
  normalizeOctalModeString,
  parseMtDateTime,
  parseOctalMode,
} from './posixUtils';

test('parseOctalMode and formatPosixDisplay accurately represent special bits like 2770 (drwxrws---)', () => {
  const bits = parseOctalMode('2770', true);
  assert.equal(bits.ownerRead, true);
  assert.equal(bits.ownerWrite, true);
  assert.equal(bits.ownerExec, true);
  assert.equal(bits.groupRead, true);
  assert.equal(bits.groupWrite, true);
  assert.equal(bits.groupExec, true);
  assert.equal(bits.otherRead, false);
  assert.equal(bits.otherWrite, false);
  assert.equal(bits.otherExec, false);
  assert.equal(bits.setUid, false);
  assert.equal(bits.setGid, true);
  assert.equal(bits.sticky, false);

  assert.equal(bitsToOctal(bits), '2770');
  assert.equal(bitsToSymbolicRwx(bits), 'rwxrws---');
  assert.equal(formatPosixDisplay('2770', true), 'drwxrws---(2770)');
});

test('formatPosixSymbolic handles SetUID, SetGID, Sticky, and symbolic input strings cleanly', () => {
  assert.equal(formatPosixSymbolic('4755', false), '-rwsr-xr-x');
  assert.equal(formatPosixSymbolic('1777', true), 'drwxrwxrwt');
  assert.equal(formatPosixSymbolic('6600', false), '-rwS--S---');
  assert.equal(normalizeOctalModeString('drwxr-xr-x', true), '0755');
  assert.equal(normalizeOctalModeString(0o100644, false), '0644');
});

test('parseMtDateTime and formatMtDateTime round-trip cleanly and reject invalid dates', () => {
  const parsed = parseMtDateTime('2026-12-03 08:57:56');
  assert.equal(parsed.valid, true);
  assert.equal(formatMtDateTime(parsed.ms), '2026-12-03 08:57:56');

  assert.equal(parseMtDateTime('2026-02-30 10:00:00').valid, false);
  assert.equal(parseMtDateTime('2026-13-01 10:00:00').valid, false);
  assert.equal(parseMtDateTime('not a date').valid, false);
});

test('formatMtSizeWithBytes matches MT Manager compact size display', () => {
  assert.equal(formatMtSizeCompact(92752914), '88.46M');
  assert.equal(formatMtSizeWithBytes(92752914), '88.46M (92752914)');
  assert.equal(formatMtSizeWithBytes(0), '0B (0)');
});

test('mergeIdentityOptions puts current owner/group first without duplicates', () => {
  const owners = mergeIdentityOptions('u0_a42', 10042, DEFAULT_OWNER_OPTIONS);
  assert.equal(owners[0].id, 10042);
  assert.equal(owners[0].name, 'u0_a42');

  const groups = mergeIdentityOptions('media_rw', 1023, DEFAULT_GROUP_OPTIONS);
  assert.equal(groups.filter((g) => g.id === 1023).length, 1);
});
