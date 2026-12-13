# Z Manager — Universal Mobile File Editor & Smart Save System
## Google AI Studio / Coding Agent Implementation Prompt

## Goal
Build a complete, polished, mobile-first **Universal File Editor** for the existing Android app **Z Manager**. Extend the current photo editor into a file-type-aware editing system. Use the supplied photo-editor View and Edit & Draw screens as the design and workflow reference.

This is an implementation task, not a static UI mockup. Inspect the existing project, preserve its architecture and working features, and implement real editing, saving, recovery, and error handling. Do not create decorative buttons or claim unsupported capabilities.

## 1. Core user workflow
1. User selects a file in Z Manager.
2. Z Manager detects its real format using MIME type, extension fallback, and safe signature inspection when needed.
3. User taps **Edit** and the correct format-specific editor opens.
4. User edits and previews the result.
5. User taps **Save** and chooses one of two save methods:
   - **Save as New Copy** — keep the original unchanged and create a separate edited file.
   - **Replace Original & Move Original to Trash** — move the original into Z Manager Trash, then put the edited file in the original location with the original filename.
6. Z Manager verifies the result and reports success only after the operation has actually completed.

If a format cannot be fully edited, clearly identify whether it supports viewing, annotation, extraction, conversion, or only partial editing. Never present a viewer as a full editor.

## 2. Design system — consistent with the photo editor
Use the supplied Z Manager photo editor screenshots as the visual reference:
- Premium dark navy/black workspace.
- Indigo, violet, and purple accent gradients.
- Rounded panels, subtle borders, restrained glow and shadows.
- Clear white/light-gray typography and consistent icons.
- Responsive touch-friendly layouts for Android phones.
- Contextual toolbars, tabs, expandable sections, and bottom sheets instead of overcrowded screens.

Create a reusable editor shell with a top bar (Back, filename, file type, Save, overflow), a preview/editing workspace, file-specific toolbars, properties panel, undo/redo where supported, unsaved-changes indicator, and relevant file information (dimensions, pages, sheets, slides, duration, encoding, etc.). Do not force every format into the photo-editor layout; create a suitable workspace for each type while maintaining one coherent Z Manager visual identity.

## 3. File detection and capability registry
Create reliable file detection and routing. Do not trust extensions alone. Handle unknown, mismatched, encrypted, password-protected, corrupted, and unsupported files gracefully.

Maintain a capability registry for each format with explicit support flags for **View, Annotate, Edit, Create, Convert, Export**. Only display tools that the current format and installed engine genuinely support. Offer Open With or a clearly labeled View Only/Convert route where full editing is unavailable.

## 4. Editors and format coverage
Implement in phases. Use real parsers, editing engines, and encoders. Never convert a file by merely changing its extension.

### A. Image editor
Formats, where supported: JPG, JPEG, PNG, WebP, GIF, BMP, TIFF/TIF, HEIC/HEIF, SVG, DNG/RAW. PSD, XCF, AI, and CDR require a genuinely compatible engine; otherwise offer preview, conversion, or Open With.

Reuse and extend the existing photo editor:
- View mode: pinch zoom, pan, double-tap zoom, fit-to-screen, actual size, rotate, fullscreen.
- Edit & Draw mode: crop, rotate, flip, resize, straighten.
- Adjustments: brightness, contrast, saturation, grayscale, exposure, highlights, shadows, temperature, tint, vibrance, hue, sharpness, vignette.
- Filters, effects, blur, pixelate, permanent redaction.
- Brush, highlighter, eraser, text, shapes, arrows, stickers, markup.
- Before/after comparison, undo/redo, non-destructive history.
- Format-aware export, quality and transparency handling.

Preserve animation frames and layers when possible. Warn before flattening or losing frames/layers and recommend Save as New Copy.

### B. PDF editor
- PDF viewing, page navigation, thumbnails, search, zoom, fit width/page, rotation.
- Text selection/search where text is selectable.
- Highlight, underline, strikethrough, drawing, comments, stamps, signatures.
- Add text boxes and images; fill supported forms.
- Add, delete, reorder, rotate, extract, and merge pages; crop where supported.
- Secure permanent redaction only when the engine truly removes underlying content. A black overlay is not secure redaction.
- Export/save PDF; password prompt for protected files.
- OCR only if a real on-device or configured service exists.

