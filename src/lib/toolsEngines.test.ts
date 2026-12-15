import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATEGORY_ORDER,
  evaluateToolAvailability,
  getMostUsedToolsFromPrefs,
  getRegistryCounts,
  normalizeToolboxPreferences,
  recordSearchQueryInPrefs,
  recordToolLaunchInPrefs,
  searchAndFilterTools,
  toggleToolFavoriteInPrefs,
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
} from './toolsRegistry';
import { DEFAULT_BATCH_RENAME_OPTIONS, planBatchRename } from './batchRenameEngine';
import {
  analyzeTextMetrics,
  computeLineDiff,
  convertTextCase,
  decodeBase64Utf8,
  decodeHtmlEntities,
  detectFileSignature,
  encodeBase64Utf8,
  encodeHtmlEntities,
  formatAndValidateXml,
  formatHexDump,
  formatOrMinifyJson,
  parseCsvRows,
  parseMarkdownSafe,
  removeDuplicateLines,
  serializeCsvRows,
  sortLines,
  testRegexPattern,
} from './textCodeToolsEngine';
import {
  generateQrMatrix,
  parseImageExifAndHeader,
  parseWavHeader,
  trimWavBuffer,
} from './exifAndMediaEngine';

test('Tool Registry has unique IDs, valid categories, and dynamic counts', () => {
  assert.ok(TOOL_REGISTRY.length >= 60, `Expected >=60 registered tools, got ${TOOL_REGISTRY.length}`);
  const ids = new Set<string>();
  for (const tool of TOOL_REGISTRY) {
    assert.ok(!ids.has(tool.id), `Duplicate tool ID: ${tool.id}`);
    ids.add(tool.id);
    assert.ok(TOOL_CATEGORIES[tool.category], `Unknown category for ${tool.id}: ${tool.category}`);
    assert.ok(tool.name.trim().length > 0);
    assert.ok(tool.shortDescription.trim().length > 0);
  }
  const counts = getRegistryCounts();
  assert.equal(counts.total, TOOL_REGISTRY.length);
  const sumByCat = Object.values(counts.byCategory).reduce((a, b) => a + b, 0);
  assert.equal(sumByCat, TOOL_REGISTRY.length);
});

