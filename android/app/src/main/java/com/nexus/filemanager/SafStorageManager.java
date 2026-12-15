package com.nexus.filemanager;

import android.content.ContentResolver;
import android.content.Context;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.documentfile.provider.DocumentFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Complete, capability-aware native Android SAF (Storage Access Framework) engine for SD cards,
 * USB OTG drives, and user-granted document providers.
 *
 * Implements:
 * - Metadata inspection via DocumentsContract + OpenableColumns with explicit capability flags.
 * - Paginated, bounded directory listings.
 * - Bounded chunked streaming read (ContentResolver.openInputStream) and write (openOutputStream).
 * - Safe copy/move between SAF <-> Internal Storage and SAF <-> SAF:
 *     validate -> check capability & available space -> write to temporary destination ->
 *     stream with 64 KB buffer & cooperative cancellation -> verify byte count & optional SHA-256 ->
 *     finalize destination -> delete source ONLY after finalization (and report sourceRemains if delete fails).
 * - Provider-native DocumentsContract.moveDocument ONLY when same-tree AND FLAG_SUPPORTS_MOVE;
 *   never claims atomic move on copy-verify-delete fallback.
 * - StorageVolume inspection for SD/USB volume identity and mount state.
 */
public final class SafStorageManager {

    public static final int STREAM_BUFFER_BYTES = 64 * 1024;
    public static final int MAX_CHUNK_READ_BYTES = 2 * 1024 * 1024;
    public static final int MAX_CHUNK_WRITE_BYTES = 2 * 1024 * 1024;
    public static final int MAX_PAGE_LIMIT = 500;
    public static final int DEFAULT_PAGE_LIMIT = 100;