Clearly distinguish annotations from editing existing PDF text. Explain limitations honestly.

### C. Document editor
Formats: DOCX, DOC, ODT, RTF, TXT, MD, HTML, XML, TEX.
- Page/continuous layout, text selection and editing.
- Font family/size, bold, italic, underline, color, highlight.
- Paragraph alignment, indentation, line spacing, margins where supported.
- Headings/styles, bullets, numbered lists, tables, images, links.
- Find/replace, word/character count, undo/redo, draft recovery.
- Export to genuinely supported formats.

Preserve formatting as much as the engine allows. Warn before conversion if layout/features may change. Never rename DOC to DOCX and claim conversion.

### D. Spreadsheet editor
Formats: XLSX, XLS, XLSM, XLSB, ODS, CSV, TSV, XLTX.
- Workbook/sheet navigation and editable cells.
- Formula bar and recalculation where supported.
- Insert/delete/resize/hide rows and columns.
- Cell formatting, borders, fills, alignment, number formats.
- Sort/filter, find/replace, freeze panes, basic charts where supported.
- Import/export; handle CSV delimiter and encoding.

Preserve formulas, sheets, styles, and macros only when genuinely supported. Warn that CSV cannot preserve multiple sheets, formulas, formatting, or macros. Never claim macro preservation without support.

### E. Presentation editor
Formats: PPTX, PPT, PPTM, ODP, PPSX, POTX.
- Slide thumbnails/navigation and preview.
- Add, duplicate, delete, reorder slides.
- Edit supported text and shapes; add images/basic shapes.
- Text formatting/alignment, backgrounds, notes where supported.
- Slide-show mode and supported export.

Warn if animations, transitions, embedded media, or macros may be lost. Preserve them only when supported.

### F. Code, text, and configuration editor
Formats: PY, JAVA, KT, JS, TS, C, CPP, CS, CSS, PHP, DART, SWIFT, RS, GO, SH, JSON, XML, YAML, YML, SQL, INI, CONF, ENV, HTML, MD, TXT, TEX.
- Syntax highlighting, line numbers, search/replace.
- Select/copy/paste, undo/redo, indentation/auto-indent.
- Bracket matching and formatting/pretty-print for supported languages.
- JSON/YAML/XML validation where feasible.
- Theme, font size, word wrap, read-only mode where appropriate.

Never execute scripts just because they are opened or edited. Any execution feature must be separate, explicitly requested, sandboxed, and permission-controlled. Never log secrets from .env files.

### G. Audio editor
Formats: MP3, WAV, AAC, M4A, FLAC, OGG, OPUS, AIFF, WMA, MID, MIDI.
- Playback, waveform, seek, metadata.
- Trim/cut region, fade in/out, volume, normalization, supported effects.
- Export to supported audio formats.
- MIDI requires a note/event workflow; do not treat it as ordinary recorded audio.
- Preserve metadata where possible and avoid needless lossy re-encoding.

### H. Video editor
Formats: MP4, MOV, MKV, AVI, WEBM, 3GP, MPEG, M4V, WMV, FLV.
- Preview and timeline; trim/split.
- Crop, rotate, resize/resolution selection.
- Mute/volume, basic brightness/contrast/saturation/filters.
- Text overlays where supported.
- Export format, resolution, and quality options.

Preserve audio/video sync. Warn about unsupported codecs and quality loss. Use background processing, progress, and cancellation.

### I. Archive manager
Formats: ZIP, RAR, 7Z, TAR, GZ.
- Browse archive contents; extract selected/all files.
- Create ZIP; add/remove/rename entries only when the library supports it.
- Password handling, progress, cancellation, extraction errors.
- Prevent archive path traversal and decompression abuse.
- Never silently overwrite extracted files.
- State honestly when a format supports extraction only.

### J. E-books and specialized files
Formats: EPUB, MOBI, AZW3; DB, SQLITE, SQLITE3; ICS, VCF; OBJ, STL, FBX, GLTF, GLB; DWG, DXF; TTF, OTF, WOFF, WOFF2.
- E-books: reading, navigation, bookmarks, supported metadata edits/export.
- SQLite: safe table/database viewer/editor with transactions and backup before modification.
- ICS/VCF: preview and supported field editing.
- 3D: preview, rotate, zoom, inspect, supported export; full mesh editing only with a genuine engine.
- CAD: preview and supported measurement/annotation/conversion; do not claim full CAD editing without a capable engine.
- Fonts: preview/metadata inspection; do not modify binaries without a valid font editor.

