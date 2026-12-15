package com.nexus.filemanager;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Real Android Scoped Storage MediaStore indexer using ContentResolver.
 *
 * - Coexists alongside Storage Access Framework (SAF); never replaces SAF tree browsing.
 * - Handles API-level runtime permissions accurately across Android 6-12 (READ_EXTERNAL_STORAGE),
 *   Android 13 (READ_MEDIA_IMAGES/VIDEO/AUDIO), Android 14+ (READ_MEDIA_VISUAL_USER_SELECTED partial access),
 *   and MANAGE_EXTERNAL_STORAGE.
 * - Uses parameterized SQL selections, proper pagination (QUERY_ARG_LIMIT/OFFSET on API 26+),
 *   deduplication by canonical content:// URI, and excludes trashed/pending/deleted items.
 */
public final class MediaStoreIndexer {
    public static final int DEFAULT_PAGE_LIMIT = 60;
    public static final int MAX_PAGE_LIMIT = 200;

    private static final String[] DOCUMENT_MIME_TYPES = new String[]{
        "application/pdf",
        "text/plain",
        "text/csv",
        "text/markdown",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/rtf",
        "application/epub+zip",
        "application/json",
        "application/xml",
        "application/zip",
        "application/x-tar",
        "application/gzip"
    };

    private MediaStoreIndexer() {}

    public static String normalizeCategory(String raw) {
        if (raw == null) return "images";
        String lower = raw.trim().toLowerCase(Locale.US);
        switch (lower) {
            case "image":
            case "images":
            case "photos":
                return "images";
            case "video":
            case "videos":
                return "videos";
            case "audio":
            case "music":
                return "audio";
            case "document":
            case "documents":
            case "docs":
                return "documents";
            case "download":
            case "downloads":
                return "downloads";
            default:
                return "images";
        }
    }

    public static int clampLimit(int requested) {
        if (requested <= 0) return DEFAULT_PAGE_LIMIT;
        return Math.min(requested, MAX_PAGE_LIMIT);
    }

    public static int clampOffset(int requested) {
        return Math.max(0, requested);
    }

    @SuppressLint("InlinedApi")
    public static String[] getRequiredPermissionsForCategory(String category, int sdkInt) {
        String norm = normalizeCategory(category);
        if (sdkInt >= 34) { // Android 14+ (API 34)
            switch (norm) {
                case "images":
                    return new String[]{
                        Manifest.permission.READ_MEDIA_IMAGES,
                        Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
                    };
                case "videos":
                    return new String[]{
                        Manifest.permission.READ_MEDIA_VIDEO,
                        Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
                    };
                case "audio":
                    return new String[]{ Manifest.permission.READ_MEDIA_AUDIO };
                default:
                    return new String[]{
                        Manifest.permission.READ_MEDIA_IMAGES,
                        Manifest.permission.READ_MEDIA_VIDEO,
                        Manifest.permission.READ_MEDIA_AUDIO,
                        Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
                    };
            }
        }
        if (sdkInt >= 33) { // Android 13 (API 33)
            switch (norm) {
                case "images":
                    return new String[]{ Manifest.permission.READ_MEDIA_IMAGES };
                case "videos":
                    return new String[]{ Manifest.permission.READ_MEDIA_VIDEO };
                case "audio":
                    return new String[]{ Manifest.permission.READ_MEDIA_AUDIO };
                default:
                    return new String[]{
                        Manifest.permission.READ_MEDIA_IMAGES,
                        Manifest.permission.READ_MEDIA_VIDEO,
                        Manifest.permission.READ_MEDIA_AUDIO
                    };
            }
        }
        return new String[]{ Manifest.permission.READ_EXTERNAL_STORAGE };
    }

    public static String evaluateCategoryPermissionState(@NonNull Context context, String category) {
        String norm = normalizeCategory(category);
        boolean hasAllFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
        if (hasAllFiles) return "granted";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean hasImages = hasPermission(context, Manifest.permission.READ_MEDIA_IMAGES);
            boolean hasVideo = hasPermission(context, Manifest.permission.READ_MEDIA_VIDEO);
            boolean hasAudio = hasPermission(context, Manifest.permission.READ_MEDIA_AUDIO);
            boolean hasPartialVisual = Build.VERSION.SDK_INT >= 34
                && hasPermission(context, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);

            switch (norm) {
                case "images":
                    return hasImages ? "granted" : (hasPartialVisual ? "partial" : "denied");
                case "videos":
                    return hasVideo ? "granted" : (hasPartialVisual ? "partial" : "denied");
                case "audio":
                    return hasAudio ? "granted" : "denied";
                case "downloads":
                case "documents":
                    // On Android 11+, scoped MediaStore exposes app-created & accessible downloads/docs;
                    // full cross-app document visibility requires All Files Access or SAF.
                    return "partial";
                default:
                    return "denied";
            }
        }

