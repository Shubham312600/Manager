# Known Limitations

1. **Web / Node.js Runtime vs. Native Android APK**:
   This workspace runs in a Node.js v22 container without Android SDK, Java, or Gradle. No `.apk` binary is generated; instead, all core functionality runs as a full-stack Material 3 web application operating on a real server filesystem and SQLite database.
2. **Removable Storage (SD Card & USB OTG)**:
   Android Storage Access Framework (`ACTION_OPEN_DOCUMENT_TREE`) and USB Host monitoring are unavailable in a browser/Node container. SD Card and USB OTG are honestly displayed as unavailable with clear platform explanations.
3. **Archive Codecs**:
   ZIP, TAR, and TAR.GZ creation, browsing, integrity verification, and extraction are fully implemented. Native 7z, BZIP2, XZ, and RAR codecs require native system binaries not installed in this container and are reported honestly as unsupported rather than faked.
4. **Cloud Providers & OAuth 2.0**:
   - **WebDAV**: Supports live HTTP/HTTPS `PROPFIND` directory browsing against reachable servers.
   - **Local Cloud Sandbox (Dev Mode)**: Explicitly labelled local remote-storage volume for testing cloud manual ordering, dual-pane transfers, two-way SHA-256 sync, and offline caching.
   - **Google Drive, OneDrive, Dropbox, Amazon S3, SFTP, SMB, FTPS, FTP**: Configuration UI, encrypted credential vault storage, and security warnings (including explicit unencrypted FTP acknowledgment) are implemented, but live remote APIs require external OAuth client IDs or native SSH/SMB/FTP socket libraries not provisioned here.
5. **App Associations ("Open With") Scope**:
   Preferences apply strictly inside Nexus File Manager and select from real available in-app viewers/editors, browser inline viewing, or OS file download. Because browsers cannot enumerate installed Android packages via `PackageManager`, no fake installed-app lists are displayed.
6. **Optional Root Access**:
   Root (`su`) detection is isolated and accurately reports unavailable in this non-rooted web container.
