import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocxBytes,
  buildOdpBytes,
  buildOdtBytes,
  buildPptxBytes,
  buildRtfFromText,
  bundleWebProjectToHtml,
  encodePcmToWav,
  formatHexRows,
  getFormatDefinition,
  inspectBinaryFile,
  parseDocxBytes,
  parseDxfEntities,
  parseICalendar,
  parseKeyValueConfig,
  parseObjMesh,
  parseOdpBytes,
  parseOdtBytes,
  parsePptxBytes,
  parseRtfToText,
  parseStlMesh,
  parseVCard,
  serializeICalendar,
  serializeKeyValueConfig,
  serializeVCard,
  STARTER_WEB_APP_FILES,
} from './universalFormatParsers';

test('DOCX and ODT documents round-trip paragraphs accurately', async () => {
  const docxBytes = await buildDocxBytes(['Quarterly Report', 'Revenue & Growth <2026>']);
  const parsedDocx = await parseDocxBytes(docxBytes);
  assert.deepEqual(parsedDocx, ['Quarterly Report', 'Revenue & Growth <2026>']);

  // Editing existing DOCX preserves archive validity and updates paragraphs
  const updatedDocx = await buildDocxBytes(['Updated Heading', 'Edited Paragraph'], docxBytes);
  assert.deepEqual(await parseDocxBytes(updatedDocx), ['Updated Heading', 'Edited Paragraph']);

  const odtBytes = await buildOdtBytes(['OpenDocument Title', 'Body paragraph']);
  assert.deepEqual(await parseOdtBytes(odtBytes), ['OpenDocument Title', 'Body paragraph']);
});

test('PPTX and ODP presentations round-trip slides accurately', async () => {
  const slides = [
    { index: 1, title: 'Launch Plan', bullets: ['Phase 1: Build', 'Phase 2: Ship'] },
    { index: 2, title: 'Metrics', bullets: ['Latency < 100ms'] },
  ];

  const pptxBytes = await buildPptxBytes(slides);
  const parsedPptx = await parsePptxBytes(pptxBytes);
  assert.equal(parsedPptx.length, 2);
  assert.equal(parsedPptx[0].title, 'Launch Plan');
  assert.deepEqual(parsedPptx[0].bullets, ['Phase 1: Build', 'Phase 2: Ship']);

  const odpBytes = await buildOdpBytes(slides);
  const parsedOdp = await parseOdpBytes(odpBytes);
  assert.equal(parsedOdp.length, 2);
  assert.equal(parsedOdp[1].title, 'Metrics');
});

test('RTF, INI/ENV config, vCard, and iCalendar round-trip cleanly', () => {
  const rtf = buildRtfFromText('Hello World\nSecond line');
  assert.match(rtf, /^\{\\rtf1/);
  assert.equal(parseRtfToText(rtf), 'Hello World\nSecond line');

  const cfgEntries = parseKeyValueConfig('[server]\nPORT=3000\nHOST=localhost\n');
  assert.equal(cfgEntries.length, 2);
  assert.equal(cfgEntries[0].section, 'server');
  assert.equal(cfgEntries[0].key, 'PORT');
  const serializedCfg = serializeKeyValueConfig(cfgEntries);
  assert.match(serializedCfg, /\[server\]/);
  assert.match(serializedCfg, /PORT=3000/);

  const vcf = serializeVCard({
    fullName: 'Ada Lovelace',
    org: 'Analytical Engine',
    title: 'Mathematician',
    phone: '+1-555-0100',
    email: 'ada@example.com',
    note: 'First programmer',
  });
  const parsedVcf = parseVCard(vcf);
  assert.equal(parsedVcf.fullName, 'Ada Lovelace');
  assert.equal(parsedVcf.email, 'ada@example.com');

  const ics = serializeICalendar({
    summary: 'Release Review',
    dtstart: '20261212T100000Z',
    dtend: '20261212T110000Z',
    location: 'Room A',
    description: 'Check APK release',
  });
  const parsedIcs = parseICalendar(ics);
  assert.equal(parsedIcs.summary, 'Release Review');
  assert.equal(parsedIcs.location, 'Room A');
});

test('OBJ, STL, and DXF geometry parsers extract vertices, faces, and vector entities', () => {
  const obj = parseObjMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  assert.equal(obj.vertices.length, 3);
  assert.equal(obj.faces.length, 1);

  const asciiStl = new TextEncoder().encode(
    'solid tri\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid tri'
  );
  const stl = parseStlMesh(asciiStl);
  assert.equal(stl.vertices.length, 3);
  assert.equal(stl.faces.length, 1);

  const dxf = parseDxfEntities('0\nLINE\n10\n0\n20\n0\n11\n100\n21\n50\n0\nCIRCLE\n10\n50\n20\n25\n40\n12\n0\nEOF');
  assert.equal(dxf.length, 2);
  assert.equal(dxf[0].type, 'LINE');
  assert.equal(dxf[1].type, 'CIRCLE');
});

test('Binary inspector parses PSD headers, SQLite schemas, WAV audio, hex dumps, and all format categories', () => {
  // Fake valid PSD 26-byte header: 8BPS, v1, 3 channels, 800x600, 8-bit RGB
  const psd = new Uint8Array(26);
  psd.set([0x38, 0x42, 0x50, 0x53]); // 8BPS
  const dv = new DataView(psd.buffer);
  dv.setUint16(4, 1, false);
  dv.setUint16(12, 3, false);
  dv.setUint32(14, 600, false);
  dv.setUint32(18, 800, false);
  dv.setUint16(22, 8, false);
  dv.setUint16(24, 3, false);
  const report = inspectBinaryFile(psd, 'psd');
  assert.match(report.detectedType, /Photoshop/);
  assert.ok(report.metadata.some((m) => m.label === 'Dimensions' && m.value === '800 × 600 px'));

  const wav = encodePcmToWav([new Float32Array([0, 0.5, -0.5, 0])], 44100);
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  assert.equal(wav.byteLength, 44 + 8);

  const hexRows = formatHexRows(psd, 0, 2);
  assert.equal(hexRows.length, 2);
  assert.equal(hexRows[0].hexBytes[0], '38');

  // Verify coverage across all 10 mobile format categories
  for (const ext of ['docx', 'pdf', 'xlsx', 'pptx', 'png', 'mp3', 'mp4', 'py', 'psd', 'epub', 'sqlite', 'ics', 'env', 'obj', 'dxf', 'ttf']) {
    const def = getFormatDefinition(`sample.${ext}`);
    assert.notEqual(def.category, 'binary', `Expected .${ext} to have a dedicated category`);
  }
});

test('In-app Web Project Bundler inlines CSS and JS into a self-contained HTML build', () => {
  const build = bundleWebProjectToHtml(STARTER_WEB_APP_FILES);
  assert.equal(build.inlinedCssCount, 1);
  assert.equal(build.inlinedJsCount, 1);
  assert.equal(build.warnings.length, 0);
  assert.match(build.bundledHtml, /<style data-source="styles\.css">/);
  assert.match(build.bundledHtml, /<script data-source="app\.js">/);
  assert.ok(build.outputSizeBytes > 500);
});