        boolean hasLegacyRead = hasPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE);
        return hasLegacyRead ? "granted" : "denied";
    }

    public static JSONObject getPermissionStatusJson(@NonNull Context context) {
        JSONObject res = new JSONObject();
        try {
            boolean hasAllFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
            res.put("ok", true);
            res.put("sdkInt", Build.VERSION.SDK_INT);
            res.put("allFilesAccess", hasAllFiles);
            res.put("images", evaluateCategoryPermissionState(context, "images"));
            res.put("videos", evaluateCategoryPermissionState(context, "videos"));
            res.put("audio", evaluateCategoryPermissionState(context, "audio"));
            res.put("documents", evaluateCategoryPermissionState(context, "documents"));
            res.put("downloads", evaluateCategoryPermissionState(context, "downloads"));
            return res;
        } catch (Exception e) {
            return errorObj("Unable to inspect MediaStore permissions.");
        }
    }

    public static JSONObject queryCategory(
        @NonNull Context context,
        String rawCategory,
        int rawLimit,
        int rawOffset,
        String rawSearch
    ) {
        String category = normalizeCategory(rawCategory);
        int limit = clampLimit(rawLimit);
        int offset = clampOffset(rawOffset);
        String search = rawSearch != null ? rawSearch.trim() : "";

        String permState = evaluateCategoryPermissionState(context, category);
        if ("denied".equals(permState)) {
            JSONObject denied = new JSONObject();
            try {
                denied.put("ok", false);
                denied.put("category", category);
                denied.put("permissionState", "denied");
                denied.put("items", new JSONArray());
                denied.put("totalCount", 0);
                denied.put("hasMore", false);
                denied.put("error", "Media permission denied for " + category + ". Grant access to index device media.");
            } catch (Exception ignored) {}
            return denied;
        }

        Uri collectionUri = resolveCollectionUri(category);
        if (collectionUri == null) {
            return errorObj("MediaStore collection unavailable on Android API " + Build.VERSION.SDK_INT + ".");
        }

        List<String> projectionList = new ArrayList<>(Arrays.asList(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.DATE_ADDED
        ));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projectionList.add(MediaStore.MediaColumns.RELATIVE_PATH);
            projectionList.add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
        }
        if ("images".equals(category) || "videos".equals(category)) {
            projectionList.add(MediaStore.MediaColumns.WIDTH);
            projectionList.add(MediaStore.MediaColumns.HEIGHT);
        }
        if ("videos".equals(category) || "audio".equals(category)) {
            projectionList.add(MediaStore.MediaColumns.DURATION);
        }
        // Include DATA only as an optional fallback for stale-entry checks when accessible
        projectionList.add(MediaStore.MediaColumns.DATA);

        String[] projection = projectionList.toArray(new String[0]);

        StringBuilder selection = new StringBuilder();
        List<String> selectionArgs = new ArrayList<>();
        selection.append(MediaStore.MediaColumns.DISPLAY_NAME).append(" IS NOT NULL");

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            selection.append(" AND ").append(MediaStore.MediaColumns.IS_PENDING).append(" = 0");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            selection.append(" AND ").append(MediaStore.MediaColumns.IS_TRASHED).append(" = 0");
        }

        if ("documents".equals(category)) {
            selection.append(" AND ").append(MediaStore.MediaColumns.MIME_TYPE).append(" IN (");
            for (int i = 0; i < DOCUMENT_MIME_TYPES.length; i++) {
                if (i > 0) selection.append(",");
                selection.append("?");
                selectionArgs.add(DOCUMENT_MIME_TYPES[i]);
            }
            selection.append(")");
        } else if ("downloads".equals(category) && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            selection.append(" AND LOWER(").append(MediaStore.MediaColumns.DATA).append(") LIKE ?");
            selectionArgs.add("%/download/%");
        }

        if (!search.isEmpty()) {
            String escapedSearch = search
                .toLowerCase(Locale.US)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
            selection.append(" AND LOWER(").append(MediaStore.MediaColumns.DISPLAY_NAME).append(") LIKE ? ESCAPE '\\'");
            selectionArgs.add("%" + escapedSearch + "%");
        }

        String[] argsArr = selectionArgs.toArray(new String[0]);
        ContentResolver resolver = context.getContentResolver();
        JSONArray items = new JSONArray();
        Set<String> seenUris = new LinkedHashSet<>();
        int totalCount = 0;
        boolean hasMore = false;

        try {
            // Count total matching items cleanly for accurate pagination metadata
            try (Cursor countCursor = resolver.query(
                collectionUri,
                new String[]{ MediaStore.MediaColumns._ID },
                selection.toString(),
                argsArr,
                null
            )) {
                if (countCursor != null) {
                    totalCount = countCursor.getCount();
                }
            }

            Cursor cursor;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Bundle queryArgs = new Bundle();
                queryArgs.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection.toString());
                queryArgs.putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, argsArr);
                queryArgs.putStringArray(
                    ContentResolver.QUERY_ARG_SORT_COLUMNS,
                    new String[]{ MediaStore.MediaColumns.DATE_MODIFIED }
                );
                queryArgs.putInt(
                    ContentResolver.QUERY_ARG_SORT_DIRECTION,
                    ContentResolver.QUERY_SORT_DIRECTION_DESCENDING
                );
                queryArgs.putInt(ContentResolver.QUERY_ARG_LIMIT, limit + 1);
                queryArgs.putInt(ContentResolver.QUERY_ARG_OFFSET, offset);
                cursor = resolver.query(collectionUri, projection, queryArgs, null);
            } else {
                String sortOrder = MediaStore.MediaColumns.DATE_MODIFIED + " DESC";
                cursor = resolver.query(collectionUri, projection, selection.toString(), argsArr, sortOrder);
            }

            if (cursor != null) {
                try {
                    int idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
                    int nameCol = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
                    int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
                    int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
                    int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
                    int addCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_ADDED);
                    int relCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                        : -1;
                    int bucketCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? cursor.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
                        : -1;
                    int durCol = cursor.getColumnIndex(MediaStore.MediaColumns.DURATION);
                    int widthCol = cursor.getColumnIndex(MediaStore.MediaColumns.WIDTH);
                    int heightCol = cursor.getColumnIndex(MediaStore.MediaColumns.HEIGHT);
                    int dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);

                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && offset > 0) {
                        if (!cursor.moveToPosition(offset - 1)) {
                            // Offset past end
                            cursor.moveToLast();
                        }
                    }

                    int collected = 0;
                    while (cursor.moveToNext()) {
                        if (collected >= limit) {
                            hasMore = true;
                            break;
                        }
                        if (idCol < 0 || nameCol < 0) continue;

                        long mediaId = cursor.getLong(idCol);
                        String displayName = cursor.getString(nameCol);
                        if (displayName == null || displayName.trim().isEmpty()) continue;

                        Uri contentUri = ContentUris.withAppendedId(collectionUri, mediaId);
                        String uriStr = contentUri.toString();
                        if (!seenUris.add(uriStr)) continue; // Deduplicate

                        String rawPath = dataCol >= 0 ? cursor.getString(dataCol) : null;
                        // Skip demonstrably deleted files when path is readable on-disk
                        if (rawPath != null && !rawPath.isEmpty()) {
                            File diskCheck = new File(rawPath);
                            if (diskCheck.getParentFile() != null
                                && diskCheck.getParentFile().canRead()
                                && !diskCheck.exists()) {
                                continue;
                            }
                        }

                        String relPath = relCol >= 0 ? cursor.getString(relCol) : "";
                        if (relPath == null) relPath = "";
                        String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "application/octet-stream";
                        if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                        long size = sizeCol >= 0 ? Math.max(0L, cursor.getLong(sizeCol)) : 0L;
                        long dateModSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                        long dateAddSec = addCol >= 0 ? cursor.getLong(addCol) : 0L;
                        long modifiedMs = dateModSec > 0 ? dateModSec * 1000L : System.currentTimeMillis();
                        long addedMs = dateAddSec > 0 ? dateAddSec * 1000L : modifiedMs;
                        String bucket = bucketCol >= 0 ? cursor.getString(bucketCol) : "";

                        JSONObject item = new JSONObject();
                        item.put("id", "mediastore:" + category + ":" + mediaId);
                        item.put("mediaId", mediaId);
                        item.put("contentUri", uriStr);
                        item.put("name", displayName);
                        item.put("relativePath", relPath);
                        item.put("path", relPath.isEmpty() ? displayName : (relPath.endsWith("/") ? relPath + displayName : relPath + "/" + displayName));
                        item.put("mimeType", mime);
                        item.put("size", size);
                        item.put("modifiedAt", modifiedMs);
                        item.put("dateAdded", addedMs);
                        item.put("bucketName", bucket != null ? bucket : "");
                        item.put("category", category);
                        item.put("source", "mediastore");
                        if (durCol >= 0 && !cursor.isNull(durCol)) {
                            item.put("durationMs", Math.max(0L, cursor.getLong(durCol)));
                        }
                        if (widthCol >= 0 && !cursor.isNull(widthCol)) {
                            item.put("width", Math.max(0, cursor.getInt(widthCol)));
                        }
                        if (heightCol >= 0 && !cursor.isNull(heightCol)) {
                            item.put("height", Math.max(0, cursor.getInt(heightCol)));
                        }

                        items.put(item);
                        collected++;
                    }
                } finally {
                    cursor.close();
                }
            }

            if (!hasMore && offset + items.length() < totalCount) {
                hasMore = true;
            }

            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("category", category);
            res.put("permissionState", permState);
            res.put("items", items);
            res.put("totalCount", totalCount);
            res.put("limit", limit);
            res.put("offset", offset);
            res.put("hasMore", hasMore);
            return res;
        } catch (SecurityException secEx) {
            JSONObject denied = new JSONObject();
            try {
                denied.put("ok", false);
                denied.put("category", category);
                denied.put("permissionState", "denied");
                denied.put("items", new JSONArray());
                denied.put("totalCount", 0);
                denied.put("hasMore", false);
                denied.put("error", "MediaStore permission revoked or denied: " + secEx.getMessage());
            } catch (Exception ignored) {}
            return denied;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "MediaStore query failed.");
        }
    }

    public static JSONObject getCategoryCounts(@NonNull Context context) {
        JSONObject res = new JSONObject();
        try {
            String[] categories = new String[]{ "images", "videos", "audio", "documents", "downloads" };
            JSONObject counts = new JSONObject();
            for (String cat : categories) {
                JSONObject catInfo = new JSONObject();
                String perm = evaluateCategoryPermissionState(context, cat);
                catInfo.put("permissionState", perm);
                if ("denied".equals(perm)) {
                    catInfo.put("count", 0);
                    catInfo.put("totalBytes", 0L);
                } else {
                    long[] stats = computeCategoryTotals(context, cat);
                    catInfo.put("count", stats[0]);
                    catInfo.put("totalBytes", stats[1]);
                }
                counts.put(cat, catInfo);
            }
            res.put("ok", true);
            res.put("categories", counts);
            return res;
        } catch (Exception e) {
            return errorObj(e.getMessage() != null ? e.getMessage() : "Unable to read MediaStore counts.");
        }
    }

    private static long[] computeCategoryTotals(Context context, String category) {
        long[] totals = new long[]{ 0L, 0L };
        Uri uri = resolveCollectionUri(category);
        if (uri == null) return totals;

        StringBuilder selection = new StringBuilder();
        List<String> args = new ArrayList<>();
        selection.append(MediaStore.MediaColumns.DISPLAY_NAME).append(" IS NOT NULL");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            selection.append(" AND ").append(MediaStore.MediaColumns.IS_PENDING).append(" = 0");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            selection.append(" AND ").append(MediaStore.MediaColumns.IS_TRASHED).append(" = 0");
        }
        if ("documents".equals(category)) {
            selection.append(" AND ").append(MediaStore.MediaColumns.MIME_TYPE).append(" IN (");
            for (int i = 0; i < DOCUMENT_MIME_TYPES.length; i++) {
                if (i > 0) selection.append(",");
                selection.append("?");
                args.add(DOCUMENT_MIME_TYPES[i]);
            }
            selection.append(")");
        } else if ("downloads".equals(category) && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            selection.append(" AND LOWER(").append(MediaStore.MediaColumns.DATA).append(") LIKE ?");
            args.add("%/download/%");
        }

        Set<Long> seenIds = new HashSet<>();
        try (Cursor c = context.getContentResolver().query(
            uri,
            new String[]{ MediaStore.MediaColumns._ID, MediaStore.MediaColumns.SIZE },
            selection.toString(),
            args.toArray(new String[0]),
            null
        )) {
            if (c != null) {
                int idIdx = c.getColumnIndex(MediaStore.MediaColumns._ID);
                int sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
                while (c.moveToNext()) {
                    long id = idIdx >= 0 ? c.getLong(idIdx) : -1L;
                    if (id >= 0 && !seenIds.add(id)) continue;
                    totals[0]++;
                    if (sizeIdx >= 0 && !c.isNull(sizeIdx)) {
                        totals[1] += Math.max(0L, c.getLong(sizeIdx));
                    }
                }
            }
        } catch (Exception ignored) {}
        return totals;
    }

    private static Uri resolveCollectionUri(String category) {
        switch (category) {
            case "images":
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            case "videos":
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            case "audio":
                return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                    : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            case "downloads":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    return MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL);
                }
                return MediaStore.Files.getContentUri("external");
            case "documents":
                return MediaStore.Files.getContentUri("external");
            default:
                return null;
        }
    }

    private static boolean hasPermission(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private static JSONObject errorObj(String msg) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("error", msg);
        } catch (Exception ignored) {}
        return obj;
    }
}