test('Tool search, filtering, favorites, recent tracking, and honest availability states work accurately', () => {
  const prefs = normalizeToolboxPreferences(undefined);
  assert.deepEqual(prefs.categoryOrder, DEFAULT_CATEGORY_ORDER);
  const webEnv = { isNativeAndroid: false, hasBackendConnection: true };
  const androidEnv = { isNativeAndroid: true, hasBackendConnection: true };

  const apkMatches = searchAndFilterTools({ query: 'APK', prefs, env: webEnv });
  assert.ok(apkMatches.some((t) => t.id === 'apk_analyzer'));

  const shaMatches = searchAndFilterTools({ query: 'SHA256', prefs, env: webEnv });
  assert.ok(shaMatches.some((t) => t.id === 'checksum_generator'));

  const jsonMatches = searchAndFilterTools({ query: 'JSON', prefs, env: webEnv });
  assert.ok(jsonMatches.some((t) => t.id === 'json_tools'));

  // Android-only tool reports honest availability on web vs native Android
  const appMgr = TOOL_REGISTRY.find((t) => t.id === 'installed_apps')!;
  assert.equal(evaluateToolAvailability(appMgr, webEnv).state, 'unsupported');
  assert.equal(evaluateToolAvailability(appMgr, androidEnv).state, 'device_test_required');

  // Partially supported tools report honest 'partially_supported' state instead of 'implemented'
  const apkSig = TOOL_REGISTRY.find((t) => t.id === 'apk_signature')!;
  assert.equal(evaluateToolAvailability(apkSig, webEnv).state, 'partially_supported');
  const protocols = TOOL_REGISTRY.find((t) => t.id === 'ftp_sftp_smb')!;
  assert.equal(evaluateToolAvailability(protocols, webEnv).state, 'partially_supported');
  const partialMatches = searchAndFilterTools({ query: '', statusFilter: 'partially_supported', prefs, env: webEnv });
  assert.ok(partialMatches.some((t) => t.id === 'apk_signature'));
  assert.ok(partialMatches.some((t) => t.id === 'archive_extended_codecs'));

  // PDF Studio category, File Version History, and Part 5 tools are registered and searchable
  assert.ok(TOOL_CATEGORIES.pdf);
  const pdfMatches = searchAndFilterTools({ query: 'PDF', category: 'pdf', prefs, env: webEnv });
  assert.ok(pdfMatches.length >= 5);
  assert.ok(TOOL_REGISTRY.some((t) => t.id === 'file_version_history'));
  assert.ok(TOOL_REGISTRY.some((t) => t.id === 'file_safety_check'));
  assert.ok(TOOL_REGISTRY.some((t) => t.id === 'device_system_info'));
  assert.ok(TOOL_REGISTRY.some((t) => t.id === 'backup_verifier'));

  // Favorites, recents, most-used, and recent search queries
  const favToggled = toggleToolFavoriteInPrefs(prefs, 'json_tools');
  assert.ok(favToggled.favorites.includes('json_tools'));
  const unfav = toggleToolFavoriteInPrefs(favToggled, 'json_tools');
  assert.ok(!unfav.favorites.includes('json_tools'));

  let launched = recordToolLaunchInPrefs(prefs, 'apk_analyzer', 1000);
  launched = recordToolLaunchInPrefs(launched, 'checksum_generator', 2000);
  launched = recordToolLaunchInPrefs(launched, 'apk_analyzer', 3000);
  assert.equal(launched.recentUsage[0].toolId, 'apk_analyzer');
  assert.equal(launched.recentUsage[0].launchCount, 2);

  const mostUsed = getMostUsedToolsFromPrefs(launched, 2);
  assert.equal(mostUsed[0].tool.id, 'apk_analyzer');
  assert.equal(mostUsed[0].launchCount, 2);

  const searched = recordSearchQueryInPrefs(launched, 'encrypt');
  assert.equal(searched.recentSearches[0], 'encrypt');
});

test('Batch Rename Engine handles prefix/suffix, regex, numbering, extension preservation, and collisions', () => {
  const plan = planBatchRename(
    [
      { path: 'docs/Report 1.pdf', name: 'Report 1.pdf', isDirectory: false },
      { path: 'docs/Report 2.pdf', name: 'Report 2.pdf', isDirectory: false },
    ],
    {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      prefix: '2026_',
      findText: '\\s+',
      replaceText: '_',
      useRegex: true,
      numberingEnabled: true,
      startNumber: 1,
      numberPadding: 2,
      numberPosition: 'suffix',
      caseTransform: 'lower',
    }
  );
  assert.equal(plan.conflictCount, 0);
  assert.equal(plan.items[0].newName, '2026_report_1_01.pdf');
  assert.equal(plan.items[1].newName, '2026_report_2_02.pdf');

  // Collision detection
  const colliding = planBatchRename(
    [
      { path: 'a.txt', name: 'a.txt', isDirectory: false },
      { path: 'b.txt', name: 'b.txt', isDirectory: false },
    ],
    { ...DEFAULT_BATCH_RENAME_OPTIONS, findText: '[ab]', replaceText: 'same', useRegex: true }
  );
  assert.equal(colliding.conflictCount, 2);
});