For formats without a reliable editor, offer View Only, Open With, or Convert. Label capabilities accurately.

## 5. Critical feature — two save methods
After editing any supported file, show a clear save-choice sheet with two options.

### Option 1: Save as New Copy
Label: **Save as New Copy**
Description: “Keep the original file unchanged and save the edited version as a separate file.”
- Keep original in its current location.
- Save edited output as a new file.
- Suggest `filename_edited.ext`; allow filename and destination changes.
- Never silently overwrite an existing destination file.
- Verify the new file exists and can be reopened.
- Show its location and actions such as Open, Share, and Go to File.

### Option 2: Replace Original & Move Original to Trash
Label: **Replace Original & Move Original to Trash**
Description: “Move the original file to Z Manager Trash, then save the edited version in the original location using the original filename.”

Before starting, show a confirmation screen with:
- Original filename and location.
- Edited output format.
- Clear statement that the original will be moved to Trash.
- Clear statement that the edited file will occupy the original location and use its original filename.
- Cancel and Confirm Replace actions.

#### Safe replacement sequence
1. Identify the exact original URI/path and verify required access.
2. Write the edited output to a temporary file in a safe location.
3. Verify the temporary output exists, is readable, and matches the expected format.
4. Move the original into Z Manager Trash; preserve original filename, original location, timestamp, and restoration metadata where available.
5. Verify the original is safely present in Trash.
6. Move the verified edited output to the original location using the original filename.
7. Verify the replacement exists and can be reopened.
8. Only then report success.

#### Failure and recovery rules — mandatory
- Never delete the original before a verified edited output exists.
- Never empty Trash during this workflow.
- If moving the original to Trash fails, do not replace it; leave it untouched and offer Save as New Copy.
- If replacement writing/moving fails after the original was moved, attempt to restore the original from Trash automatically.
- If restoration also fails, keep the original in Trash and preserve the edited temporary output. Show the actual locations/statuses and recovery actions. Never hide the failure.
- If the storage provider does not allow moving/renaming, explain the limitation and offer a safe alternative.
- Request Android Storage Access Framework access when required; never bypass Android storage restrictions.
- Do not claim atomicity if the storage provider cannot guarantee it.
- Do not silently overwrite a new file that appears at the destination.
- Require explicit confirmation. Never permanently delete the original automatically.

### Trash integration
- Record original location and time moved to Trash.
- Preserve original filename/extension and restoration metadata.
- Support Restore to Original Location and Restore to Another Location.
- Permanent deletion must be a separate explicit user action.
- Handle duplicate filenames safely.
- Clearly distinguish replaced originals from ordinary trashed files if needed.

## 6. Format conversion and compatibility
- Keep the original format by default when safe writing is supported.
- Offer conversion only when needed or explicitly requested.
- Show source and output formats before conversion.
- Explain possible loss of layout, formulas, macros, animations, layers, transparency, metadata, embedded objects, or audio/video quality.
- Never fake conversion by changing an extension.
- Use real parsers, encoders, and document-processing libraries.
- Maintain per-format capability flags for View, Annotate, Edit, Create, Convert, Export.

## 7. Suggested architecture
First inspect the existing project: language, UI framework, minimum SDK, navigation, file provider/storage model, Trash implementation, current image editor, and dependencies. Then propose a phased plan and implement within the current architecture.

Suggested modules/interfaces:
- `FileTypeDetector` — MIME, extension, safe signature detection.
- `EditorRouter` — opens the correct editor.
- `EditorCapabilityRegistry` — supported operations per format.
- `EditorSession` — original URI, working copy, edits, unsaved state.
- `EditOperationHistory` — undo/redo and non-destructive operations.
- `ExportManager` — format-aware encoding/export.
- `SaveStrategy` — New Copy or Replace Original & Move Original to Trash.
- `TrashManager` — metadata, restore, permanent deletion.
- `StorageAccessManager` — Android URI permissions and provider operations.

Use interfaces so each format can use an appropriate engine without coupling the whole app to one library. Reuse existing dependencies where possible; do not add duplicate libraries unnecessarily.

