# Physical Android Device Verification Report — ZManager

> **STRICT HONESTY STATEMENT:** No physical Android device or Android emulator is attached to this Linux CI/container environment. Therefore, **zero physical-device test cases were executed here**. Every hardware- and Android-OS-dependent test case below is explicitly marked **`NOT TESTED — physical device required`**. CI/JVM unit tests (`40/40` Android JVM + `238/238` Node/TS) verify logic only and **do not** substitute for real Android device verification.

---

## 1. Build & Device Metadata

| Field | Value |
| --- | --- |
| **Application Name / ID** | ZManager (`com.nexus.filemanager`) |
| **App Version / `versionCode`** | `v2.10.0` / `versionCode 28` |
| **Build Artifact (CI Debug Only — Not Production)** | `android/app/build/outputs/apk/debug/app-debug.apk` (`8.2 MB`) |
| **Debug APK SHA-256** | `496528c90bc0edb37c572cdbcd48bed6cd3ca579f64fd6e41cf1f5f0ca8bb327` |
| **SDK Targets (`aapt2 dump badging`)** | `minSdkVersion 23`, `targetSdkVersion 35`, `compileSdkVersion 35` |
| **Test Date** | `2026-12-15` (Report & test plan prepared; physical execution pending) |
| **Device Manufacturer / Model** | `NOT ATTACHED — physical device required (target: Android 11, 13, 14, 15)` |
| **Android Version / API Level** | `NOT ATTACHED — physical device required` |
| **Overall Physical-Device Status** | **`NOT TESTED — physical device required` (47/47 cases pending real device QA)** |

---

## 2. Physical Android Device Test Matrix

