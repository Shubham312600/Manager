/**
 * Pure Heuristic File Safety Check Engine (Part 5).
 * Performs strictly local, non-executing structural checks on filenames, headers,
 * embedded scripts/links, image headers, and archive metadata.
 *
 * IMPORTANT: This is NOT an antivirus or malware scanner and never claims to
 * guarantee that any file is safe.
 */

import type { FileSafetyIndicator, FileSafetyReport } from '../types/fileManager';
import { detectFileSignature } from './textCodeToolsEngine';
import { parseImageExifAndHeader } from './exifAndMediaEngine';

export const FILE_SAFETY_DISCLAIMER =
  'Heuristic structural safety check only — NOT antivirus or malware protection, and cannot guarantee any file is safe. Files are inspected statically and are never executed or uploaded.';

const EXECUTABLE_EXTS = new Set([
  'apk',
  'xapk',
  'apks',
  'exe',
  'dll',
  'scr',
  'bat',
  'cmd',
  'ps1',
  'sh',
  'bash',
  'msi',
  'vbs',
  'js',
  'jar',
  'dex',
  'so',
  'elf',
  'com',
  'pif',
]);

const DOCUMENT_OR_MEDIA_EXTS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'mp3',
  'mp4',
  'mkv',
  'txt',
  'csv',
  'zip',
]);

export interface ArchiveSafetyAuditSummary {
  isArchive: boolean;
  entryCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  expansionRatio: number;
  pathTraversalEntries: string[];
  nestedArchiveEntries: string[];
  parseError?: string;
}