    private final Context appContext;
    private final Set<String> cancelledTransfers = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());

    public SafStorageManager(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public void cancelTransfer(String transferId) {
        if (transferId != null && !transferId.trim().isEmpty()) {
            cancelledTransfers.add(transferId.trim());
        }
    }

    public boolean isTransferCancelled(String transferId) {
        return transferId != null && cancelledTransfers.contains(transferId.trim());
    }

    public void clearCancelledTransfer(String transferId) {
        if (transferId != null) {
            cancelledTransfers.remove(transferId.trim());
        }
    }

    /**
     * Resolves a Jetpack DocumentFile root for a persisted SAF tree URI for OEM provider interop.
     */
    public DocumentFile resolveDocumentFileTree(Uri treeUri) {
        if (appContext == null || treeUri == null) {
            return null;
        }
        try {
            return DocumentFile.fromTreeUri(appContext, treeUri);
        } catch (Exception ignored) {
            return null;
        }
    }

    public static String normalizeDocumentFileDisplayName(String rawName, String fallback) {
        String safeFallback = (fallback == null || fallback.trim().isEmpty()) ? "External Storage" : fallback.trim();
        if (rawName == null) {
            return safeFallback;
        }
        String cleaned = rawName.replaceAll("[\\p{Cntrl}]", "").trim();
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return safeFallback;
        }
        return cleaned.length() > 160 ? cleaned.substring(0, 160) : cleaned;
    }

    public static String buildTempTransferName(String finalName) {
        String safe = (finalName == null || finalName.trim().isEmpty()) ? "transfer.bin" : finalName.trim();
        safe = safe.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        if (safe.length() > 120) {
            safe = safe.substring(0, 120);
        }
        return ".zm_tmp_" + UUID.randomUUID().toString().substring(0, 8) + "_" + safe;
    }

    /**
     * Resolves a collision-safe local destination file without silently overwriting existing files.
     * If desiredFile already exists, generates "stem (1).ext", "stem (2).ext", etc.
     */
    public static File resolveNonOverwritingLocalFile(File desiredFile) {
        if (desiredFile == null || !desiredFile.exists()) {
            return desiredFile;
        }
        File parent = desiredFile.getParentFile();
        String name = desiredFile.getName();
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i <= 1000; i++) {
            File candidate = parent != null
                ? new File(parent, stem + " (" + i + ")" + ext)
                : new File(stem + " (" + i + ")" + ext);
            if (!candidate.exists()) {
                return candidate;
            }
        }
        String uniqueName = stem + "_" + UUID.randomUUID().toString().substring(0, 8) + ext;
        return parent != null ? new File(parent, uniqueName) : new File(uniqueName);
    }

    public static boolean isValidSafDocumentId(String docId) {
        if (docId == null) return false;
        String trimmed = docId.trim();
        if (trimmed.isEmpty() || trimmed.length() > 512) return false;
        if (trimmed.indexOf('\0') >= 0 || trimmed.indexOf('\r') >= 0 || trimmed.indexOf('\n') >= 0) {
            return false;
        }
        return !trimmed.contains("../") && !trimmed.contains("..\\") && !"..".equals(trimmed);
    }

    public static boolean isValidEntryName(String name) {
        if (name == null) return false;
        String trimmed = name.trim();
        if (trimmed.isEmpty() || trimmed.length() > 255) return false;
        if (".".equals(trimmed) || "..".equals(trimmed)) return false;
        if (trimmed.contains("/") || trimmed.contains("\\") || trimmed.indexOf('\0') >= 0) {
            return false;
        }
        return true;
    }

    public static int clampPageLimit(int limit) {
        if (limit <= 0) return DEFAULT_PAGE_LIMIT;
        return Math.min(limit, MAX_PAGE_LIMIT);
    }

    public static int clampPageOffset(int offset) {
        return Math.max(0, offset);
    }

    public static JSONObject parseDocumentFlags(int flags) {
        JSONObject caps = new JSONObject();
        try {
            caps.put("canRead", true);
            caps.put("canWrite", (flags & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0);
            caps.put("canDelete", (flags & DocumentsContract.Document.FLAG_SUPPORTS_DELETE) != 0);
            caps.put("canRename", (flags & DocumentsContract.Document.FLAG_SUPPORTS_RENAME) != 0);
            caps.put("canCreateDir", (flags & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) != 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                caps.put("supportsMove", (flags & DocumentsContract.Document.FLAG_SUPPORTS_MOVE) != 0);
                caps.put("supportsCopy", (flags & DocumentsContract.Document.FLAG_SUPPORTS_COPY) != 0);
                caps.put("supportsRemove", (flags & DocumentsContract.Document.FLAG_SUPPORTS_REMOVE) != 0);
            } else {
                caps.put("supportsMove", false);
                caps.put("supportsCopy", false);
                caps.put("supportsRemove", false);
            }
            caps.put("rawFlags", flags);
        } catch (Exception ignored) {}
        return caps;
    }

    public static boolean verifyTransferIntegrity(
        long expectedBytes,
        long actualBytes,
        String expectedSha256,
        String actualSha256
    ) {
        if (expectedBytes >= 0 && actualBytes != expectedBytes) {
            return false;
        }
        if (expectedSha256 != null && !expectedSha256.isEmpty()) {
            return expectedSha256.equalsIgnoreCase(actualSha256);
        }
        return true;
    }

    public static String bytesToHex(byte[] bytes) {
        if (bytes == null) return "";
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit((b & 0xF), 16));
        }
        return sb.toString();
    }

    public boolean hasPersistedPermission(Uri treeUri, boolean requireWrite) {
        if (treeUri == null || !"content".equals(treeUri.getScheme())) return false;
        try {
            String targetTreeId = DocumentsContract.getTreeDocumentId(treeUri);
            if (targetTreeId == null || targetTreeId.isEmpty()) return false;
            for (UriPermission perm : appContext.getContentResolver().getPersistedUriPermissions()) {
                if (!perm.isReadPermission()) continue;
                if (requireWrite && !perm.isWritePermission()) continue;
                Uri granted = perm.getUri();
                if (granted == null) continue;
                if (treeUri.equals(granted)) return true;
                try {
                    String grantedTreeId = DocumentsContract.getTreeDocumentId(granted);
                    if (grantedTreeId != null && grantedTreeId.equals(targetTreeId)) {
                        return true;
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        return false;
    }

    public JSONObject getStorageVolumeDetails() {
        JSONObject res = new JSONObject();
        try {
            JSONArray volumes = new JSONArray();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                StorageManager sm = (StorageManager) appContext.getSystemService(Context.STORAGE_SERVICE);
                if (sm != null) {
                    List<StorageVolume> list = sm.getStorageVolumes();
                    for (StorageVolume vol : list) {
                        JSONObject item = new JSONObject();
                        item.put("description", vol.getDescription(appContext));
                        item.put("uuid", vol.getUuid() != null ? vol.getUuid() : "");
                        item.put("state", vol.getState() != null ? vol.getState() : "unknown");
                        item.put("isPrimary", vol.isPrimary());
                        item.put("isRemovable", vol.isRemovable());
                        item.put("isEmulated", vol.isEmulated());
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            File dir = vol.getDirectory();
                            if (dir != null && dir.exists()) {
                                item.put("mountState", "mounted");
                                try {
                                    StatFs stat = new StatFs(dir.getAbsolutePath());
                                    long total = stat.getTotalBytes();
                                    long free = stat.getAvailableBytes();
                                    item.put("totalBytes", total);
                                    item.put("freeBytes", free);
                                    item.put("usedBytes", Math.max(0L, total - free));
                                } catch (Exception ignored) {}
                            }
                        }
                        volumes.put(item);
                    }
                }
            }
            res.put("ok", true);
            res.put("volumes", volumes);
            return res;
        } catch (Exception e) {
            return errorJson("VOLUME_QUERY_FAILED", "Unable to inspect Android storage volumes.");
        }
    }

    public JSONObject getSafMetadata(String treeUriStr, String documentId) {
        try {
            if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                return errorJson("INVALID_ARGUMENT", "A valid content:// SAF tree URI is required.");
            }
            Uri treeUri = Uri.parse(treeUriStr.trim());
            if (!hasPersistedPermission(treeUri, false)) {
                return errorJson("PERMISSION_REVOKED", "SAF permission not granted or revoked for this location.");
            }
            String docId = (documentId != null && !documentId.trim().isEmpty())
                ? documentId.trim()
                : DocumentsContract.getTreeDocumentId(treeUri);
            if (!isValidSafDocumentId(docId)) {
                return errorJson("INVALID_ARGUMENT", "Invalid SAF document identifier.");
            }
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            String[] projection = new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_FLAGS
            };
            ContentResolver cr = appContext.getContentResolver();
            try (Cursor cursor = cr.query(docUri, projection, null, null, null)) {
                if (cursor == null || !cursor.moveToFirst()) {
                    return errorJson("NOT_FOUND", "SAF item no longer exists or storage device was disconnected.");
                }
                String resolvedId = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                long size = cursor.isNull(3) ? -1L : cursor.getLong(3);
                long mtime = cursor.isNull(4) ? System.currentTimeMillis() : cursor.getLong(4);
                int flags = cursor.isNull(5) ? 0 : cursor.getInt(5);
                boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);

                // Fallback to OpenableColumns if size or display name was null
                if (!isDir && (size < 0 || name == null)) {
                    try (Cursor openCursor = cr.query(
                        docUri,
                        new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE},
                        null,
                        null,
                        null
                    )) {
                        if (openCursor != null && openCursor.moveToFirst()) {
                            if (name == null && !openCursor.isNull(0)) name = openCursor.getString(0);
                            if (size < 0 && !openCursor.isNull(1)) size = openCursor.getLong(1);
                        }
                    } catch (Exception ignored) {}
                }

                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("treeUri", treeUri.toString());
                res.put("documentId", resolvedId != null ? resolvedId : docId);
                res.put("uri", docUri.toString());
                res.put("name", name != null ? name : docId);
                res.put("mimeType", mime != null ? mime : "application/octet-stream");
                res.put("isDirectory", isDir);
                res.put("size", isDir ? 0L : Math.max(0L, size));
                res.put("modifiedAt", mtime);
                res.put("capabilities", parseDocumentFlags(flags));
                return res;
            }
        } catch (SecurityException sec) {
            return errorJson("PERMISSION_REVOKED", "SAF permission was revoked. Re-authorize this folder.");
        } catch (Exception e) {
            return errorJson("SAF_METADATA_FAILED", "Unable to read SAF document metadata.");
        }
    }

    public JSONObject listSafDirectoryPaged(String treeUriStr, String parentDocumentId, int limit, int offset) {
        try {
            if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                return errorJson("INVALID_ARGUMENT", "A valid content:// SAF tree URI is required.");
            }
            Uri treeUri = Uri.parse(treeUriStr.trim());
            if (!hasPersistedPermission(treeUri, false)) {
                return errorJson("PERMISSION_REVOKED", "SAF permission not granted or revoked for this folder.");
            }
            String docId = (parentDocumentId != null && !parentDocumentId.trim().isEmpty())
                ? parentDocumentId.trim()
                : DocumentsContract.getTreeDocumentId(treeUri);
            if (!isValidSafDocumentId(docId)) {
                return errorJson("INVALID_ARGUMENT", "Invalid SAF document identifier.");
            }

            int safeLimit = clampPageLimit(limit);
            int safeOffset = clampPageOffset(offset);
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
            String[] projection = new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_FLAGS
            };

            JSONArray items = new JSONArray();
            int totalSeen = 0;
            boolean hasMore = false;

            try (Cursor cursor = appContext.getContentResolver().query(childrenUri, projection, null, null, null)) {
                if (cursor != null) {
                    while (cursor.moveToNext()) {
                        if (totalSeen < safeOffset) {
                            totalSeen++;
                            continue;
                        }
                        if (items.length() >= safeLimit) {
                            hasMore = true;
                            totalSeen++;
                            break;
                        }
                        String childDocId = cursor.getString(0);
                        String name = cursor.getString(1);
                        String mime = cursor.getString(2);
                        long size = cursor.isNull(3) ? 0L : cursor.getLong(3);
                        long mtime = cursor.isNull(4) ? System.currentTimeMillis() : cursor.getLong(4);
                        int flags = cursor.isNull(5) ? 0 : cursor.getInt(5);
                        boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                        Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);

                        JSONObject obj = new JSONObject();
                        obj.put("documentId", childDocId);
                        obj.put("uri", childUri.toString());
                        obj.put("name", name != null ? name : childDocId);
                        obj.put("mimeType", mime != null ? mime : "application/octet-stream");
                        obj.put("isDirectory", isDir);
                        obj.put("size", isDir ? 0L : size);
                        obj.put("modifiedAt", mtime);
                        obj.put("canWrite", (flags & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0);
                        obj.put("canDelete", (flags & DocumentsContract.Document.FLAG_SUPPORTS_DELETE) != 0);
                        obj.put("canRename", (flags & DocumentsContract.Document.FLAG_SUPPORTS_RENAME) != 0);
                        obj.put("capabilities", parseDocumentFlags(flags));
                        items.put(obj);
                        totalSeen++;
                    }
                }
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("documentId", docId);
            res.put("items", items);
            res.put("limit", safeLimit);
            res.put("offset", safeOffset);
            res.put("hasMore", hasMore);
            return res;
        } catch (SecurityException sec) {
            return errorJson("PERMISSION_REVOKED", "SAF folder permission was revoked. Re-grant folder access.");
        } catch (Exception e) {
            return errorJson("SAF_LIST_FAILED", "Unable to list SAF directory. The storage device may be disconnected.");
        }
    }

    /**
     * Reads a bounded byte chunk from a SAF document via ContentResolver.openInputStream.
     */
    public JSONObject readSafFileChunk(String treeUriStr, String documentId, long offsetBytes, int maxBytes) {
        try {
            if (treeUriStr == null || !treeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(documentId)) {
                return errorJson("INVALID_ARGUMENT", "Valid SAF tree URI and document ID are required.");
            }
            Uri treeUri = Uri.parse(treeUriStr.trim());
            if (!hasPersistedPermission(treeUri, false)) {
                return errorJson("PERMISSION_REVOKED", "SAF read permission not granted or revoked.");
            }
            long safeOffset = Math.max(0L, offsetBytes);
            int chunkLimit = Math.max(1024, Math.min(maxBytes <= 0 ? 512 * 1024 : maxBytes, MAX_CHUNK_READ_BYTES));
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId.trim());

            try (InputStream is = appContext.getContentResolver().openInputStream(docUri)) {
                if (is == null) {
                    return errorJson("DEVICE_DISCONNECTED", "Unable to open SAF input stream; device may be disconnected.");
                }
                long skippedTotal = 0L;
                while (skippedTotal < safeOffset) {
                    long s = is.skip(safeOffset - skippedTotal);
                    if (s <= 0) {
                        if (is.read() == -1) break;
                        skippedTotal++;
                    } else {
                        skippedTotal += s;
                    }
                }

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[Math.min(STREAM_BUFFER_BYTES, chunkLimit)];
                int remaining = chunkLimit;
                boolean eof = false;
                while (remaining > 0) {
                    int n = is.read(buf, 0, Math.min(buf.length, remaining));
                    if (n == -1) {
                        eof = true;
                        break;
                    }
                    baos.write(buf, 0, n);
                    remaining -= n;
                }
                if (!eof) {
                    int peek = is.read();
                    if (peek == -1) {
                        eof = true;
                    }
                }
                byte[] out = baos.toByteArray();
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("offset", safeOffset);
                res.put("bytesRead", out.length);
                res.put("eof", eof);
                res.put("base64", Base64.encodeToString(out, Base64.NO_WRAP));
                return res;
            }
        } catch (SecurityException sec) {
            return errorJson("PERMISSION_REVOKED", "SAF read permission was revoked.");
        } catch (IOException io) {
            return errorJson("IO_ERROR", "SAF read failed; removable media may have been disconnected.");
        } catch (Exception e) {
            return errorJson("SAF_READ_FAILED", "Unable to read SAF file.");
        }
    }

    /**
     * Writes or appends a bounded byte chunk to a SAF document via ContentResolver.openOutputStream.
     */
    public JSONObject writeSafFileChunk(
        String treeUriStr,
        String parentDocumentId,
        String fileName,
        String mimeType,
        String base64Chunk,
        boolean append,
        String existingDocumentId
    ) {
        try {
            if (treeUriStr == null || !treeUriStr.trim().startsWith("content://")) {
                return errorJson("INVALID_ARGUMENT", "Valid SAF tree URI is required.");
            }
            Uri treeUri = Uri.parse(treeUriStr.trim());
            if (!hasPersistedPermission(treeUri, true)) {
                return errorJson("PERMISSION_DENIED", "SAF write permission is not granted for this folder.");
            }
            byte[] data = (base64Chunk == null || base64Chunk.isEmpty())
                ? new byte[0]
                : Base64.decode(base64Chunk, Base64.DEFAULT);
            if (data.length > MAX_CHUNK_WRITE_BYTES) {
                return errorJson("LIMIT_EXCEEDED", "Single SAF write chunk exceeds 2 MB limit.");
            }

            ContentResolver cr = appContext.getContentResolver();
            Uri targetUri;
            String targetDocId;
            if (existingDocumentId != null && !existingDocumentId.trim().isEmpty()) {
                if (!isValidSafDocumentId(existingDocumentId)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid target SAF document identifier.");
                }
                targetDocId = existingDocumentId.trim();
                targetUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDocId);
            } else {
                if (!isValidEntryName(fileName)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid destination file name.");
                }
                String parentId = (parentDocumentId != null && !parentDocumentId.trim().isEmpty())
                    ? parentDocumentId.trim()
                    : DocumentsContract.getTreeDocumentId(treeUri);
                if (!isValidSafDocumentId(parentId)) {
                    return errorJson("INVALID_ARGUMENT", "Invalid SAF parent document identifier.");
                }
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentId);
                String resolvedMime = (mimeType == null || mimeType.trim().isEmpty())
                    ? "application/octet-stream"
                    : mimeType.trim();
                targetUri = DocumentsContract.createDocument(cr, parentUri, resolvedMime, fileName.trim());
                if (targetUri == null) {
                    return errorJson("UNSUPPORTED_OPERATION", "SAF provider declined creating the destination document.");
                }
                targetDocId = DocumentsContract.getDocumentId(targetUri);
            }

            String mode = append ? "wa" : "wt";
            try (OutputStream os = cr.openOutputStream(targetUri, mode)) {
                if (os == null) {
                    return errorJson("DEVICE_DISCONNECTED", "Unable to open SAF output stream; storage may be read-only or removed.");
                }
                if (data.length > 0) {
                    os.write(data);
                    os.flush();
                }
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("documentId", targetDocId);
            res.put("uri", targetUri.toString());
            res.put("bytesWritten", data.length);
            return res;
        } catch (SecurityException sec) {
            return errorJson("PERMISSION_REVOKED", "SAF write permission was revoked.");
        } catch (IOException io) {
            return errorJson("IO_ERROR", "SAF write failed; removable media may be full or disconnected.");
        } catch (Exception e) {
            return errorJson("SAF_WRITE_FAILED", "Unable to write SAF file.");
        }
    }

    /**
     * Safe streaming copy from SAF document to an approved local file destination:
     * validates -> checks available space -> streams 64 KB chunks to temp file ->
     * verifies byte count & optional SHA-256 -> atomic rename finalize -> cleans temp on any error.
     */
    public JSONObject copySafToInternal(
        String transferId,
        String srcTreeUriStr,
        String srcDocumentId,
        File destFile,
        boolean verifyChecksum
    ) {
        if (srcTreeUriStr == null || !srcTreeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(srcDocumentId)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF source tree URI and document ID are required.");
        }
        if (destFile == null || destFile.getParentFile() == null) {
            return errorJson("INVALID_ARGUMENT", "Valid local destination file is required.");
        }
        Uri treeUri = Uri.parse(srcTreeUriStr.trim());
        if (!hasPersistedPermission(treeUri, false)) {
            return errorJson("PERMISSION_REVOKED", "SAF read permission not granted or revoked.");
        }

        JSONObject meta = getSafMetadata(srcTreeUriStr, srcDocumentId);
        if (!meta.optBoolean("ok", false)) {
            return meta;
        }
        if (meta.optBoolean("isDirectory", false)) {
            return errorJson("UNSUPPORTED_OPERATION", "copySafToInternal expects a file document, not a directory.");
        }
        long expectedSize = meta.optLong("size", -1L);
        File parentDir = destFile.getParentFile();
        if (!parentDir.exists() && !parentDir.mkdirs()) {
            return errorJson("IO_ERROR", "Unable to create destination directory.");
        }
        if (expectedSize > 0) {
            try {
                StatFs stat = new StatFs(parentDir.getAbsolutePath());
                if (stat.getAvailableBytes() < expectedSize) {
                    return errorJson("INSUFFICIENT_SPACE", "Not enough available space on internal storage.");
                }
            } catch (Exception ignored) {}
        }

        File tempFile = new File(parentDir, buildTempTransferName(destFile.getName()));
        Uri srcUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, srcDocumentId.trim());
        long totalCopied = 0L;
        try {
            MessageDigest srcDigest = verifyChecksum ? MessageDigest.getInstance("SHA-256") : null;
            try (
                InputStream is = appContext.getContentResolver().openInputStream(srcUri);
                FileOutputStream fos = new FileOutputStream(tempFile)
            ) {
                if (is == null) {
                    return errorJson("DEVICE_DISCONNECTED", "Source SAF document could not be opened.");
                }
                byte[] buf = new byte[STREAM_BUFFER_BYTES];
                int n;
                while ((n = is.read(buf)) != -1) {
                    if (isTransferCancelled(transferId)) {
                        throw new InterruptedException("Transfer cancelled by user.");
                    }
                    fos.write(buf, 0, n);
                    if (srcDigest != null) srcDigest.update(buf, 0, n);
                    totalCopied += n;
                }
                fos.getFD().sync();
            }

            long tempLen = tempFile.length();
            String srcSha = srcDigest != null ? bytesToHex(srcDigest.digest()) : null;
            String dstSha = verifyChecksum ? computeFileSha256(tempFile) : null;
            if (!verifyTransferIntegrity(expectedSize > 0 ? expectedSize : totalCopied, tempLen, srcSha, dstSha)) {
                tempFile.delete();
                return errorJson("VERIFICATION_FAILED", "Destination verification failed (size or checksum mismatch).");
            }

            File finalDestFile = resolveNonOverwritingLocalFile(destFile);
            if (!tempFile.renameTo(finalDestFile)) {
                tempFile.delete();
                return errorJson("IO_ERROR", "Failed to finalize copied destination file.");
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("bytesCopied", totalCopied);
            res.put("verified", true);
            res.put("renamedOnCollision", !finalDestFile.equals(destFile));
            if (dstSha != null) res.put("sha256", dstSha);
            res.put("destinationPath", finalDestFile.getAbsolutePath());
            return res;
        } catch (InterruptedException cancelled) {
            tempFile.delete();
            return errorJson("CANCELLED", "Copy cancelled; temporary destination cleaned up.");
        } catch (SecurityException sec) {
            tempFile.delete();
            return errorJson("PERMISSION_REVOKED", "SAF permission was revoked during transfer.");
        } catch (IOException io) {
            tempFile.delete();
            return errorJson("DEVICE_DISCONNECTED", "Removable storage disconnected or I/O error during copy.");
        } catch (Exception e) {
            tempFile.delete();
            return errorJson("COPY_FAILED", "Failed to copy SAF file to internal storage.");
        } finally {
            clearCancelledTransfer(transferId);
        }
    }

    /**
     * Safe streaming copy from an approved local file to a SAF destination directory:
     * creates temporary SAF document -> streams 64 KB chunks -> verifies byte count & optional SHA-256 ->
     * renames temporary SAF document to final name (or cleans temp on error).
     */
    public JSONObject copyInternalToSaf(
        String transferId,
        File sourceFile,
        String destTreeUriStr,
        String destParentDocId,
        String destFileName,
        String mimeType,
        boolean verifyChecksum
    ) {
        if (sourceFile == null || !sourceFile.exists() || !sourceFile.isFile()) {
            return errorJson("NOT_FOUND", "Source local file does not exist.");
        }
        if (destTreeUriStr == null || !destTreeUriStr.trim().startsWith("content://") || !isValidEntryName(destFileName)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF destination tree URI and file name are required.");
        }
        Uri destTreeUri = Uri.parse(destTreeUriStr.trim());
        if (!hasPersistedPermission(destTreeUri, true)) {
            return errorJson("PERMISSION_DENIED", "SAF write permission is not granted for this destination.");
        }

        String parentId = (destParentDocId != null && !destParentDocId.trim().isEmpty())
            ? destParentDocId.trim()
            : DocumentsContract.getTreeDocumentId(destTreeUri);
        if (!isValidSafDocumentId(parentId)) {
            return errorJson("INVALID_ARGUMENT", "Invalid SAF destination parent document ID.");
        }

        ContentResolver cr = appContext.getContentResolver();
        Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(destTreeUri, parentId);
        String resolvedMime = (mimeType == null || mimeType.trim().isEmpty()) ? "application/octet-stream" : mimeType.trim();
        String tempName = buildTempTransferName(destFileName);
        Uri tempDocUri = null;
        long expectedBytes = sourceFile.length();
        long copiedBytes = 0L;

        try {
            tempDocUri = DocumentsContract.createDocument(cr, parentUri, resolvedMime, tempName);
            if (tempDocUri == null) {
                return errorJson("UNSUPPORTED_OPERATION", "Destination SAF provider declined document creation.");
            }
            MessageDigest srcDigest = verifyChecksum ? MessageDigest.getInstance("SHA-256") : null;
            try (
                FileInputStream fis = new FileInputStream(sourceFile);
                OutputStream os = cr.openOutputStream(tempDocUri, "w")
            ) {
                if (os == null) {
                    deleteQuietly(cr, tempDocUri);
                    return errorJson("DEVICE_DISCONNECTED", "Unable to open SAF destination stream.");
                }
                byte[] buf = new byte[STREAM_BUFFER_BYTES];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    if (isTransferCancelled(transferId)) {
                        throw new InterruptedException("Transfer cancelled by user.");
                    }
                    os.write(buf, 0, n);
                    if (srcDigest != null) srcDigest.update(buf, 0, n);
                    copiedBytes += n;
                }
                os.flush();
            }

            // Re-read destination size / optional checksum for integrity verification
            String srcSha = srcDigest != null ? bytesToHex(srcDigest.digest()) : null;
            long verifiedSize = querySafDocumentSize(cr, tempDocUri);
            String dstSha = verifyChecksum ? computeSafSha256(cr, tempDocUri) : null;
            if (!verifyTransferIntegrity(expectedBytes, verifiedSize >= 0 ? verifiedSize : copiedBytes, srcSha, dstSha)) {
                deleteQuietly(cr, tempDocUri);
                return errorJson("VERIFICATION_FAILED", "SAF destination integrity verification failed.");
            }

            // Finalize by renaming temporary SAF document to target name
            Uri finalUri = DocumentsContract.renameDocument(cr, tempDocUri, destFileName.trim());
            if (finalUri == null) {
                deleteQuietly(cr, tempDocUri);
                return errorJson("FINALIZE_FAILED", "Unable to finalize temporary SAF destination file.");
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("bytesCopied", copiedBytes);
            res.put("verified", true);
            res.put("documentId", DocumentsContract.getDocumentId(finalUri));
            res.put("uri", finalUri.toString());
            if (dstSha != null) res.put("sha256", dstSha);
            return res;
        } catch (InterruptedException cancelled) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("CANCELLED", "Transfer cancelled; temporary SAF file cleaned up.");
        } catch (SecurityException sec) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("PERMISSION_REVOKED", "SAF write permission was revoked during transfer.");
        } catch (IOException io) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("DEVICE_DISCONNECTED", "Removable storage disconnected or full during write.");
        } catch (Exception e) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("COPY_FAILED", "Failed to copy file to SAF storage.");
        } finally {
            clearCancelledTransfer(transferId);
        }
    }

    /**
     * Cross-SAF streaming copy (SD <-> USB or folder-to-folder across SAF trees).
     */
    public JSONObject copyBetweenSaf(
        String transferId,
        String srcTreeUriStr,
        String srcDocumentId,
        String dstTreeUriStr,
        String dstParentDocId,
        String dstFileName,
        boolean verifyChecksum
    ) {
        if (srcTreeUriStr == null || !srcTreeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(srcDocumentId)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF source tree URI and document ID are required.");
        }
        if (dstTreeUriStr == null || !dstTreeUriStr.trim().startsWith("content://") || !isValidEntryName(dstFileName)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF destination tree URI and file name are required.");
        }
        Uri srcTree = Uri.parse(srcTreeUriStr.trim());
        Uri dstTree = Uri.parse(dstTreeUriStr.trim());
        if (!hasPersistedPermission(srcTree, false)) {
            return errorJson("PERMISSION_REVOKED", "Source SAF read permission not granted or revoked.");
        }
        if (!hasPersistedPermission(dstTree, true)) {
            return errorJson("PERMISSION_DENIED", "Destination SAF write permission not granted.");
        }

        JSONObject meta = getSafMetadata(srcTreeUriStr, srcDocumentId);
        if (!meta.optBoolean("ok", false)) return meta;
        if (meta.optBoolean("isDirectory", false)) {
            return errorJson("UNSUPPORTED_OPERATION", "Recursive SAF directory copy must copy files item-by-item via the Operation Center.");
        }
        long expectedBytes = meta.optLong("size", -1L);
        String mime = meta.optString("mimeType", "application/octet-stream");
        String resolvedDstParent = (dstParentDocId != null && !dstParentDocId.trim().isEmpty())
            ? dstParentDocId.trim()
            : DocumentsContract.getTreeDocumentId(dstTree);
        if (!isValidSafDocumentId(resolvedDstParent)) {
            return errorJson("INVALID_ARGUMENT", "Invalid destination SAF parent document ID.");
        }

        ContentResolver cr = appContext.getContentResolver();
        Uri srcUri = DocumentsContract.buildDocumentUriUsingTree(srcTree, srcDocumentId.trim());
        Uri dstParentUri = DocumentsContract.buildDocumentUriUsingTree(dstTree, resolvedDstParent);
        Uri tempDocUri = null;
        long copiedBytes = 0L;

        try {
            tempDocUri = DocumentsContract.createDocument(cr, dstParentUri, mime, buildTempTransferName(dstFileName));
            if (tempDocUri == null) {
                return errorJson("UNSUPPORTED_OPERATION", "Destination SAF provider declined document creation.");
            }
            MessageDigest srcDigest = verifyChecksum ? MessageDigest.getInstance("SHA-256") : null;
            try (
                InputStream is = cr.openInputStream(srcUri);
                OutputStream os = cr.openOutputStream(tempDocUri, "w")
            ) {
                if (is == null || os == null) {
                    deleteQuietly(cr, tempDocUri);
                    return errorJson("DEVICE_DISCONNECTED", "Unable to open SAF streams; storage may be disconnected.");
                }
                byte[] buf = new byte[STREAM_BUFFER_BYTES];
                int n;
                while ((n = is.read(buf)) != -1) {
                    if (isTransferCancelled(transferId)) {
                        throw new InterruptedException("Transfer cancelled by user.");
                    }
                    os.write(buf, 0, n);
                    if (srcDigest != null) srcDigest.update(buf, 0, n);
                    copiedBytes += n;
                }
                os.flush();
            }

            String srcSha = srcDigest != null ? bytesToHex(srcDigest.digest()) : null;
            long verifiedSize = querySafDocumentSize(cr, tempDocUri);
            String dstSha = verifyChecksum ? computeSafSha256(cr, tempDocUri) : null;
            if (!verifyTransferIntegrity(expectedBytes > 0 ? expectedBytes : copiedBytes, verifiedSize >= 0 ? verifiedSize : copiedBytes, srcSha, dstSha)) {
                deleteQuietly(cr, tempDocUri);
                return errorJson("VERIFICATION_FAILED", "Cross-SAF destination integrity check failed.");
            }

            Uri finalUri = DocumentsContract.renameDocument(cr, tempDocUri, dstFileName.trim());
            if (finalUri == null) {
                deleteQuietly(cr, tempDocUri);
                return errorJson("FINALIZE_FAILED", "Unable to finalize destination SAF file.");
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("bytesCopied", copiedBytes);
            res.put("verified", true);
            res.put("documentId", DocumentsContract.getDocumentId(finalUri));
            res.put("uri", finalUri.toString());
            if (dstSha != null) res.put("sha256", dstSha);
            return res;
        } catch (InterruptedException cancelled) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("CANCELLED", "Cross-SAF copy cancelled; temporary file removed.");
        } catch (SecurityException sec) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("PERMISSION_REVOKED", "SAF permission was revoked during copy.");
        } catch (IOException io) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("DEVICE_DISCONNECTED", "Removable storage disconnected during cross-SAF copy.");
        } catch (Exception e) {
            deleteQuietly(cr, tempDocUri);
            return errorJson("COPY_FAILED", "Cross-SAF copy failed.");
        } finally {
            clearCancelledTransfer(transferId);
        }
    }

    /**
     * Safe SAF move:
     * 1. Uses provider-native DocumentsContract.moveDocument ONLY if same tree AND FLAG_SUPPORTS_MOVE.
     * 2. Otherwise executes copyBetweenSaf -> verify -> finalize -> delete source.
     * 3. Never deletes source before destination is verified & finalized.
     * 4. If post-copy source deletion fails, reports ok=true, completedWithWarnings=true, sourceRemains=true.
     */
    public JSONObject moveSafItem(
        String transferId,
        String srcTreeUriStr,
        String srcParentDocId,
        String srcDocumentId,
        String dstTreeUriStr,
        String dstParentDocId,
        String dstFileName,
        boolean verifyChecksum
    ) {
        if (srcTreeUriStr == null || !srcTreeUriStr.trim().startsWith("content://") || !isValidSafDocumentId(srcDocumentId)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF source tree URI and document ID are required.");
        }
        if (dstTreeUriStr == null || !dstTreeUriStr.trim().startsWith("content://") || !isValidEntryName(dstFileName)) {
            return errorJson("INVALID_ARGUMENT", "Valid SAF destination tree URI and file name are required.");
        }

        Uri srcTree = Uri.parse(srcTreeUriStr.trim());
        Uri dstTree = Uri.parse(dstTreeUriStr.trim());
        if (!hasPersistedPermission(srcTree, true) || !hasPersistedPermission(dstTree, true)) {
            return errorJson("PERMISSION_DENIED", "SAF write permission is required on both source and destination to move.");
        }

        JSONObject meta = getSafMetadata(srcTreeUriStr, srcDocumentId);
        if (!meta.optBoolean("ok", false)) return meta;
        JSONObject caps = meta.optJSONObject("capabilities");
        boolean providerSupportsMove = caps != null && caps.optBoolean("supportsMove", false);

        ContentResolver cr = appContext.getContentResolver();
        boolean sameTree = srcTree.equals(dstTree);
        String resolvedDstParent = (dstParentDocId != null && !dstParentDocId.trim().isEmpty())
            ? dstParentDocId.trim()
            : DocumentsContract.getTreeDocumentId(dstTree);

        // Attempt provider-native move ONLY when same-tree AND provider declares FLAG_SUPPORTS_MOVE
        if (
            sameTree
                && providerSupportsMove
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                && srcParentDocId != null
                && !srcParentDocId.trim().isEmpty()
                && isValidSafDocumentId(srcParentDocId)
                && isValidSafDocumentId(resolvedDstParent)
        ) {
            try {
                Uri srcDocUri = DocumentsContract.buildDocumentUriUsingTree(srcTree, srcDocumentId.trim());
                Uri srcParentUri = DocumentsContract.buildDocumentUriUsingTree(srcTree, srcParentDocId.trim());
                Uri dstParentUri = DocumentsContract.buildDocumentUriUsingTree(dstTree, resolvedDstParent);
                Uri moved = DocumentsContract.moveDocument(cr, srcDocUri, srcParentUri, dstParentUri);
                if (moved != null) {
                    JSONObject res = new JSONObject();
                    res.put("ok", true);
                    res.put("atomicMove", true);
                    res.put("sourceDeleted", true);
                    res.put("sourceRemains", false);
                    res.put("documentId", DocumentsContract.getDocumentId(moved));
                    res.put("uri", moved.toString());
                    return res;
                }
            } catch (Exception ignored) {
                // Fall back to safe copy-verify-delete below
            }
        }

        // Safe fallback: copy -> verify -> finalize -> delete source
        JSONObject copyRes = copyBetweenSaf(
            transferId,
            srcTreeUriStr,
            srcDocumentId,
            dstTreeUriStr,
            resolvedDstParent,
            dstFileName,
            verifyChecksum
        );
        if (!copyRes.optBoolean("ok", false)) {
            return copyRes;
        }

        // Only now delete source after destination succeeded & verified
        boolean deleted = false;
        try {
            Uri srcDocUri = DocumentsContract.buildDocumentUriUsingTree(srcTree, srcDocumentId.trim());
            deleted = DocumentsContract.deleteDocument(cr, srcDocUri);
        } catch (Exception ignored) {
            deleted = false;
        }

        try {
            copyRes.put("atomicMove", false);
            copyRes.put("sourceDeleted", deleted);
            copyRes.put("sourceRemains", !deleted);
            if (!deleted) {
                copyRes.put("completedWithWarnings", true);
                copyRes.put(
                    "warning",
                    "Copy succeeded and destination was verified, but source item could not be deleted and still remains."
                );
            }
        } catch (Exception ignored) {}
        return copyRes;
    }

    private long querySafDocumentSize(ContentResolver cr, Uri docUri) {
        try (Cursor c = cr.query(docUri, new String[]{DocumentsContract.Document.COLUMN_SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) {
                return c.getLong(0);
            }
        } catch (Exception ignored) {}
        return -1L;
    }

    private String computeFileSha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[STREAM_BUFFER_BYTES];
            int n;
            while ((n = fis.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        }
        return bytesToHex(md.digest());
    }

    private String computeSafSha256(ContentResolver cr, Uri docUri) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream is = cr.openInputStream(docUri)) {
            if (is == null) throw new IOException("Unable to re-open SAF destination for SHA-256 verification.");
            byte[] buf = new byte[STREAM_BUFFER_BYTES];
            int n;
            while ((n = is.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        }
        return bytesToHex(md.digest());
    }

    private void deleteQuietly(ContentResolver cr, Uri uri) {
        if (uri == null) return;
        try {
            DocumentsContract.deleteDocument(cr, uri);
        } catch (Exception ignored) {}
    }

    private JSONObject errorJson(String code, String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("errorCode", code);
            obj.put("error", message);
        } catch (Exception ignored) {}
        return obj;
    }
}