### 2.1 Storage and SAF (`DEV-SAF-01` – `DEV-SAF-11`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-SAF-01` | First-run permission selection | Fresh-install APK; launch app; decline All Files Access, then select media/SAF access. | App functions in scoped mode without nagging or crashing; clearly labels App-Private vs Shared storage. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-02` | Internal shared storage & Android media access | Grant `READ_MEDIA_IMAGES`/`VIDEO`/`AUDIO` (or `READ_MEDIA_VISUAL_USER_SELECTED` on Android 14+) and browse Images, Videos, Audio, Documents, Downloads. | Real MediaStore pagination loads items accurately per granted permission scope. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-03` | User-selected arbitrary folder | Tap Add SAF Folder; select a user folder (e.g., `Documents/Work`) via `ACTION_OPEN_DOCUMENT_TREE`. | Persisted tree URI granted; directory listing and file read/write succeed via `DocumentFile`/`DocumentsContract`. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-04` | Persisted folder access after app restart | Force-stop ZManager from Android App Info and relaunch; open the previously granted SAF folder. | `takePersistableUriPermission` grant survives restart; files load without re-prompting. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-05` | Revoked grant behavior | Revoke storage/SAF permission in Android Settings while app is backgrounded; resume app and access folder. | App detects revocation cleanly, invalidates cache, reports permission error, and offers re-authorization without crashing. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-06` | Renamed/moved folder behavior | Rename or move the SAF-granted folder using another file manager; revisit it in ZManager. | Missing/stale document ID handled cleanly with user-facing recovery prompt; no crash. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-07` | SD card and USB OTG | Insert microSD card and/or USB OTG drive; grant SAF tree access; read, write, and copy files. | Removable volume detected via `SafStorageManager`; read/write operations complete and verify size/hash. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-08` | Read-only storage | Mount a read-only SD/USB volume or read-only SAF tree; attempt create/delete/paste. | Write actions disabled or cleanly rejected with read-only error; existing files untouched. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-09` | Storage removal during copy/move | Start copying a ≥200 MB file to/from USB OTG; physically eject drive mid-transfer. | Operation aborts cleanly, cleans partial destination artifact, and preserves original source intact. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-10` | Insufficient storage | Attempt copying a file larger than remaining free space on destination volume. | Pre-flight or I/O failure reports `ENOSPC`/insufficient storage, cleans partial output, and preserves source. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-SAF-11` | Large file transfer | Copy and move a ≥500 MB file between internal storage and SAF folder. | Streaming transfer stays within memory limits, shows progress, and destination SHA-256 matches source. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.2 File Operations (`DEV-FILE-01` – `DEV-FILE-08`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-FILE-01` | Copy, move, rename, and delete | Execute copy, move, rename, and delete on files and nested folders in internal and SAF storage. | Every operation updates filesystem accurately and reflects immediately in UI. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-02` | Collision prompts | Copy a file onto an existing destination name; test Skip, Rename (`Keep Both`), and Replace policies. | No silent overwrite; `Keep Both` creates non-colliding `name (n).ext`. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-03` | Cancel midway | Start a multi-file or large-file copy/move; press Cancel at ~50%. | Transfer halts promptly, temp/partial files cleaned up, source files remain intact. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-04` | Process termination during operation | Swipe away / `am force-stop` during a long copy or batch rename; relaunch app. | App detects interrupted operation journal on relaunch, preserves original source, and offers recovery. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-05` | Destination verification | Copy binary files and inspect Properties / Checksum before and after. | Byte size and SHA-256 checksum match identically. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-06` | Recycle-bin delete and restore | Delete a file to Recycle Bin; navigate to Recycle Bin; restore it to original location and to another folder. | File restores intact with original contents; metadata updated. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-07` | Cross-volume move | Move a file from Internal Storage to SD Card/USB OTG (SAF). | Copy-verify-then-delete completes safely; source deleted only after destination verification succeeds. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-FILE-08` | Refresh search, recents, favorites & storage analysis | Mutate files (create/rename/delete); immediately check Search, Recents, Favorites, and Storage Analyzer. | Storage mutation event bus invalidates stale caches; all views reflect current state. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.3 Secure Vault (`DEV-VAULT-01` – `DEV-VAULT-08`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-VAULT-01` | Create vault, lock, and unlock | Create Secure Vault with strong passcode; move a test file into vault; lock and unlock. | File encrypted with AES-256-GCM + AndroidKeyStore; unlocks cleanly and SHA-256 matches original. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-02` | Wrong credential | Enter an incorrect vault passcode 5 times. | Access denied cleanly with authentication error; no plaintext leaked; ciphertext untouched. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-03` | Biometric success / failure / cancel | Trigger Jetpack BiometricPrompt unlock; test valid fingerprint/face, invalid biometric, and Cancel button. | Valid unlocks; failure keeps vault locked; Cancel falls back cleanly without crash. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-04` | App restart & device restart | Lock vault, force-stop app, reboot Android device, relaunch ZManager, and unlock vault. | Auto-lock state preserved across restarts; vault unlocks cleanly after reboot. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-05` | Keystore invalidation handling | Enroll a new fingerprint or clear screen lock in Android Settings to trigger `KeyPermanentlyInvalidatedException`; open vault/cloud credentials. | App catches invalidation cleanly, returns `REAUTH_REQUIRED`, and prompts re-authentication without crashing. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-06` | Low storage during lock/unlock | Attempt vault encryption/decryption when device free space is below file size. | Operation fails before deleting source file; temp ciphertext cleaned; original file preserved. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-07` | Interrupted operation recovery | Kill app mid-encryption/decryption; reopen Secure Vault and run Recovery Scan. | Interrupted temp artifacts detected cleanly; original valid file never lost. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-VAULT-08` | Corrupted encrypted data | Flip 1 byte in a `.zmvault` file externally; attempt to unlock/decrypt. | AES-GCM authentication tag verification fails closed; corrupted plaintext is never written. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.4 LAN Sharing (`DEV-LAN-01` – `DEV-LAN-08`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-LAN-01` | Android-to-Android download | Start Send-Only LAN Share on Wi-Fi; scan QR from a second Android device and download a file. | Server binds to RFC 1918 Wi-Fi IP only (not `0.0.0.0`); download succeeds with matching SHA-256. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-02` | Android-to-desktop download | Open LAN Share URL with session token from a desktop browser on the same Wi-Fi network. | Paginated HTML listing renders; file downloads cleanly with safe `Content-Disposition`. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-03` | Upload when enabled (Receive-Only / Two-Way) | Enable Receive-Only or Two-Way mode; upload a file from desktop browser. | Upload succeeds into designated subfolder with non-overwriting collision rename and `X-Content-SHA256` verification. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-04` | Invalid / expired token | Request share URL with wrong token (9 times) and after expiry. | Returns HTTP 401/403, rate-limits after 8 failures (`429`), and rejects expired sessions. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-05` | Stop sharing | Tap Stop Sharing in active persistent banner. | Socket closes immediately; active banner disappears. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-06` | Wi-Fi change / disconnect | Disable Wi-Fi or switch SSID while LAN Share is active. | Server stops or surfaces network-disconnect error cleanly without hanging UI. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-07` | Large file, name collision & concurrent clients | Download/upload ≥100 MB file, upload duplicate filename, and connect multiple browsers concurrently. | Bounded concurrency enforced (`503` beyond limit), collisions auto-renamed, no OOM crash. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-LAN-08` | Server unreachable after stop/expiry | After stopping or letting session expire, probe `http://<wifi-ip>:<port>/` from desktop (`curl`). | Connection refused; server socket is completely closed. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.5 Background Work (`DEV-BG-01` – `DEV-BG-08`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-BG-01` | Schedule on Wi-Fi and mobile data | Schedule a `cloud_webdav` sync job with `requiresUnmeteredNetwork=true`, then test `false`. | WorkManager honors network constraints; unsupported providers rejected immediately with `ERROR_PROVIDER_UNAVAILABLE`. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-02` | Switch network mid-sync | Toggle Wi-Fi off / switch to cellular during active WebDAV sync. | WorkManager pauses/retries cleanly on transient network error without corrupting files or baseline manifest. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-03` | Enable Battery Saver | Enable Android Battery Saver / Low Battery and enqueue sync with `requiresBatteryNotLow=true`. | Job defers cleanly until constraint clears; no foreground crash. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-04` | Process death / restart | Swipe away app while periodic/one-time WorkManager job is queued or running. | WorkManager resumes worker from persisted baseline manifest without duplicate execution (`ExistingWorkPolicy.KEEP`). | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-05` | Device restart | Schedule periodic sync, reboot Android device, wait for network ready. | Periodic WorkManager job remains registered and executes cleanly post-reboot. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-06` | Revoke storage permission during queued work | Queue SAF WebDAV sync, revoke SAF/storage grant in Settings, trigger run. | Worker fails permanently with `ERROR_PERMISSION_REVOKED` (no infinite retry). | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-07` | Cancel work | Cancel running sync job from Operations Center / Cloud Sync UI. | Worker observes `isStopped()`, persists completed file checkpoints, cleans partial temp output, records `ERROR_CANCELLED`. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-BG-08` | Verify notification & final state | Complete a sync job with uploads, downloads, and a conflict (`keep_both`). | Audit log and UI show exact uploaded/downloaded/verified/conflict counts and final `succeeded` state. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.6 Documents and Archives (`DEV-DOC-01` – `DEV-DOC-06`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-DOC-01` | Open real DOCX/XLSX/PPTX/PDF files | Open multi-page real Office and PDF files inside ZManager viewers. | Content renders offline cleanly without remote CDN calls. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-DOC-02` | Open corrupt & password-protected files | Open a truncated PDF/DOCX and an encrypted ZIP/7Z/PDF. | Clear user-facing error or password prompt shown; zero crashes. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-DOC-03` | Save edited files & reopen externally | Edit a `.docx`, `.xlsx`, `.txt`, and PDF (merge/rotate); save and open output in Microsoft Word / Google Docs / Adobe Acrobat. | External Android apps open saved files without format corruption; original preserved on Smart Save copy. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-DOC-04` | Extract archives with Unicode paths | Extract ZIP/7Z/TAR.GZ containing accented, CJK, and emoji filenames. | Filenames preserved intact without mojibake or crashes. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-DOC-05` | Traversal & archive-bomb fixtures | Test ZIP Slip (`../escape.txt`), symlink-escape TAR, and high-ratio decompression-bomb ZIP in an isolated test folder. | Extraction fails closed before writing outside target root or exhausting storage/RAM; staging cleaned up. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-DOC-06` | Verify output & source preservation | Extract archive and verify extracted files and original archive SHA-256. | Extracted files match checksums; original archive remains untouched. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |

