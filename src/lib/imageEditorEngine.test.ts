import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCopyFilePath,
  computeAspectLockedSize,
  computeAutoEnhanceFromStats,
  computeCropRectForAspect,
  computeOutputDimensions,
  computeRotatedDimensions,
  createDefaultImageEditState,
  createEditHistory,
  FILTER_PRESETS,
  hasUnsavedImageEdits,
  mapClientPointToNormalizedImage,
  pushEditHistory,
  redoEditHistory,
  undoEditHistory,
} from './imageEditorEngine';

test('default image edit state starts clean and detects edits accurately', () => {
  const initial = createDefaultImageEditState();
  assert.equal(hasUnsavedImageEdits(initial), false);

  const edited = {
    ...initial,
    adjustments: { ...initial.adjustments, brightness: 118 },
  };
  assert.equal(hasUnsavedImageEdits(edited, initial), true);
  assert.equal(hasUnsavedImageEdits(edited, edited), false);
});

test('undo and redo edit history preserves snapshots cleanly and clears redo on new edit', () => {
  const s0 = createDefaultImageEditState();
  let hist = createEditHistory(s0);

  const s1 = { ...s0, rotation: 90 };
  hist = pushEditHistory(hist, s1);
  assert.equal(hist.past.length, 1);
  assert.equal(hist.present.rotation, 90);
  assert.equal(hist.future.length, 0);

  const s2 = { ...s1, flipH: true };
  hist = pushEditHistory(hist, s2);
  assert.equal(hist.past.length, 2);
  assert.equal(hist.present.flipH, true);

  hist = undoEditHistory(hist);
  assert.equal(hist.present.rotation, 90);
  assert.equal(hist.present.flipH, false);
  assert.equal(hist.future.length, 1);

  hist = redoEditHistory(hist);
  assert.equal(hist.present.flipH, true);
  assert.equal(hist.future.length, 0);

  hist = undoEditHistory(hist);
  const s3 = { ...hist.present, filter: 'vivid' as const };
  hist = pushEditHistory(hist, s3);
  assert.equal(hist.present.filter, 'vivid');
  assert.equal(hist.future.length, 0);
});

test('rotation, crop, and resize dimensions calculate accurately with aspect ratio lock', () => {
  assert.deepEqual(computeRotatedDimensions(1200, 800, 0), { width: 1200, height: 800 });
  assert.deepEqual(computeRotatedDimensions(1200, 800, 90), { width: 800, height: 1200 });
  assert.deepEqual(computeRotatedDimensions(1200, 800, 270), { width: 800, height: 1200 });

  const state = createDefaultImageEditState();
  state.rotation = 90;
  state.crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
  assert.deepEqual(computeOutputDimensions(1200, 800, state), { width: 400, height: 600 });

  const previewDims = computeOutputDimensions(4000, 3000, createDefaultImageEditState(), 1000);
  assert.deepEqual(previewDims, { width: 1000, height: 750 });

  assert.deepEqual(computeAspectLockedSize(1600, 800, 'width', 800), { width: 800, height: 400 });
  assert.deepEqual(computeAspectLockedSize(1600, 800, 'height', 250), { width: 500, height: 250 });
});

test('crop aspect presets stay bounded within normalized [0..1] image coordinates', () => {
  for (const preset of ['free', 'original', '1:1', '4:3', '16:9', '3:4', '9:16'] as const) {
    const rect = computeCropRectForAspect(preset, 1920, 1080);
    assert.ok(rect.x >= 0 && rect.x <= 1);
    assert.ok(rect.y >= 0 && rect.y <= 1);
    assert.ok(rect.w > 0 && rect.x + rect.w <= 1.0001);
    assert.ok(rect.h > 0 && rect.y + rect.h <= 1.0001);
  }
});

test('buildCopyFilePath defaults to safe non-overwriting copy paths and preserves directory', () => {
  assert.equal(buildCopyFilePath('Court/Challan/Step 2.jpg', 'jpeg'), 'Court/Challan/Step 2_edited.jpg');
  assert.equal(buildCopyFilePath('Court/Challan/Step 2.jpg', 'png'), 'Court/Challan/Step 2_edited.png');
  assert.equal(buildCopyFilePath('photo.png', 'webp', 'my_export'), 'my_export.webp');
  assert.equal(
    buildCopyFilePath('Folder/pic.jpg', 'jpeg', '../escape/custom.jpg'),
    'Folder/..escapecustom.jpg'
  );
});

test('coordinate mapping, filter presets, and non-AI auto enhance stats are deterministic', () => {
  const pt = mapClientPointToNormalizedImage(250, 150, {
    left: 100,
    top: 50,
    width: 300,
    height: 200,
  });
  assert.deepEqual(pt, { x: 0.5, y: 0.5 });

  assert.ok(FILTER_PRESETS.length >= 8);
  assert.ok(FILTER_PRESETS.some((p) => p.id === 'vivid'));
  assert.ok(FILTER_PRESETS.some((p) => p.id === 'document'));

  const darkStats = computeAutoEnhanceFromStats({ meanLuma: 70, stdLuma: 30, meanSaturation: 0.18 });
  assert.ok((darkStats.brightness || 100) > 105);
  assert.ok((darkStats.contrast || 100) >= 115);
  assert.ok((darkStats.shadows || 0) >= 10);
});