## 8. Performance, reliability, and privacy
- Target ordinary and mid-range Android phones.
- Run heavy processing off the main thread.
- Use cancellable background jobs with progress.
- Avoid multiple full-resolution bitmap copies; use preview resolution during editing and full resolution for export as appropriate.
- Release resources when editors close.
- Handle low storage, memory pressure, permission denial, unsupported codecs, corrupted files, and app interruption.
- Recover drafts after unexpected closure where practical.
- Do not upload user files to a server unless the user explicitly chooses a cloud feature and understands what is sent.
- Treat files and archive entries as untrusted input.
- Never execute opened scripts/documents.
- Do not log file contents, passwords, tokens, or .env secrets.
- Keep temporary files in app-controlled storage and clean them safely after successful completion.

## 9. Screens and states to create
- File details/action sheet.
- Editor opening/loading state.
- Universal editor shell and format-specific tool panels.
- Save choice: New Copy vs Replace Original.
- Replace confirmation.
- Save/export progress.
- Save success and save failure/recovery.
- Trash item details and restore.
- Unsupported format / View Only / Open With.
- Conversion warning and output format selection.
- Unsaved changes confirmation.
- Permission/access explanation.

## 10. Phased implementation plan

### Phase 1 — Foundation and safe save
- Shared editor shell.
- File detection, editor routing, capability registry.
- Integrate the existing image editor.
- Save as New Copy.
- Replace Original & Move Original to Trash.
- Trash restore and failure recovery.

### Phase 2 — Core documents
- PDF viewer/annotation/editor.
- DOCX/ODT/RTF/TXT/MD document editor.
- XLSX/ODS/CSV spreadsheet editor.
- PPTX/ODP presentation viewer/editor where the engine permits.

### Phase 3 — Developer and media tools
- Code/text editor.
- Audio editor.
- Video editor.
- Archive manager.

### Phase 4 — Specialized formats
- EPUB, SQLite, ICS/VCF.
- 3D and CAD preview workflows.
- Font preview/inspection.
- Additional image formats.

Keep every phase buildable and testable. Do not mark a phase complete until its real functionality and tests are complete.

## 11. Acceptance checklist

### Universal editing
- [ ] Correct editor opens based on detected file type.
- [ ] Unsupported formats show an honest View Only/Open With/Convert route.
- [ ] Every visible tool works for the selected format.
- [ ] Unsaved edits are preserved or explicitly confirmed before leaving.

### Save as New Copy
- [ ] Original remains unchanged.
- [ ] Edited copy is created at the chosen destination.
- [ ] Existing destination files are never silently overwritten.
- [ ] Saved copy can be reopened.

### Replace Original & Move Original to Trash
- [ ] Explicit confirmation is required.
- [ ] Edited output is written and verified before moving original.
- [ ] Original is moved to Trash, not permanently deleted.
- [ ] Edited file takes the original location and filename.
- [ ] Replacement can be reopened.
- [ ] Original can be restored from Trash.
- [ ] Failures leave the original or a recoverable copy available.
- [ ] Storage-provider and permission limitations are handled safely.
- [ ] No false success messages appear.

### Format integrity and regression
- [ ] Document formatting is preserved where claimed.
- [ ] Spreadsheet formulas/sheets and presentation media are preserved where claimed.
- [ ] Image transparency/frames/layers are preserved where claimed.
- [ ] Audio/video export reports actual format and quality.
- [ ] Archive extraction prevents path traversal.
- [ ] Code files are edited as text and never executed automatically.
- [ ] Existing file browsing, navigation, image editor, and Trash features still work.
- [ ] App builds and tests cover save, replace, restore, and failure recovery.

## 12. Final delivery report
After implementation, report:
1. Files/modules changed.
2. Formats genuinely supported and each format's View/Annotate/Edit/Create/Convert/Export capabilities.
3. New dependencies and their purpose.
4. How both save methods work.
5. How Trash restoration works.
6. Build and test results.
7. Known limitations and unsupported formats.
8. Manual testing steps on a real Android device.

## Non-negotiable rules
- Do not implement a UI-only prototype.
- Do not claim full editing when only viewing or annotation is available.
- Do not silently convert or flatten complex files.
- Do not overwrite or permanently delete the original without explicit user choice.
- In Replace Original mode, move the original to Trash and verify the replacement before reporting success.
- Preserve existing Z Manager architecture and working features.
- Prioritize reliability and recoverability over the number of tools/buttons.