### 2.7 Installed-App and Open With (`DEV-APP-01` – `DEV-APP-06`)

| Test Case ID | Scenario | Exact Steps | Expected Result | Actual Result | Status | Defect Ref |
| --- | --- | --- | --- | --- | --- | --- |
| `DEV-APP-01` | Discover installed apps | Open App Manager (`installed_apps`) on Android 11–15 device. | Displays launchable apps permitted under `<queries>` package visibility with real version/package metadata. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-APP-02` | Open PDF with selected app | Select a `.pdf` file → Open With → pick a specific installed PDF viewer. | File staged safely via `FileProvider` `content://` URI (`FLAG_GRANT_READ_URI_PERMISSION`); selected viewer opens file. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-APP-03` | Open DOCX with different selected app | Select a `.docx` file → Open With → pick a different document app. | Correct handler launches with staged `content://` URI. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-APP-04` | Set and change default preferences | Set default handler for `.pdf`, reopen `.pdf`, then change default handler to another app. | Saved association honored on first open and updated cleanly after change. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-APP-05` | Remove/uninstall selected handler | Uninstall the previously configured default PDF viewer app from Android. | ZManager detects missing component without crashing. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
| `DEV-APP-06` | Recover when selected app is unavailable | Tap a `.pdf` file after uninstalling its saved handler. | App clears/bypasses stale handler and falls back cleanly to system chooser / handler picker. | Not executed (no device attached) | `NOT TESTED — physical device required` | — |