test('Text & Code Tools Engine formats JSON/XML, parses CSV/Markdown safely, tests regex, encodes UTF-8, diffs, and detects magic bytes', () => {
  const j = formatOrMinifyJson('{"a":1,"b":[2,3]}', 'format');
  assert.equal(j.ok, true);
  assert.equal(j.stats?.keys, 2);
  assert.equal(formatOrMinifyJson('{bad', 'format').ok, false);

  const xml = formatAndValidateXml('<root><item id="1">Hello</item></root>');
  assert.equal(xml.ok, true);
  assert.equal(xml.tagCount, 2);
  assert.equal(formatAndValidateXml('<root><unclosed></root>').ok, false);

  const csv = parseCsvRows('Name,Note\n"Alice, A","Line 1"\nBob,Plain');
  assert.equal(csv[1][0], 'Alice, A');
  assert.ok(serializeCsvRows(csv).includes('"Alice, A"'));

  const md = parseMarkdownSafe('# Title\n- item 1\n- item 2\n> quote');
  assert.equal(md[0].type, 'heading');
  assert.equal(md[1].type, 'list');
  assert.equal(md[2].type, 'quote');

  const rx = testRegexPattern('\\d+', 'g', 'v1.6.0 build 13');
  assert.equal(rx.ok, true);
  assert.equal(rx.matches.length, 4);

  const b64 = encodeBase64Utf8('Hello Manager 🔐');
  assert.equal(decodeBase64Utf8(b64), 'Hello Manager 🔐');
  assert.equal(decodeHtmlEntities(encodeHtmlEntities('<script>&"test"</script>')), '<script>&"test"</script>');

  const metrics = analyzeTextMetrics('one two\nthree four');
  assert.equal(metrics.words, 4);
  assert.equal(metrics.lines, 2);
  assert.equal(sortLines('b\na\nc', 'asc'), 'a\nb\nc');
  assert.equal(removeDuplicateLines('a\nb\na').removedCount, 1);
  assert.equal(convertTextCase('hello world', 'camel'), 'helloWorld');

  const diff = computeLineDiff('a\nb', 'a\nc');
  assert.ok(diff.rows.some((d) => d.type === 'removed' && d.text === 'b'));
  assert.ok(diff.rows.some((d) => d.type === 'added' && d.text === 'c'));

  // Magic bytes detection (PNG disguised as .jpg)
  const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const sig = detectFileSignature(pngMagic, 'fake.jpg');
  assert.equal(sig.mimeType, 'image/png');
  assert.equal(sig.extensionMismatch, true);

  const hex = formatHexDump(pngMagic, 0, 64);
  assert.equal(hex.length, 1);
  assert.ok(hex[0].hex.startsWith('89 50 4E 47'));
});

test('EXIF/WAV media engine parses PNG dimensions, trims PCM WAV losslessly, and generates offline QR matrices', () => {
  // Minimal valid PNG header with 320x240 IHDR
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(png.buffer);
  view.setUint32(16, 320, false);
  view.setUint32(20, 240, false);
  const imgReport = parseImageExifAndHeader(png);
  assert.equal(imgReport.format, 'PNG');
  assert.equal(imgReport.width, 320);
  assert.equal(imgReport.height, 240);

  // Build synthetic 1-second 8000 Hz mono 16-bit PCM WAV
  const pcmBytes = 8000 * 2;
  const wav = new Uint8Array(44 + pcmBytes);
  const wv = new DataView(wav.buffer);
  wav.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  wv.setUint32(4, 36 + pcmBytes, true);
  wav.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  wav.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
  wv.setUint32(16, 16, true);
  wv.setUint16(20, 1, true); // PCM
  wv.setUint16(22, 1, true); // mono
  wv.setUint32(24, 8000, true); // sampleRate
  wv.setUint32(28, 16000, true); // byteRate
  wv.setUint16(32, 2, true); // blockAlign
  wv.setUint16(34, 16, true); // bitsPerSample
  wav.set([0x64, 0x61, 0x74, 0x61], 36); // data
  wv.setUint32(40, pcmBytes, true);

  const wavInfo = parseWavHeader(wav);
  assert.ok(wavInfo);
  assert.equal(wavInfo.durationSec, 1);

  const trimmed = trimWavBuffer(wav, 0.25, 0.75);
  const trimmedInfo = parseWavHeader(trimmed);
  assert.ok(trimmedInfo);
  assert.equal(trimmedInfo.durationSec, 0.5);

  const qr = generateQrMatrix('http://192.168.1.50:8080/?token=abc123456');
  assert.ok(qr.size >= 21 && qr.size === qr.modules.length);
  assert.equal(qr.modules[0][0], true); // Top-left finder pattern corner
});
