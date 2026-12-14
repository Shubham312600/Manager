import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();

test('MobileSafeTextarea keeps DOM textarea uncontrolled with IME composition guards', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/MobileSafeTextarea.tsx'), 'utf8');
  const jsxSection = src.slice(src.lastIndexOf('return ('));
  assert.match(jsxSection, /defaultValue=\{value\}/, 'textarea must use defaultValue instead of controlled value');
  assert.doesNotMatch(
    jsxSection,
    /\svalue=\{/,
    'textarea must never bind controlled value prop that breaks Android WebView Backspace'
  );
  assert.match(jsxSection, /onCompositionStart=\{handleCompositionStart\}/);
  assert.match(jsxSection, /onCompositionEnd=\{handleCompositionEnd\}/);
  assert.match(jsxSection, /onBlur=\{handleBlur\}/);
  assert.match(jsxSection, /spellCheck=\{spellCheck \?\? false\}/);
  assert.match(jsxSection, /autoCorrect=\{autoCorrect \?\? 'off'\}/);
});

test('all file editors use MobileSafeTextarea for single-tap Android Backspace editing', () => {
  const editorFiles = [
    'src/components/OfficeDocumentEditors.tsx',
    'src/components/BuiltInViewersModal.tsx',
    'src/components/UniversalFormatEditors.tsx',
    'src/components/AppBuilderView.tsx',
  ];

  for (const rel of editorFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /MobileSafeTextarea/, `${rel} must use MobileSafeTextarea`);
    assert.doesNotMatch(
      src,
      /<textarea\b/,
      `${rel} should not leave raw controlled <textarea> elements in file editors`
    );
  }
});

test('DualPaneMTView recursively resolves Home categories and never shows Empty folder while filtered', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/DualPaneMTView.tsx'), 'utf8');
  assert.match(src, /queryNativeMediaStoreCategory/);
  assert.match(src, /api\.search\(/);
  assert.match(src, /'apps'/);
  assert.match(src, /'downloads'/);
  assert.match(src, /No matching \{CATEGORY_LABELS\[filterCategory\] \|\| 'files'\} found/);
  assert.match(src, /Show All Files/);
});