export function analyzeFileSafetyBuffer(params: {
  path: string;
  name: string;
  size: number;
  headBytes: Uint8Array;
  sha256?: string;
  archiveAudit?: ArchiveSafetyAuditSummary | null;
}): FileSafetyReport {
  const { path: relPath, name, size, headBytes, sha256 = '', archiveAudit } = params;
  const rawFindings: Array<{
    id: string;
    severity: 'info' | 'low' | 'medium' | 'high';
    title: string;
    detail: string;
    evidence?: string;
  }> = [];
  const findings = rawFindings;
  const sig = detectFileSignature(headBytes, name);

  // 1. Double-extension deception check (e.g., invoice.pdf.apk, photo.jpg.exe)
  const lowerName = name.toLowerCase();
  const dotParts = lowerName.split('.').filter(Boolean);
  if (dotParts.length >= 3) {
    const finalExt = dotParts[dotParts.length - 1];
    const prevExt = dotParts[dotParts.length - 2];
    if (EXECUTABLE_EXTS.has(finalExt) && DOCUMENT_OR_MEDIA_EXTS.has(prevExt)) {
      findings.push({
        id: 'double_extension',
        severity: 'high',
        title: `Suspicious double extension (.${prevExt}.${finalExt})`,
        detail: `Filename ends with an executable/installable extension ".${finalExt}" disguised after ".${prevExt}". Verify the source before opening or installing.`,
      });
    }
  }

  // 2. Magic-byte / MIME / extension mismatch check
  if (sig.extensionMismatch) {
    findings.push({
      id: 'extension_magic_mismatch',
      severity: sig.isExecutableOrScript ? 'high' : 'medium',
      title: `File extension (.${sig.actualExtension}) disagrees with file header (${sig.detectedFormat})`,
      detail: `Header bytes (${sig.signatureHex || 'n/a'}) match ${sig.detectedFormat} (${sig.mimeType}), not ".${sig.actualExtension}".`,
    });
  }

  // 3. Conservative polyglot suspicion
  if (sig.polyglotSuspicion) {
    findings.push({
      id: 'polyglot_indicator',
      severity: 'high',
      title: 'Possible polyglot or appended payload detected',
      detail: sig.polyglotSuspicion,
    });
  }

  // 4. Executable or installable format warning
  const actualExt = sig.actualExtension;
  if (sig.isExecutableOrScript || EXECUTABLE_EXTS.has(actualExt)) {
    findings.push({
      id: 'executable_format',
      severity: 'medium',
      title: `Executable or installable format (${sig.detectedFormat})`,
      detail:
        'This file contains executable code, a script, or an Android installable package. Only open or install files from trusted publishers.',
    });
  }

  // 5. Unexpected 0-byte media/archive/document file
  if (size === 0 && actualExt && DOCUMENT_OR_MEDIA_EXTS.has(actualExt)) {
    findings.push({
      id: 'unexpected_zero_byte',
      severity: 'low',
      title: 'Empty (0-byte) declared document/media/archive file',
      detail: `File has extension ".${actualExt}" but contains 0 bytes; may be truncated or failed download.`,
    });
  }

  // 6. Embedded active script / launch action checks in PDF, SVG, HTML, or text headers
  if (headBytes.length > 0) {
    const scanText = new TextDecoder('latin1').decode(
      headBytes.subarray(0, Math.min(headBytes.length, 32768))
    );
    const isPdf = sig.detectedFormat.includes('PDF') || actualExt === 'pdf';
    const isMarkup =
      sig.detectedFormat.includes('HTML') ||
      sig.detectedFormat.includes('XML') ||
      ['svg', 'html', 'htm', 'xhtml', 'xml'].includes(actualExt);

    if (isPdf) {
      const pdfSignals: string[] = [];
      if (/\/JavaScript\b/i.test(scanText) || /\/JS\b/.test(scanText)) pdfSignals.push('/JavaScript');
      if (/\/Launch\b/i.test(scanText)) pdfSignals.push('/Launch');
      if (/\/OpenAction\b/i.test(scanText)) pdfSignals.push('/OpenAction');
      if (pdfSignals.length > 0) {
        findings.push({
          id: 'pdf_active_actions',
          severity: pdfSignals.includes('/Launch') || pdfSignals.includes('/JavaScript') ? 'high' : 'medium',
          title: `PDF contains active action markers (${pdfSignals.join(', ')})`,
          detail:
            'Active PDF actions can trigger scripts or external commands in viewers that permit them. Inspect cautiously in a hardened reader.',
        });
      }
    }

    if (isMarkup) {
      const activeMarkers: string[] = [];
      if (/<script[\s>]/i.test(scanText)) activeMarkers.push('<script>');
      if (/javascript\s*:/i.test(scanText)) activeMarkers.push('javascript: URI');
      if (/\bon(load|error|click|mouseover)\s*=/i.test(scanText)) activeMarkers.push('inline event handler');
      if (activeMarkers.length > 0) {
        findings.push({
          id: 'markup_active_script',
          severity: 'medium',
          title: `Embedded active script/link markers in ${actualExt.toUpperCase() || 'markup'} (${activeMarkers.join(', ')})`,
          detail:
            'ZManager previews never execute scripts from untrusted files, but opening this file in an external browser could execute active content.',
        });
      }
    }
  }

  // 7. Malformed EXIF/image header check
  if (
    (sig.detectedFormat === 'JPEG Image' || sig.detectedFormat === 'PNG Image') &&
    headBytes.length > 0
  ) {
    const exif = parseImageExifAndHeader(headBytes);
    if (exif.parseWarnings.length > 0) {
      findings.push({
        id: 'malformed_image_header',
        severity: 'low',
        title: 'Malformed or truncated image header/EXIF structure',
        detail: exif.parseWarnings.slice(0, 3).join(' '),
      });
    }
    if (exif.hasGpsData) {
      findings.push({
        id: 'exif_gps_privacy',
        severity: 'info',
        title: 'Embedded GPS location coordinates in EXIF metadata',
        detail:
          'Sharing this image without stripping EXIF metadata will disclose approximate capture coordinates.',
      });
    }
  }

  // 8. Archive structural safety checks (ZIP / APK / Office)
  if (archiveAudit && archiveAudit.isArchive) {
    if (archiveAudit.parseError) {
      findings.push({
        id: 'archive_malformed',
        severity: 'medium',
        title: 'Archive structure could not be parsed cleanly',
        detail: archiveAudit.parseError,
      });
    }
    if (archiveAudit.pathTraversalEntries.length > 0) {
      findings.push({
        id: 'archive_path_traversal',
        severity: 'high',
        title: `Archive path traversal entries detected (${archiveAudit.pathTraversalEntries.length})`,
        detail: `Unsafe entries such as "${archiveAudit.pathTraversalEntries.slice(0, 3).join('", "')}" attempt to escape the extraction folder (Zip Slip).`,
      });
    }
    if (
      archiveAudit.expansionRatio > 100 ||
      archiveAudit.totalUncompressedBytes > 512 * 1024 * 1024
    ) {
      findings.push({
        id: 'archive_zip_bomb',
        severity: 'high',
        title: `Extreme archive expansion ratio (${archiveAudit.expansionRatio.toFixed(1)}x)`,
        detail: `Uncompressed size (${Math.round(archiveAudit.totalUncompressedBytes / (1024 * 1024))} MB) relative to compressed bytes indicates a potential decompression bomb.`,
      });
    }
    if (archiveAudit.entryCount > 10000) {
      findings.push({
        id: 'archive_excessive_entries',
        severity: 'high',
        title: `Excessive archive entry count (${archiveAudit.entryCount.toLocaleString()} entries)`,
        detail: 'Archives with more than 10,000 entries can exhaust storage inodes or memory during extraction.',
      });
    }
    if (archiveAudit.nestedArchiveEntries.length > 0) {
      findings.push({
        id: 'archive_nested_containers',
        severity: archiveAudit.nestedArchiveEntries.length >= 3 ? 'medium' : 'info',
        title: `Nested archive entries found (${archiveAudit.nestedArchiveEntries.length})`,
        detail: `Contains embedded archive(s): ${archiveAudit.nestedArchiveEntries.slice(0, 3).join(', ')}. Inspect nested layers before extracting.`,
      });
    }
  }

  const hasHigh = findings.some((f) => f.severity === 'high');
  const hasMedium = findings.some((f) => f.severity === 'medium');

  const riskSummary: FileSafetyReport['riskSummary'] = hasHigh
    ? 'elevated_risk'
    : hasMedium
    ? 'caution'
    : 'no_heuristic_flags';

  const indicators: FileSafetyIndicator[] = findings.map((f) => ({
    code: f.id,
    severity: f.severity,
    title: f.title,
    detail: f.detail,
    evidence: f.evidence,
  }));

  return {
    inspectedAt: Date.now(),
    fileName: name,
    relativePath: relPath,
    fileSize: size,
    sha256,
    detectedFormat: sig.detectedFormat,
    detectedMimeType: sig.mimeType,
    declaredExtension: sig.actualExtension,
    disclaimer: FILE_SAFETY_DISCLAIMER,
    riskSummary,
    indicators,
    archiveSummary: archiveAudit
      ? {
          entryCount: archiveAudit.entryCount,
          totalUncompressedBytes: archiveAudit.totalUncompressedBytes,
          compressionRatio: archiveAudit.expansionRatio,
          traversalEntries: archiveAudit.pathTraversalEntries,
          nestedArchiveCount: archiveAudit.nestedArchiveEntries.length,
        }
      : undefined,
  };
}
