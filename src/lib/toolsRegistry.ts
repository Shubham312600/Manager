import type {
  NavSection,
  ToolCapabilityStatus,
  ToolCategoryId,
  ToolboxPreferences,
  ToolboxUsageEntry,
} from '../types/fileManager';

export type { ToolCapabilityStatus };

export type ToolImplementationStatus =
  | 'fully_implemented'
  | 'partially_implemented'
  | 'android_native_required'
  | 'requires_configuration';

/**
 * Part 5 7-state capability status model adopted across registry, UI, and tests.
 */
export type ToolAvailabilityState = ToolCapabilityStatus;

export const ALL_TOOL_CAPABILITY_STATUSES: readonly ToolCapabilityStatus[] = [
  'implemented',
  'device_test_required',
  'partially_supported',
  'permission_required',
  'credentials_required',
  'unsupported',
  'unavailable',
] as const;

export const TOOL_CAPABILITY_LABELS: Record<ToolCapabilityStatus, string> = {
  implemented: 'Implemented',
  device_test_required: 'Device Test Required',
  partially_supported: 'Partially Supported',
  permission_required: 'Permission Required',
  credentials_required: 'Credentials Required',
  unsupported: 'Unsupported',
  unavailable: 'Unavailable',
};

export type ToolExecutionTarget =
  | { kind: 'workspace'; workspaceId: string; initialTab?: string }
  | { kind: 'navigate'; section: NavSection }
  | { kind: 'global_search' };

export interface ToolCategoryMeta {
  id: ToolCategoryId;
  name: string;
  shortName: string;
  subtitle: string;
  iconName: string;
  accentBg: string;
  accentText: string;
  shortcutTileBg: string;
  shortcutIconColor: string;
}

export interface RawToolDefinition {
  id: string;
  name: string;
  shortDescription: string;
  fullDescription: string;
  category: ToolCategoryId;
  iconName: string;
  iconTint: string;
  keywords: string[];
  supportedFileTypes: string[];
  requiredPermissions: string[];
  platformRequirements: 'all' | 'android' | 'backend';
  implementationStatus: ToolImplementationStatus;
  capabilityStatus?: ToolCapabilityStatus;
  behavior?: 'read_only' | 'destructive';
  supportsCancellation?: boolean;
  supportedOutputs?: string[];
  requiresCredentials?: boolean;
  handlerId?: string;
  badge?: 'New' | 'Android' | 'Setup';
  limitationsNote?: string;
  target: ToolExecutionTarget;
  featuredInCategory?: boolean;
}

export interface ToolDefinition extends RawToolDefinition {
  capabilityStatus: ToolCapabilityStatus;
  behavior: 'read_only' | 'destructive';
  supportsCancellation: boolean;
  supportedOutputs: string[];
  requiresCredentials: boolean;
  handlerId: string;
}

export interface ToolAvailabilityResult {
  state: ToolCapabilityStatus;
  capabilityStatus: ToolCapabilityStatus;
  label: string;
  reason?: string;
  canLaunch: boolean;
}

export const DEFAULT_CATEGORY_ORDER: ToolCategoryId[] = [
  'files',
  'pdf',
  'apk',
  'archive',
  'media',
  'network',
  'security',
  'code',
  'storage',
];

export const TOOL_CATEGORIES: Record<ToolCategoryId, ToolCategoryMeta> = {
  files: {
    id: 'files',
    name: 'File Management Tools',
    shortName: 'Files',
    subtitle: 'Organize, manage and work with your files',
    iconName: 'Folder',
    accentBg: 'bg-blue-500/12 dark:bg-blue-500/20',
    accentText: 'text-blue-600 dark:text-sky-400',
    shortcutTileBg: 'bg-[#e7f1ff] dark:bg-[#132544]',
    shortcutIconColor: 'text-[#2563eb] dark:text-sky-400',
  },
  pdf: {
    id: 'pdf',
    name: 'PDF & Document Studio',
    shortName: 'PDF',
    subtitle: 'Inspect, merge, split, rotate and render PDFs locally',
    iconName: 'FileText',
    accentBg: 'bg-rose-500/12 dark:bg-rose-500/20',
    accentText: 'text-rose-600 dark:text-rose-400',
    shortcutTileBg: 'bg-[#ffe9ec] dark:bg-[#38141d]',
    shortcutIconColor: 'text-[#e11d48] dark:text-rose-400',
  },
  apk: {
    id: 'apk',
    name: 'APK & Android Tools',
    shortName: 'APK',
    subtitle: 'Analyze and manage Android apps & packages',
    iconName: 'Smartphone',
    accentBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
    accentText: 'text-emerald-600 dark:text-emerald-400',
    shortcutTileBg: 'bg-[#e8f8ed] dark:bg-[#112e24]',
    shortcutIconColor: 'text-[#16a34a] dark:text-emerald-400',
  },
  archive: {
    id: 'archive',
    name: 'Archive & Compression',
    shortName: 'Archive',
    subtitle: 'Compress, extract and verify archive files',
    iconName: 'Archive',
    accentBg: 'bg-purple-500/12 dark:bg-purple-500/20',
    accentText: 'text-purple-600 dark:text-purple-400',
    shortcutTileBg: 'bg-[#fff2e2] dark:bg-[#332211]',
    shortcutIconColor: 'text-[#ea580c] dark:text-amber-400',
  },
  media: {
    id: 'media',
    name: 'Image & Media Tools',
    shortName: 'Media',
    subtitle: 'Edit, inspect and convert images, video & audio',
    iconName: 'Image',
    accentBg: 'bg-pink-500/12 dark:bg-pink-500/20',
    accentText: 'text-pink-600 dark:text-pink-400',
    shortcutTileBg: 'bg-[#f1eaff] dark:bg-[#251a40]',
    shortcutIconColor: 'text-[#7c3aed] dark:text-violet-400',
  },
  network: {
    id: 'network',
    name: 'Network & Cloud Utilities',
    shortName: 'Network',
    subtitle: 'Connect and manage cloud & local network services',
    iconName: 'Globe',
    accentBg: 'bg-cyan-500/12 dark:bg-cyan-500/20',
    accentText: 'text-cyan-600 dark:text-cyan-400',
    shortcutTileBg: 'bg-[#e5f4ff] dark:bg-[#10293d]',
    shortcutIconColor: 'text-[#0284c7] dark:text-cyan-400',
  },
  security: {
    id: 'security',
    name: 'Security & Privacy Tools',
    shortName: 'Security',
    subtitle: 'Keep your data encrypted, verified and private',
    iconName: 'ShieldCheck',
    accentBg: 'bg-teal-500/12 dark:bg-teal-500/20',
    accentText: 'text-teal-600 dark:text-teal-400',
    shortcutTileBg: 'bg-[#e6f9f1] dark:bg-[#0f2e26]',
    shortcutIconColor: 'text-[#059669] dark:text-emerald-400',
  },
  code: {
    id: 'code',
    name: 'Text, Code & Document Tools',
    shortName: 'Code',
    subtitle: 'Format, validate, diff and transform text & binary data',
    iconName: 'Code2',
    accentBg: 'bg-indigo-500/12 dark:bg-indigo-500/20',
    accentText: 'text-indigo-600 dark:text-indigo-400',
    shortcutTileBg: 'bg-[#ecebff] dark:bg-[#1c1d42]',
    shortcutIconColor: 'text-[#4f46e5] dark:text-indigo-400',
  },
  storage: {
    id: 'storage',
    name: 'Storage & Device Utilities',
    shortName: 'Storage',
    subtitle: 'Inspect volume health, large files and disk footprints',
    iconName: 'HardDrive',
    accentBg: 'bg-amber-500/12 dark:bg-amber-500/20',
    accentText: 'text-amber-600 dark:text-amber-400',
    shortcutTileBg: 'bg-[#eef2f8] dark:bg-[#1a2234]',
    shortcutIconColor: 'text-[#334155] dark:text-slate-300',
  },
};

/**
 * Centralized, expandable Tool Registry.
 * Adding a new tool only requires registering it here and implementing its workspace handler.
 * Counts shown in the UI are derived strictly from this array — never hardcoded.
 */
const RAW_TOOL_REGISTRY: readonly RawToolDefinition[] = [
  /* ==================== 1. FILE MANAGEMENT TOOLS (12) ==================== */
  {
    id: 'batch_renamer',
    name: 'Batch Renamer',
    shortDescription: 'Rename multiple files',
    fullDescription: 'Rename multiple files at once with prefix/suffix, find & replace, regex, sequential numbering, conflict detection, preview, and safe undo.',
    category: 'files',
    iconName: 'Pencil',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['rename', 'batch', 'bulk', 'prefix', 'suffix', 'numbering', 'pattern', 'undo'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'batch_renamer' },
    featuredInCategory: true,
  },
  {
    id: 'folder_sync',
    name: 'Folder Sync',
    shortDescription: 'Sync & compare folders',
    fullDescription: 'Compare two folders to detect missing, newer, and mismatched files with optional SHA-256 verification and confirmed sync.',
    category: 'files',
    iconName: 'ArrowLeftRight',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['sync', 'synchronize', 'mirror', 'compare', 'folder', 'diff'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'folder_sync' },
    featuredInCategory: true,
  },
  {
    id: 'file_permissions',
    name: 'File Permissions',
    shortDescription: 'Inspect & audit access',
    fullDescription: 'Inspect POSIX/filesystem permissions, readability/writability, ownership, and Android scoped-storage constraints.',
    category: 'files',
    iconName: 'Shield',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['permissions', 'chmod', 'posix', 'read', 'write', 'scoped storage', 'access'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'file_permissions' },
    featuredInCategory: true,
  },
  {
    id: 'checksum_generator',
    name: 'Checksum Generator',
    shortDescription: 'MD5, SHA-1, SHA-256, 512',
    fullDescription: 'Compute streaming MD5, SHA-1, SHA-256, and SHA-512 hashes for single or multiple files, verify expected hashes, and export results.',
    category: 'files',
    iconName: 'Hash',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['checksum', 'hash', 'md5', 'sha1', 'sha256', 'sha512', 'verify', 'integrity'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'checksum_generator' },
    featuredInCategory: true,
  },
  {
    id: 'file_splitter',
    name: 'File Splitter',
    shortDescription: 'Split & join large files',
    fullDescription: 'Split large files by custom byte size or equal part counts, rejoin parts safely with SHA-256 verification, and detect missing chunks.',
    category: 'files',
    iconName: 'Scissors',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['split', 'join', 'merge', 'chunk', 'parts', 'large file'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'file_splitter' },
    featuredInCategory: true,
  },
  {
    id: 'file_metadata',
    name: 'File Metadata',
    shortDescription: 'Inspect file details',
    fullDescription: 'Inspect timestamps, MIME type, SHA-256, POSIX mode, image dimensions, EXIF tags, and media headers with unavailable vs empty clarity.',
    category: 'files',
    iconName: 'FileSearch',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['metadata', 'properties', 'exif', 'mime', 'details', 'info'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'file_metadata' },
    featuredInCategory: true,
  },
  {
    id: 'file_type_detector',
    name: 'File Type Detector',
    shortDescription: 'Magic-byte signature check',
    fullDescription: 'Detect true file format from binary magic-byte signatures and flag mismatched or spoofed file extensions.',
    category: 'files',
    iconName: 'FileCode',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['magic', 'signature', 'mime', 'type', 'detect', 'spoof', 'extension'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'file_type_detector' },
    featuredInCategory: true,
  },
  {
    id: 'folder_size',
    name: 'Folder Size',
    shortDescription: 'Calculate recursive size',
    fullDescription: 'Recursively measure folder footprints, file and subfolder counts, and identify the largest nested files and subfolders.',
    category: 'files',
    iconName: 'PieChart',
    iconTint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    keywords: ['folder', 'size', 'disk', 'usage', 'recursive', 'largest'],
    supportedFileTypes: ['folder'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'folder_size' },
    featuredInCategory: true,
  },
  {
    id: 'file_compare',
    name: 'File Comparison',
    shortDescription: 'Diff & compare two files',
    fullDescription: 'Compare text and binary files side-by-side with line-level diffs and SHA-256 content equality checks.',
    category: 'files',
    iconName: 'GitCompare',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['compare', 'diff', 'side by side', 'changes'],
    supportedFileTypes: ['txt', 'json', 'xml', 'md', 'ts', 'js', '*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'compare' },
  },
  {
    id: 'duplicate_finder',
    name: 'Duplicate Finder',
    shortDescription: 'SHA-256 identical files',
    fullDescription: 'Scan local storage using real SHA-256 content digests to discover and safely clean duplicate copies.',
    category: 'files',
    iconName: 'CopyCheck',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['duplicate', 'dedupe', 'sha256', 'copies', 'clean'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'duplicates' },
  },
  {
    id: 'content_search',
    name: 'File Content Search',
    shortDescription: 'Search text inside files',
    fullDescription: 'Search inside local text, code, JSON, CSV, and config files with line numbers, snippets, and case/regex options.',
    category: 'files',
    iconName: 'Search',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['grep', 'search', 'content', 'find in files', 'text'],
    supportedFileTypes: ['txt', 'md', 'json', 'xml', 'csv', 'ts', 'js', 'java', 'css', 'html'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'content_search' },
  },
  {
    id: 'batch_organizer',
    name: 'Batch Organizer',
    shortDescription: 'Sort files by type/date',
    fullDescription: 'Preview and organize files in a folder automatically into type-based or year/month subfolders without silent overwrites.',
    category: 'files',
    iconName: 'FolderKanban',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['organize', 'sort', 'tidy', 'auto group', 'extension', 'date'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'batch_organizer' },
  },
  {
    id: 'file_version_history',
    name: 'File Version History',
    shortDescription: 'Local snapshots & restore',
    fullDescription: 'Create SHA-256 verified point-in-time snapshots of local app-managed files, compare sizes, and restore safely with automatic pre-restore backups.',
    category: 'files',
    iconName: 'History',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['version', 'history', 'snapshot', 'restore', 'backup', 'rollback'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'file_version_history' },
  },

  /* ==================== 1B. PDF & DOCUMENT STUDIO (5) ==================== */
  {
    id: 'pdf_inspector',
    name: 'PDF Inspector',
    shortDescription: 'Pages, metadata & text check',
    fullDescription: 'Inspect local PDF page counts, dimensions, rotation, encryption flags, document metadata, and text-vs-scanned detection without uploading files.',
    category: 'pdf',
    iconName: 'FileText',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['pdf', 'inspect', 'metadata', 'pages', 'document', 'scanned', 'ocr'],
    supportedFileTypes: ['pdf'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'pdf_studio', initialTab: 'inspect' },
    featuredInCategory: true,
  },
  {
    id: 'pdf_merge',
    name: 'Merge PDFs',
    shortDescription: 'Combine PDFs in order',
    fullDescription: 'Combine two or more local PDF documents into a single non-destructive PDF file with custom ordering.',
    category: 'pdf',
    iconName: 'FilePlus2',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['pdf', 'merge', 'combine', 'join', 'document'],
    supportedFileTypes: ['pdf'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'pdf_studio', initialTab: 'merge' },
    featuredInCategory: true,
  },
  {
    id: 'pdf_split_extract',
    name: 'Split & Extract PDF',
    shortDescription: 'Extract page ranges',
    fullDescription: 'Extract specific page ranges (e.g. 1-3, 5) from a local PDF into a new document while preserving the original file.',
    category: 'pdf',
    iconName: 'Scissors',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['pdf', 'split', 'extract', 'pages', 'range'],
    supportedFileTypes: ['pdf'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'pdf_studio', initialTab: 'split' },
    featuredInCategory: true,
  },
  {
    id: 'pdf_rotate_reorder',
    name: 'Rotate & Reorder PDF',
    shortDescription: 'Rotate, sort & trim pages',
    fullDescription: 'Rotate individual PDF pages by 90°, reorder or remove pages, and export a new PDF locally.',
    category: 'pdf',
    iconName: 'RotateCw',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['pdf', 'rotate', 'reorder', 'pages', 'organize'],
    supportedFileTypes: ['pdf'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'pdf_studio', initialTab: 'rotate' },
    featuredInCategory: true,
  },
  {
    id: 'pdf_to_images',
    name: 'PDF to PNG / JPEG',
    shortDescription: 'Render pages as images',
    fullDescription: 'Render local PDF pages directly to PNG or JPEG images using pdf.js and Canvas at selectable DPI scale.',
    category: 'pdf',
    iconName: 'FileImage',
    iconTint: 'bg-pink-500/12 text-pink-600 dark:text-pink-400',
    keywords: ['pdf', 'png', 'jpeg', 'jpg', 'export', 'render', 'image'],
    supportedFileTypes: ['pdf'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'pdf_studio', initialTab: 'export_images' },
  },

  /* ==================== 2. APK & ANDROID TOOLS (10) ==================== */
  {
    id: 'apk_analyzer',
    name: 'APK Analyzer',
    shortDescription: 'Inspect APK packages',
    fullDescription: 'Parse APK/XAPK/APKS packages to inspect package name, version, min/target SDK, ABIs, permissions, components, DEX headers, and size.',
    category: 'apk',
    iconName: 'PackageSearch',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['apk', 'android', 'package', 'manifest', 'analyzer', 'xapk', 'apks'],
    supportedFileTypes: ['apk', 'xapk', 'apks'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'overview' },
    featuredInCategory: true,
  },
  {
    id: 'apk_permissions',
    name: 'Permission Inspector',
    shortDescription: 'Audit APK permissions',
    fullDescription: 'Inspect declared Android permissions classified by protection level (Normal, Dangerous, Special) and exported components.',
    category: 'apk',
    iconName: 'ShieldAlert',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['apk', 'permissions', 'dangerous', 'exported', 'security', 'manifest'],
    supportedFileTypes: ['apk', 'xapk', 'apks'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'permissions' },
    featuredInCategory: true,
  },
  {
    id: 'apk_signature',
    name: 'APK Signature',
    shortDescription: 'Check certs & SHA-256',
    fullDescription: 'Cryptographically verify APK Signature Scheme v2/v3 Merkle digests, RSA/ECDSA/DSA signatures, X.509 certificate chains, v3 rotation lineage, and v1 JAR manifest entry digests.',
    category: 'apk',
    iconName: 'FileKey2',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['apk', 'signature', 'certificate', 'rsa', 'sha256', 'fingerprint', 'signer'],
    supportedFileTypes: ['apk', 'xapk', 'apks', 'pem', 'crt', 'cer'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'partially_implemented',
    limitationsNote: 'Performs real cryptographic verification for APK Signature Scheme v2/v3 (1 MiB Merkle chunk digest + RSA/ECDSA/DSA signature + certificate SPKI match + v3 rotation lineage) and v1 MANIFEST.MF entry digests. Scheme v4 (.idsig) and Verity digests are explicitly reported as unsupported.',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'signature' },
    featuredInCategory: true,
  },
  {
    id: 'installed_apps',
    name: 'App Manager',
    shortDescription: 'Manage Android apps',
    fullDescription: 'List launchable Android apps via PackageManager, view package/version info, launch apps, open system settings, and share APKs.',
    category: 'apk',
    iconName: 'LayoutGrid',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['apps', 'installed', 'android', 'package manager', 'launch', 'export apk'],
    supportedFileTypes: ['apk'],
    requiredPermissions: ['Android Package Visibility'],
    platformRequirements: 'android',
    implementationStatus: 'android_native_required',
    badge: 'Android',
    limitationsNote: 'Implemented in native Android Java (InstalledAppsManager.java + MainActivity bridge); requires the Android Capacitor APK runtime.',
    target: { kind: 'workspace', workspaceId: 'installed_apps' },
    featuredInCategory: true,
  },
  {
    id: 'xapk_apks_inspector',
    name: 'XAPK / APKS Inspector',
    shortDescription: 'Inspect split bundles',
    fullDescription: 'Inspect XAPK and APKS split-APK bundles showing base APK, ABI/DPI splits, OBB/assets, and bundle metadata.',
    category: 'apk',
    iconName: 'Layers',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['xapk', 'apks', 'split apk', 'bundle', 'obb'],
    supportedFileTypes: ['xapk', 'apks', 'apk'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'contents' },
  },
  {
    id: 'manifest_viewer',
    name: 'Manifest Viewer',
    shortDescription: 'Decode AndroidManifest',
    fullDescription: 'Decode binary AXML AndroidManifest.xml chunks to inspect package attributes, SDK levels, permissions, and declared components.',
    category: 'apk',
    iconName: 'FileCode2',
    iconTint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    keywords: ['manifest', 'axml', 'androidmanifest', 'apk', 'xml'],
    supportedFileTypes: ['apk', 'xml'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'manifest' },
  },
  {
    id: 'dex_inspector',
    name: 'DEX File Inspector',
    shortDescription: 'Inspect Dalvik headers',
    fullDescription: 'Verify DEX Adler-32 & SHA-1 integrity, parse string/type/proto/field/method/class tables, inspect code_item headers, cross-references, and bounded Dalvik opcode previews. Not a Java/Kotlin decompiler.',
    category: 'apk',
    iconName: 'Binary',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['dex', 'classes.dex', 'dalvik', 'bytecode', 'methods', 'apk'],
    supportedFileTypes: ['apk', 'dex'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'partially_implemented',
    limitationsNote: 'Performs full structural DEX inspection (verified Adler-32/SHA-1, map_list, class/method/field/string tables, cross-references, and bounded Dalvik opcode preview); does not decompile into Java or Kotlin source.',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'dex' },
  },
  {
    id: 'native_lib_inspector',
    name: 'Native Lib Inspector',
    shortDescription: 'Inspect .so & ABIs',
    fullDescription: 'List native shared libraries (.so) grouped by CPU architecture (arm64-v8a, armeabi-v7a, x86, x86_64) with size breakdown.',
    category: 'apk',
    iconName: 'Cpu',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['abi', 'arm64', 'so', 'native', 'jni', 'elf', 'apk'],
    supportedFileTypes: ['apk', 'xapk', 'apks', 'so'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'native' },
  },
  {
    id: 'apk_comparator',
    name: 'APK Version Comparator',
    shortDescription: 'Compare two APKs',
    fullDescription: 'Compare two APK builds side-by-side to inspect version changes, size delta, added/removed permissions, and ABI differences.',
    category: 'apk',
    iconName: 'GitCompare',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['apk', 'compare', 'version', 'diff', 'permissions', 'release'],
    supportedFileTypes: ['apk', 'xapk', 'apks'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'compare' },
  },
  {
    id: 'apk_content_browser',
    name: 'APK Content Browser',
    shortDescription: 'Browse APK resources',
    fullDescription: 'Browse internal APK assets, res/, META-INF/, and lib/ entries with compressed vs uncompressed sizes.',
    category: 'apk',
    iconName: 'FolderOpen',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['apk', 'resources', 'assets', 'browse', 'contents'],
    supportedFileTypes: ['apk', 'xapk', 'apks'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'apk_suite', initialTab: 'contents' },
  },

  /* ==================== 3. ARCHIVE & COMPRESSION (7) ==================== */
  {
    id: 'archive_manager',
    name: 'Archive Manager',
    shortDescription: 'ZIP, 7Z, TAR, GZ, BZ2, XZ',
    fullDescription: 'Browse, create, test, and extract ZIP, 7Z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, GZIP, BZIP2, and XZ archives with Zip-Slip, symlink, and decompression-bomb guards.',
    category: 'archive',
    iconName: 'Archive',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['zip', '7z', 'tar', 'tar.gz', 'gzip', 'bzip2', 'xz', 'archive', 'extract', 'compress'],
    supportedFileTypes: ['zip', '7z', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'archives' },
    featuredInCategory: true,
  },
  {
    id: 'batch_extract',
    name: 'Extract Multiple',
    shortDescription: 'Batch extraction',
    fullDescription: 'Select multiple ZIP/7Z/TAR/TAR.GZ/BZ2/XZ archives and extract them sequentially into organized subfolders with overwrite safety.',
    category: 'archive',
    iconName: 'FolderUp',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['batch', 'extract', 'multiple', 'unzip', 'untar', '7z'],
    supportedFileTypes: ['zip', '7z', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'batch_extract' },
    featuredInCategory: true,
  },
  {
    id: 'archive_integrity',
    name: 'Archive Integrity',
    shortDescription: 'Verify & check archives',
    fullDescription: 'Run integrity checks on ZIP, 7Z, TAR, TAR.GZ, BZ2, and XZ archives to detect corruption, traversal paths, or unsafe links.',
    category: 'archive',
    iconName: 'ShieldCheck',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['integrity', 'verify', 'corrupt', 'repair', 'test', 'zip', '7z', 'tar'],
    supportedFileTypes: ['zip', '7z', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'integrity' },
    featuredInCategory: true,
  },
  {
    id: 'archive_benchmark',
    name: 'Compression Benchmark',
    shortDescription: 'Compare ZIP vs TAR.GZ',
    fullDescription: 'Measure real compression ratio and speed across ZIP (Store/Deflate), TAR, and TAR.GZ on your selected files.',
    category: 'archive',
    iconName: 'Gauge',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['compress', 'benchmark', 'ratio', 'optimize', 'zip', 'gzip'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'benchmark' },
    featuredInCategory: true,
  },
  {
    id: 'archive_search',
    name: 'Archive Content Search',
    shortDescription: 'Search inside archives',
    fullDescription: 'Search filenames and paths across multiple local ZIP, 7Z, and TAR archives without extracting them first.',
    category: 'archive',
    iconName: 'Search',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['archive', 'search', 'zip', '7z', 'tar', 'find'],
    supportedFileTypes: ['zip', '7z', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'search' },
  },
  {
    id: 'archive_compare',
    name: 'Archive Comparison',
    shortDescription: 'Compare two archives',
    fullDescription: 'Compare the file tables and sizes of two ZIP, 7Z, or TAR archives to find added, removed, and modified entries.',
    category: 'archive',
    iconName: 'GitCompare',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['archive', 'compare', 'diff', 'zip', '7z', 'tar'],
    supportedFileTypes: ['zip', '7z', 'tar', 'tgz', 'gz', 'bz2', 'xz'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'compare' },
  },
  {
    id: 'archive_extended_codecs',
    name: '7Z / XZ / BZIP2 / RAR',
    shortDescription: '7Z/XZ/BZ2 live · RAR status',
    fullDescription: 'Inspect live codec capabilities: 7Z, BZIP2, XZ, TAR.BZ2, and TAR.XZ run via bundled 7z-wasm; RAR4/RAR5 files are accurately detected by magic bytes and remain unsupported due to RARLAB UnRAR license restrictions.',
    category: 'archive',
    iconName: 'Info',
    iconTint: 'bg-slate-500/12 text-slate-600 dark:text-slate-300',
    keywords: ['7z', 'rar', 'bzip2', 'xz', 'codec', 'capabilities', 'wasm'],
    supportedFileTypes: ['7z', 'bz2', 'xz', 'rar'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'partially_implemented',
    limitationsNote: '7Z, BZIP2, XZ, TAR.BZ2, and TAR.XZ are live via bundled 7z-wasm; RAR4/RAR5 magic-byte detection is implemented, while extraction/creation remains unsupported due to proprietary RARLAB UnRAR licensing.',
    target: { kind: 'workspace', workspaceId: 'archive_pro', initialTab: 'capabilities' },
  },

  /* ==================== 4. IMAGE & MEDIA TOOLS (9) ==================== */
  {
    id: 'image_compressor',
    name: 'Image Compressor',
    shortDescription: 'Reduce image file size',
    fullDescription: 'Compress JPEG, WebP, and PNG images locally using HTML5 Canvas with live quality slider, before/after byte savings, and non-destructive export.',
    category: 'media',
    iconName: 'ImageDown',
    iconTint: 'bg-pink-500/12 text-pink-600 dark:text-pink-400',
    keywords: ['image', 'compress', 'optimize', 'jpeg', 'webp', 'png', 'size'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'compress' },
    featuredInCategory: true,
  },
  {
    id: 'image_converter',
    name: 'Image Converter',
    shortDescription: 'Convert PNG/JPG/WebP',
    fullDescription: 'Convert images locally between PNG, JPEG, and WebP with transparency background control and real byte comparison.',
    category: 'media',
    iconName: 'RefreshCw',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['image', 'convert', 'png', 'jpg', 'webp', 'format'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'convert' },
    featuredInCategory: true,
  },
  {
    id: 'image_resizer',
    name: 'Image Resizer',
    shortDescription: 'Resize, crop & rotate',
    fullDescription: 'Resize images by pixels or percentage with aspect-ratio lock, 90° rotation, flip, and thumbnail generation.',
    category: 'media',
    iconName: 'Maximize2',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['image', 'resize', 'crop', 'rotate', 'scale', 'thumbnail'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'resize' },
    featuredInCategory: true,
  },
  {
    id: 'video_inspector',
    name: 'Video Inspector & Thumb',
    shortDescription: 'Metadata & frame grab',
    fullDescription: 'Inspect browser-playable video duration, resolution, aspect ratio, and extract crisp PNG/JPEG frame thumbnails at any timestamp.',
    category: 'media',
    iconName: 'Film',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['video', 'metadata', 'thumbnail', 'frame', 'mp4', 'webm', 'duration'],
    supportedFileTypes: ['mp4', 'webm', 'mov', 'ogg'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'partially_implemented',
    limitationsNote: 'Performs binary MP4/MOV/WebM/MKV header probing (codec FourCCs, duration, resolution) and browser frame thumbnail extraction; general FFmpeg video transcoding/re-encoding is not bundled (LGPL/GPL & binary-size boundary).',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'video' },
    featuredInCategory: true,
  },
  {
    id: 'exif_viewer',
    name: 'EXIF Viewer',
    shortDescription: 'Read camera & GPS tags',
    fullDescription: 'Parse JPEG APP1/EXIF headers locally to display camera make/model, exposure, ISO, focal length, timestamps, and GPS coordinates.',
    category: 'media',
    iconName: 'Camera',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['exif', 'camera', 'gps', 'photo', 'metadata', 'jpeg'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'exif' },
  },
  {
    id: 'metadata_cleaner',
    name: 'Image Metadata Cleaner',
    shortDescription: 'Strip EXIF & GPS data',
    fullDescription: 'Re-encode images cleanly via Canvas to strip embedded EXIF camera, software, and GPS location metadata before sharing.',
    category: 'media',
    iconName: 'Eraser',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['exif', 'strip', 'clean', 'privacy', 'gps', 'metadata', 'image'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'exif' },
  },
  {
    id: 'image_compare',
    name: 'Image Comparison',
    shortDescription: 'Side-by-side & slider',
    fullDescription: 'Compare two images visually using an interactive split-curtain slider alongside resolution and file-size metrics.',
    category: 'media',
    iconName: 'Columns2',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['image', 'compare', 'slider', 'before after', 'visual diff'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'compare' },
  },
  {
    id: 'audio_inspector_trim',
    name: 'Audio Inspector & Trim',
    shortDescription: 'Metadata & WAV trimmer',
    fullDescription: 'Inspect audio duration, sample rate, channels, and bitrate, and perform real lossless start/end trimming on PCM WAV files.',
    category: 'media',
    iconName: 'Music',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['audio', 'wav', 'mp3', 'trim', 'metadata', 'sample rate'],
    supportedFileTypes: ['wav', 'mp3', 'ogg', 'm4a', 'flac'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'partially_implemented',
    limitationsNote: 'Probes RIFF WAV, MP3 (ID3v2/MPEG), FLAC, and OGG headers and performs verified atomic lossless PCM WAV trimming; lossy MP3/AAC/Opus transcoding is not bundled.',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'audio' },
  },
  {
    id: 'thumbnail_generator',
    name: 'Thumbnail Generator',
    shortDescription: 'Generate sized thumbs',
    fullDescription: 'Batch-generate standardized square or proportional thumbnails (128px–512px) locally in PNG or WebP.',
    category: 'media',
    iconName: 'Grid2x2',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['thumbnail', 'resize', 'icon', 'preview', 'batch'],
    supportedFileTypes: ['jpg', 'jpeg', 'png', 'webp'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'media_suite', initialTab: 'resize' },
  },

  /* ==================== 5. NETWORK & CLOUD UTILITIES (7) ==================== */
  {
    id: 'webdav_tools',
    name: 'WebDAV Tools',
    shortDescription: 'Manage WebDAV servers',
    fullDescription: 'Connect, test, edit, and browse SSRF-hardened WebDAV servers with encrypted credential storage, ETag conflict detection, and live quota checks.',
    category: 'network',
    iconName: 'Globe',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['webdav', 'nextcloud', 'owncloud', 'nas', 'network', 'cloud'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Network'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'cloud' },
    featuredInCategory: true,
  },
  {
    id: 'lan_http_share',
    name: 'LAN Sharing & QR',
    shortDescription: 'Send-Only, Receive-Only & Two-Way',
    fullDescription: 'Start an explicit, short-lived token-authenticated local HTTP file server with Send-Only, Receive-Only, or Two-Way modes, streaming uploads, and an offline scannable QR code.',
    category: 'network',
    iconName: 'Share2',
    iconTint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    keywords: ['lan', 'wifi', 'http', 'server', 'qr', 'share', 'local network', 'two-way', 'receive', 'upload'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Admin Session', 'Local Network'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'network_suite', initialTab: 'lan_share' },
    featuredInCategory: true,
  },
  {
    id: 'cloud_manager',
    name: 'Cloud Manager',
    shortDescription: 'Manage cloud accounts',
    fullDescription: 'Access Google Drive, WebDAV, cloud search, multi-cloud transfers, folder sync, and versioned backups.',
    category: 'network',
    iconName: 'Cloud',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['cloud', 'google drive', 'backup', 'sync', 'transfer'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Network'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'cloud' },
    featuredInCategory: true,
  },
  {
    id: 'ftp_sftp_smb',
    name: 'SFTP / FTPS / FTP / SMB',
    shortDescription: 'SFTP & FTPS live · SMB status',
    fullDescription: 'SFTP (ssh2 with SHA-256 host-key pinning), FTPS (TLS 1.2+ strict certificate verification), opt-in FTP, and HTTPS WebDAV are live; SMB2/SMB3 remains unsupported due to lack of a maintained client.',
    category: 'network',
    iconName: 'Server',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['ftp', 'ftps', 'sftp', 'smb', 'ssh', 'samba', 'nas', 'ssh2'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Network'],
    platformRequirements: 'backend',
    implementationStatus: 'partially_implemented',
    limitationsNote: 'SFTP (ssh2), FTPS (TLS 1.2+ via basic-ftp), explicit opt-in FTP, and WebDAV are live; SMB/CIFS remains unsupported because no maintained Node SMB2/3 library is available.',
    target: { kind: 'workspace', workspaceId: 'network_suite', initialTab: 'protocols' },
    featuredInCategory: true,
  },
  {
    id: 'connection_diagnostics',
    name: 'Connection Diagnostics',
    shortDescription: 'Test backend & cloud health',
    fullDescription: 'Test local Express backend latency, authentication session state, connected WebDAV endpoints, and browser online status.',
    category: 'network',
    iconName: 'Activity',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['diagnostics', 'ping', 'health', 'test', 'connection', 'latency'],
    supportedFileTypes: [],
    requiredPermissions: ['Network'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'network_suite', initialTab: 'diagnostics' },
  },
  {
    id: 'network_transfers',
    name: 'Transfer History',
    shortDescription: 'Review past operations',
    fullDescription: 'Inspect completed, failed, and cancelled uploads, downloads, cloud transfers, syncs, and backups.',
    category: 'network',
    iconName: 'History',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['transfer', 'history', 'downloads', 'uploads', 'operations'],
    supportedFileTypes: ['*'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'transfers' },
  },
  {
    id: 'cloud_backup_scheduler',
    name: 'Backup Scheduler',
    shortDescription: 'Versioned ZIP snapshots',
    fullDescription: 'Create SHA-256 verified backups of preferences, bookmarks, and orders and configure Android WorkManager background sync.',
    category: 'network',
    iconName: 'CalendarClock',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['backup', 'schedule', 'workmanager', 'restore', 'snapshot'],
    supportedFileTypes: ['zip'],
    requiredPermissions: ['Admin Session'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'cloud' },
  },

  /* ==================== 6. SECURITY & PRIVACY TOOLS (8) ==================== */
  {
    id: 'file_encryption',
    name: 'File Encryption',
    shortDescription: 'AES-256-GCM encrypt/decrypt',
    fullDescription: 'Encrypt and decrypt files using scrypt key derivation and authenticated AES-256-GCM (.zmenc). Passwords are never stored.',
    category: 'security',
    iconName: 'Lock',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['encrypt', 'decrypt', 'aes', 'gcm', 'password', 'cipher', 'zmenc'],
    supportedFileTypes: ['*', 'zmenc'],
    requiredPermissions: ['Admin Session', 'Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'crypto' },
    featuredInCategory: true,
  },
  {
    id: 'secure_vault',
    name: 'Secure File Vault',
    shortDescription: 'Transactional AES-256-GCM vault',
    fullDescription: 'Lock sensitive files transactionally inside an AES-256-GCM encrypted vault with SHA-256 ciphertext verification, recovery scan, and non-overwriting unlock (passphrase never stored).',
    category: 'security',
    iconName: 'Vault',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['vault', 'safe', 'private', 'encrypt', 'password', 'protected', 'recover'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Admin Session', 'Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'vault' },
    featuredInCategory: true,
  },
  {
    id: 'privacy_cleaner',
    name: 'Privacy Cleaner',
    shortDescription: 'Clear traces & temp files',
    fullDescription: 'Clear recent file history, empty recycle bin, inspect temp files, and review honest flash-storage erasure limitations.',
    category: 'security',
    iconName: 'Trash2',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['privacy', 'clean', 'secure delete', 'traces', 'history', 'flash'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Admin Session'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'privacy' },
    featuredInCategory: true,
  },
  {
    id: 'sensitive_file_finder',
    name: 'Sensitive File Finder',
    shortDescription: 'Find keys, .env & certs',
    fullDescription: 'Scan local workspace filenames locally (never uploaded) for potentially sensitive files like .env, .pem, .key, .keystore, and .jks.',
    category: 'security',
    iconName: 'EyeOff',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['sensitive', 'env', 'keys', 'secrets', 'keystore', 'audit', 'privacy'],
    supportedFileTypes: ['env', 'pem', 'key', 'jks', 'keystore', 'p12'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'sensitive' },
    featuredInCategory: true,
  },
  {
    id: 'hidden_file_viewer',
    name: 'Hidden File Viewer',
    shortDescription: 'Inspect dotfiles & hidden',
    fullDescription: 'List hidden dotfiles and directories inside your managed storage without silently altering system folders.',
    category: 'security',
    iconName: 'Eye',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['hidden', 'dotfiles', 'secret', 'viewer'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'hidden' },
  },
  {
    id: 'certificate_inspector',
    name: 'Certificate Inspector',
    shortDescription: 'Inspect X.509 PEM/CRT',
    fullDescription: 'Parse X.509 PEM/DER certificates to inspect subject, issuer, serial, validity window, and SHA-256 fingerprint.',
    category: 'security',
    iconName: 'Award',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['certificate', 'x509', 'pem', 'crt', 'tls', 'ssl', 'fingerprint'],
    supportedFileTypes: ['pem', 'crt', 'cer', 'der'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'certificate' },
  },
  {
    id: 'file_integrity_verifier',
    name: 'Integrity Verifier',
    shortDescription: 'Verify hash matches',
    fullDescription: 'Compare computed SHA-256/SHA-512/MD5 digests against expected checksum strings to verify downloads and backups.',
    category: 'security',
    iconName: 'CheckCircle2',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['integrity', 'verify', 'checksum', 'sha256', 'tamper'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'checksum_generator' },
  },
  {
    id: 'permission_auditor',
    name: 'Permission Auditor',
    shortDescription: 'Audit risky modes',
    fullDescription: 'Audit file permissions and flag world-writable modes or special POSIX bits (SUID/SGID/Sticky) alongside scoped-storage status.',
    category: 'security',
    iconName: 'ShieldAlert',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['audit', 'permissions', 'world writable', 'suid', 'security'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'file_permissions' },
  },
  {
    id: 'file_safety_check',
    name: 'File Safety Check',
    shortDescription: 'Heuristic format & archive audit',
    fullDescription: 'Inspect local files for structural risk indicators including magic-byte/MIME/extension mismatch, double extensions, executable/installable types, archive path traversal, zip-bomb expansion ratios, malformed metadata, and embedded active links. Heuristic inspection only — not antivirus or malware detection.',
    category: 'security',
    iconName: 'ShieldAlert',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['safety', 'heuristic', 'risk', 'spoof', 'double extension', 'zip bomb', 'traversal', 'audit', 'malware'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    capabilityStatus: 'implemented',
    behavior: 'read_only',
    supportsCancellation: true,
    supportedOutputs: ['safety_report_json'],
    badge: 'New',
    limitationsNote: 'Heuristic structural check only; does not perform antivirus signature scanning or guarantee that any file is safe.',
    target: { kind: 'workspace', workspaceId: 'security_suite', initialTab: 'safety_check' },
    featuredInCategory: true,
  },

  /* ==================== 7. TEXT, CODE & DOCUMENT TOOLS (12) ==================== */
  {
    id: 'json_tools',
    name: 'JSON Formatter',
    shortDescription: 'Format, validate & minify',
    fullDescription: 'Pretty-print, validate with exact error messages, and minify JSON documents with copy and file export.',
    category: 'code',
    iconName: 'Braces',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['json', 'format', 'validate', 'minify', 'pretty', 'lint'],
    supportedFileTypes: ['json', 'geojson'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'json' },
    featuredInCategory: true,
  },
  {
    id: 'xml_tools',
    name: 'XML Formatter',
    shortDescription: 'Format & validate XML',
    fullDescription: 'Indent and structurally validate XML documents (including Android XML layouts and manifests) with mismatch diagnostics.',
    category: 'code',
    iconName: 'Code2',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['xml', 'format', 'validate', 'indent', 'android xml'],
    supportedFileTypes: ['xml', 'svg', 'plist'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'xml' },
    featuredInCategory: true,
  },
  {
    id: 'regex_tester',
    name: 'Regex Tester',
    shortDescription: 'Test patterns & groups',
    fullDescription: 'Test JavaScript regular expressions with flags (g/i/m/s), live match highlights, capture groups, and replace preview.',
    category: 'code',
    iconName: 'Regex',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['regex', 'regexp', 'pattern', 'match', 'replace', 'groups'],
    supportedFileTypes: ['txt', '*'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'regex' },
    featuredInCategory: true,
  },
  {
    id: 'encoders_decoders',
    name: 'Base64 / URL / HTML',
    shortDescription: 'Encode & decode text',
    fullDescription: 'UTF-8 safe Base64, URL component, and HTML entity encoder/decoder with instant swap and clipboard copy.',
    category: 'code',
    iconName: 'Binary',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['base64', 'url', 'html', 'encode', 'decode', 'escape'],
    supportedFileTypes: ['txt'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'encode' },
    featuredInCategory: true,
  },
  {
    id: 'csv_editor',
    name: 'CSV Viewer & Editor',
    shortDescription: 'Table view & RFC-4180 export',
    fullDescription: 'Inspect, edit cells, add rows, and export RFC-4180 compliant CSV data directly inside the toolbox.',
    category: 'code',
    iconName: 'Table2',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['csv', 'tsv', 'table', 'spreadsheet', 'editor'],
    supportedFileTypes: ['csv', 'tsv'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'csv' },
  },
  {
    id: 'markdown_preview',
    name: 'Markdown Previewer',
    shortDescription: 'Safe live MD preview',
    fullDescription: 'Write and preview Markdown headings, lists, code blocks, quotes, and tables using safe React node rendering (zero raw HTML XSS).',
    category: 'code',
    iconName: 'FileText',
    iconTint: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    keywords: ['markdown', 'md', 'preview', 'docs', 'readme'],
    supportedFileTypes: ['md', 'markdown'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'markdown' },
  },
  {
    id: 'text_diff',
    name: 'Text Diff',
    shortDescription: 'Line-by-line text diff',
    fullDescription: 'Compare two text snippets side-by-side or unified with exact added, removed, and unchanged line counts.',
    category: 'code',
    iconName: 'GitCompare',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['diff', 'text', 'compare', 'patch', 'changes'],
    supportedFileTypes: ['txt', 'md', 'json', 'ts', 'js'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'diff' },
  },
  {
    id: 'text_transforms',
    name: 'Text Utilities',
    shortDescription: 'Sort, dedupe, case & count',
    fullDescription: 'Word/char/line/reading-time counter, line sorter, duplicate line remover, search & replace, and case converter (camel/snake/kebab/title).',
    category: 'code',
    iconName: 'Type',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['word count', 'sort lines', 'duplicate lines', 'case converter', 'camelCase', 'snake_case'],
    supportedFileTypes: ['txt', 'md', 'csv'],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'code_suite', initialTab: 'transform' },
  },
  {
    id: 'hex_viewer',
    name: 'Hex & Binary Viewer',
    shortDescription: 'Bounded hex/ASCII dump',
    fullDescription: 'Inspect binary files in chunked 16-byte hexadecimal + ASCII rows without loading multi-gigabyte files into memory.',
    category: 'code',
    iconName: 'Terminal',
    iconTint: 'bg-slate-600/12 text-slate-700 dark:text-slate-300',
    keywords: ['hex', 'binary', 'bytes', 'ascii', 'dump', 'inspector'],
    supportedFileTypes: ['bin', 'dat', 'so', 'dex', 'exe', '*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'file_type_detector' },
  },
  {
    id: 'code_editor_studio',
    name: 'Code & App Studio',
    shortDescription: 'Edit & bundle projects',
    fullDescription: 'Full App Builder Studio & code editor for HTML, CSS, JS, TS, JSON, and document formats with live preview.',
    category: 'code',
    iconName: 'Hammer',
    iconTint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
    keywords: ['code', 'editor', 'app builder', 'html', 'javascript', 'studio'],
    supportedFileTypes: ['html', 'css', 'js', 'ts', 'json', 'md'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'app_builder' },
  },

  /* ==================== 8. STORAGE & DEVICE UTILITIES (7) ==================== */
  {
    id: 'storage_analyzer',
    name: 'Storage Health',
    shortDescription: 'Volume & category usage',
    fullDescription: 'Analyze total volume capacity, category breakdown, largest files, duplicate waste, and recycle bin footprint.',
    category: 'storage',
    iconName: 'HardDrive',
    iconTint: 'bg-blue-500/12 text-blue-600 dark:text-sky-400',
    keywords: ['storage', 'health', 'analyzer', 'disk', 'capacity', 'usage'],
    supportedFileTypes: [],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'storage_analyzer' },
    featuredInCategory: true,
  },
  {
    id: 'large_file_finder',
    name: 'Large File Finder',
    shortDescription: 'Find biggest space hogs',
    fullDescription: 'Scan local storage with a configurable size threshold (e.g. >1 MB, >10 MB, >100 MB) to locate and review large files.',
    category: 'storage',
    iconName: 'ArrowUpWideNarrow',
    iconTint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    keywords: ['large', 'big', 'heavy', 'files', 'space', 'cleanup'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'large' },
    featuredInCategory: true,
  },
  {
    id: 'empty_folder_finder',
    name: 'Empty Folder Finder',
    shortDescription: 'Locate & clean empty dirs',
    fullDescription: 'Find empty nested directories across managed storage and remove selected empty folders only after explicit confirmation.',
    category: 'storage',
    iconName: 'FolderMinus',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['empty', 'folders', 'directories', 'cleanup', 'prune'],
    supportedFileTypes: ['folder'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'empty' },
    featuredInCategory: true,
  },
  {
    id: 'directory_tree',
    name: 'Directory Tree Viewer',
    shortDescription: 'Visual folder hierarchy',
    fullDescription: 'Inspect and export an indented ASCII directory tree of any folder with file counts and sizes.',
    category: 'storage',
    iconName: 'Network',
    iconTint: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    keywords: ['tree', 'hierarchy', 'structure', 'ascii', 'folders'],
    supportedFileTypes: ['folder'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'tree' },
    featuredInCategory: true,
  },
  {
    id: 'file_age_cleanup',
    name: 'Age & Temp Inspector',
    shortDescription: 'Old & temporary files',
    fullDescription: 'Analyze file age distribution (24h, 7d, 30d, 90d, >1y) and detect temporary (.tmp, .bak, .log, ~$) files for confirmed cleanup.',
    category: 'storage',
    iconName: 'Clock',
    iconTint: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    keywords: ['age', 'old', 'temp', 'tmp', 'bak', 'cleanup', 'assistant'],
    supportedFileTypes: ['tmp', 'bak', 'log', '*'],
    requiredPermissions: ['Storage Read'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'age' },
  },
  {
    id: 'dual_pane_explorer',
    name: 'Dual-Pane Browser',
    shortDescription: 'Two-window MT view',
    fullDescription: 'Browse and transfer files across two independent side-by-side storage panes simultaneously.',
    category: 'storage',
    iconName: 'Columns2',
    iconTint: 'bg-purple-500/12 text-purple-600 dark:text-purple-400',
    keywords: ['dual pane', 'split', 'mt manager', 'two window'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Storage Read/Write'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'dual_pane' },
  },
  {
    id: 'sdcard_usb_storage',
    name: 'SD Card & USB OTG',
    shortDescription: 'Removable volumes & SAF',
    fullDescription: 'Inspect removable SD Card / USB OTG volumes and Android Storage Access Framework (SAF) folder grants.',
    category: 'storage',
    iconName: 'Usb',
    iconTint: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-400',
    keywords: ['sd card', 'usb', 'otg', 'saf', 'removable', 'storage access'],
    supportedFileTypes: ['*'],
    requiredPermissions: ['Android SAF'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    target: { kind: 'navigate', section: 'sdcard' },
  },
  {
    id: 'device_system_info',
    name: 'Device & System Info',
    shortDescription: 'Privacy-safe hardware & OS info',
    fullDescription: 'Inspect Android/runtime OS version, model, CPU ABIs, labeled app-process vs. whole-device memory, accessible storage volumes, permission status, and connectivity type. Never collects IMEI, hardware serials, advertising IDs, contacts, or location.',
    category: 'storage',
    iconName: 'Cpu',
    iconTint: 'bg-teal-500/12 text-teal-600 dark:text-teal-400',
    keywords: ['device', 'system', 'info', 'diagnostics', 'ram', 'memory', 'abi', 'android', 'permissions', 'hardware'],
    supportedFileTypes: [],
    requiredPermissions: [],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    capabilityStatus: 'implemented',
    behavior: 'read_only',
    supportsCancellation: false,
    supportedOutputs: ['diagnostics_report_json'],
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'device_info' },
    featuredInCategory: true,
  },
  {
    id: 'backup_verifier',
    name: 'Backup Verifier & Preview',
    shortDescription: 'Verify backups & preview restore',
    fullDescription: 'Independently verify backup archive manifests, SHA-256 checksums, and zip-slip safety, preview exact restore creates/replacements/conflicts before confirmation, and perform staged restore with recovery state.',
    category: 'storage',
    iconName: 'ShieldCheck',
    iconTint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    keywords: ['backup', 'verify', 'restore', 'preview', 'dry run', 'integrity', 'manifest', 'recovery'],
    supportedFileTypes: ['zip'],
    requiredPermissions: ['Storage Read', 'Admin Session'],
    platformRequirements: 'all',
    implementationStatus: 'fully_implemented',
    capabilityStatus: 'implemented',
    behavior: 'destructive',
    supportsCancellation: false,
    supportedOutputs: ['verification_report_json', 'restore_preview'],
    badge: 'New',
    target: { kind: 'workspace', workspaceId: 'storage_suite', initialTab: 'backup_verify' },
    featuredInCategory: true,
  },
];

const DESTRUCTIVE_TOOL_IDS = new Set([
  'batch_renamer',
  'folder_sync',
  'file_permissions',
  'file_splitter',
  'duplicate_finder',
  'batch_organizer',
  'file_version_history',
  'archive_manager',
  'batch_extract',
  'file_encryption',
  'secure_vault',
  'privacy_cleaner',
  'empty_folder_finder',
  'backup_verifier',
  'cloud_backup_scheduler',
  'metadata_cleaner',
]);

const CANCELLABLE_TOOL_IDS = new Set([
  'storage_analyzer',
  'duplicate_finder',
  'checksum_generator',
  'file_integrity_verifier',
  'large_file_finder',
  'empty_folder_finder',
  'directory_tree',
  'file_age_cleanup',
  'content_search',
  'archive_search',
  'batch_extract',
  'file_safety_check',
  'sensitive_file_finder',
]);

const CREDENTIAL_TOOL_IDS = new Set(['webdav_tools', 'cloud_manager', 'ftp_sftp_smb']);

function deriveDefaultCapabilityStatus(tool: RawToolDefinition): ToolCapabilityStatus {
  if (tool.capabilityStatus) return tool.capabilityStatus;
  if (tool.implementationStatus === 'requires_configuration') return 'credentials_required';
  if (tool.implementationStatus === 'android_native_required') return 'device_test_required';
  if (tool.implementationStatus === 'partially_implemented') return 'partially_supported';
  return 'implemented';
}

function deriveHandlerId(target: ToolExecutionTarget): string {
  if (target.kind === 'workspace') {
    return target.initialTab ? `${target.workspaceId}:${target.initialTab}` : target.workspaceId;
  }
  if (target.kind === 'navigate') return `nav:${target.section}`;
  return 'modal:global_search';
}

export const TOOL_REGISTRY: readonly ToolDefinition[] = RAW_TOOL_REGISTRY.map((raw) => ({
  ...raw,
  capabilityStatus: deriveDefaultCapabilityStatus(raw),
  behavior: raw.behavior ?? (DESTRUCTIVE_TOOL_IDS.has(raw.id) ? 'destructive' : 'read_only'),
  supportsCancellation: raw.supportsCancellation ?? CANCELLABLE_TOOL_IDS.has(raw.id),
  supportedOutputs: raw.supportedOutputs ?? ['interactive_view'],
  requiresCredentials: raw.requiresCredentials ?? CREDENTIAL_TOOL_IDS.has(raw.id),
  handlerId: raw.handlerId ?? deriveHandlerId(raw.target),
}));

export interface ToolRuntimeEnvironment {
  isNativeAndroid: boolean;
  hasBackendConnection: boolean;
  hasStoragePermission?: boolean;
  hasConfiguredCloudCredentials?: boolean;
}

export function normalizeToolboxPreferences(
  raw?: Partial<ToolboxPreferences> | null
): ToolboxPreferences {
  const validToolIds = new Set(TOOL_REGISTRY.map((t) => t.id));
  const validCategories = new Set<ToolCategoryId>(DEFAULT_CATEGORY_ORDER);

  const favorites = Array.isArray(raw?.favorites)
    ? Array.from(new Set(raw.favorites.filter((id) => validToolIds.has(id))))
    : [];

  const disabledToolIds = Array.isArray(raw?.disabledToolIds)
    ? Array.from(new Set(raw.disabledToolIds.filter((id) => validToolIds.has(id))))
    : [];

  const recentUsage: ToolboxUsageEntry[] = Array.isArray(raw?.recentUsage)
    ? raw.recentUsage
        .filter(
          (entry) =>
            entry &&
            typeof entry.toolId === 'string' &&
            validToolIds.has(entry.toolId) &&
            Number.isFinite(entry.lastUsedAt)
        )
        .map((entry) => ({
          toolId: entry.toolId,
          lastUsedAt: Number(entry.lastUsedAt),
          launchCount: Math.max(1, Math.round(Number(entry.launchCount) || 1)),
        }))
        .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
        .slice(0, 30)
    : [];

  const orderedCats: ToolCategoryId[] = [];
  if (Array.isArray(raw?.categoryOrder)) {
    for (const c of raw.categoryOrder) {
      if (validCategories.has(c) && !orderedCats.includes(c)) {
        orderedCats.push(c);
      }
    }
  }
  for (const fallback of DEFAULT_CATEGORY_ORDER) {
    if (!orderedCats.includes(fallback)) {
      orderedCats.push(fallback);
    }
  }

  const recentSearches = Array.isArray(raw?.recentSearches)
    ? Array.from(
        new Set(
          raw.recentSearches
            .map((s) => String(s || '').trim())
            .filter((s) => s.length > 0 && s.length <= 80)
        )
      ).slice(0, 10)
    : [];

  return {
    favorites,
    recentUsage,
    disabledToolIds,
    categoryOrder: orderedCats,
    recentSearches,
  };
}

export function evaluateToolAvailability(
  tool: ToolDefinition,
  env: ToolRuntimeEnvironment
): ToolAvailabilityResult {
  const makeResult = (
    status: ToolCapabilityStatus,
    reason?: string,
    canLaunch = true
  ): ToolAvailabilityResult => ({
    state: status,
    capabilityStatus: status,
    label: TOOL_CAPABILITY_LABELS[status],
    reason,
    canLaunch,
  });

  if (tool.capabilityStatus === 'unsupported') {
    return makeResult(
      'unsupported',
      tool.limitationsNote || 'Unsupported on this platform or runtime.',
      true
    );
  }
  if (tool.platformRequirements === 'android' && !env.isNativeAndroid) {
    return makeResult(
      'unsupported',
      tool.limitationsNote || 'Requires the native Android APK runtime (PackageManager / native OS APIs).',
      true
    );
  }
  if (tool.platformRequirements === 'android' && env.isNativeAndroid) {
    return makeResult(
      tool.capabilityStatus === 'device_test_required' ? 'device_test_required' : 'implemented',
      tool.limitationsNote || 'Native Android implementation requires physical Android device verification.',
      true
    );
  }
  if (tool.platformRequirements === 'backend' && !env.hasBackendConnection && !env.isNativeAndroid) {
    return makeResult(
      'unavailable',
      'Backend service is currently unreachable. Start the local backend server with "npm run dev".',
      true
    );
  }
  if (
    env.hasStoragePermission === false &&
    tool.requiredPermissions.some((p) => /storage/i.test(p))
  ) {
    return makeResult(
      'permission_required',
      `Required permission not granted: ${tool.requiredPermissions.join(', ')}.`,
      true
    );
  }
  if (
    tool.implementationStatus === 'requires_configuration' ||
    (tool.requiresCredentials && env.hasConfiguredCloudCredentials === false && tool.id === 'webdav_tools')
  ) {
    return makeResult(
      'credentials_required',
      tool.limitationsNote || 'Configure valid server credentials or account sign-in to use this tool.',
      true
    );
  }
  if (
    tool.implementationStatus === 'partially_implemented' ||
    tool.capabilityStatus === 'partially_supported'
  ) {
    return makeResult(
      'partially_supported',
      tool.limitationsNote || 'Core workflows are live with documented platform/codec limits.',
      true
    );
  }
  if (tool.capabilityStatus === 'device_test_required') {
    return makeResult(
      'device_test_required',
      tool.limitationsNote || 'Implemented and tested locally; requires verification on a physical Android device.',
      true
    );
  }
  if (tool.capabilityStatus === 'permission_required') {
    return makeResult(
      'permission_required',
      tool.limitationsNote || `Requires permissions: ${tool.requiredPermissions.join(', ')}.`,
      true
    );
  }
  if (tool.capabilityStatus === 'unavailable') {
    return makeResult(
      'unavailable',
      tool.limitationsNote || 'Temporarily unavailable in this runtime environment.',
      true
    );
  }
  return makeResult('implemented', undefined, true);
}

export function getToolById(toolId: string): ToolDefinition | undefined {
  return TOOL_REGISTRY.find((t) => t.id === toolId);
}

export interface ToolRegistryValidationIssue {
  toolId: string;
  message: string;
}

export function validateToolRegistry(
  registry: readonly ToolDefinition[] = TOOL_REGISTRY
): { valid: boolean; issues: ToolRegistryValidationIssue[] } {
  const issues: ToolRegistryValidationIssue[] = [];
  const seenIds = new Set<string>();
  const validStatuses = new Set<ToolCapabilityStatus>(ALL_TOOL_CAPABILITY_STATUSES);

  for (const tool of registry) {
    if (!tool.id || !tool.id.trim()) {
      issues.push({ toolId: '(empty)', message: 'Tool ID must not be empty.' });
    } else if (seenIds.has(tool.id)) {
      issues.push({ toolId: tool.id, message: `Duplicate tool ID "${tool.id}".` });
    } else {
      seenIds.add(tool.id);
    }

    if (!TOOL_CATEGORIES[tool.category]) {
      issues.push({ toolId: tool.id, message: `Invalid category "${tool.category}".` });
    }
    if (!validStatuses.has(tool.capabilityStatus)) {
      issues.push({
        toolId: tool.id,
        message: `Invalid 7-state capabilityStatus "${String(tool.capabilityStatus)}".`,
      });
    }
    if (!tool.handlerId || !tool.handlerId.trim()) {
      issues.push({ toolId: tool.id, message: 'Missing handlerId for tool dispatch.' });
    }
    if (!tool.name.trim() || !tool.shortDescription.trim() || !tool.fullDescription.trim()) {
      issues.push({ toolId: tool.id, message: 'Tool must provide non-empty name and descriptions.' });
    }
  }

  return { valid: issues.length === 0, issues };
}

export interface ToolSearchFilterOptions {
  query: string;
  category?: ToolCategoryId | 'all';
  onlyFavorites?: boolean;
  onlyAvailable?: boolean;
  statusFilter?: 'all' | ToolCapabilityStatus;
  includeDisabled?: boolean;
  prefs: ToolboxPreferences;
  env: ToolRuntimeEnvironment;
}

export function searchAndFilterTools(options: ToolSearchFilterOptions): ToolDefinition[] {
  const q = options.query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const favSet = new Set(options.prefs.favorites);
  const disabledSet = new Set(options.prefs.disabledToolIds);

  return TOOL_REGISTRY.filter((tool) => {
    if (!options.includeDisabled && disabledSet.has(tool.id)) return false;
    if (options.category && options.category !== 'all' && tool.category !== options.category) {
      return false;
    }
    if (options.onlyFavorites && !favSet.has(tool.id)) return false;
    if (options.onlyAvailable) {
      const avail = evaluateToolAvailability(tool, options.env);
      if (
        avail.capabilityStatus !== 'implemented' &&
        avail.capabilityStatus !== 'partially_supported' &&
        avail.capabilityStatus !== 'device_test_required'
      ) {
        return false;
      }
    }
    if (options.statusFilter && options.statusFilter !== 'all') {
      const avail = evaluateToolAvailability(tool, options.env);
      if (avail.capabilityStatus !== options.statusFilter) return false;
    }
    if (tokens.length === 0) return true;

    const categoryMeta = TOOL_CATEGORIES[tool.category];
    const haystack = [
      tool.name,
      tool.shortDescription,
      tool.fullDescription,
      tool.category,
      categoryMeta.name,
      categoryMeta.shortName,
      ...tool.keywords,
      ...tool.supportedFileTypes,
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((tok) => haystack.includes(tok));
  });
}

export function groupToolsByCategory(
  tools: ToolDefinition[],
  categoryOrder: ToolCategoryId[] = DEFAULT_CATEGORY_ORDER
): Array<{ category: ToolCategoryMeta; tools: ToolDefinition[] }> {
  const map = new Map<ToolCategoryId, ToolDefinition[]>();
  for (const tool of tools) {
    const list = map.get(tool.category) || [];
    list.push(tool);
    map.set(tool.category, list);
  }
  const result: Array<{ category: ToolCategoryMeta; tools: ToolDefinition[] }> = [];
  for (const catId of categoryOrder) {
    const items = map.get(catId);
    if (items && items.length > 0) {
      result.push({ category: TOOL_CATEGORIES[catId], tools: items });
    }
  }
  return result;
}

export function recordToolLaunchInPrefs(
  prefs: ToolboxPreferences,
  toolId: string,
  nowMs = Date.now()
): ToolboxPreferences {
  if (!getToolById(toolId)) return prefs;
  const existing = prefs.recentUsage.find((u) => u.toolId === toolId);
  const nextEntry: ToolboxUsageEntry = {
    toolId,
    lastUsedAt: nowMs,
    launchCount: (existing?.launchCount || 0) + 1,
  };
  const nextRecent = [
    nextEntry,
    ...prefs.recentUsage.filter((u) => u.toolId !== toolId),
  ].slice(0, 30);

  return {
    ...prefs,
    recentUsage: nextRecent,
  };
}

export function toggleToolFavoriteInPrefs(
  prefs: ToolboxPreferences,
  toolId: string
): ToolboxPreferences {
  if (!getToolById(toolId)) return prefs;
  const exists = prefs.favorites.includes(toolId);
  return {
    ...prefs,
    favorites: exists
      ? prefs.favorites.filter((id) => id !== toolId)
      : [toolId, ...prefs.favorites],
  };
}

export function recordSearchQueryInPrefs(
  prefs: ToolboxPreferences,
  query: string
): ToolboxPreferences {
  const clean = query.trim();
  if (!clean) return prefs;
  return {
    ...prefs,
    recentSearches: [
      clean,
      ...prefs.recentSearches.filter((s) => s.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, 10),
  };
}

export function getMostUsedToolsFromPrefs(
  prefs: ToolboxPreferences,
  limit = 6
): Array<{ tool: ToolDefinition; launchCount: number; lastUsedAt: number }> {
  const disabledSet = new Set(prefs.disabledToolIds);
  return [...prefs.recentUsage]
    .filter((u) => !disabledSet.has(u.toolId))
    .sort((a, b) => b.launchCount - a.launchCount || b.lastUsedAt - a.lastUsedAt)
    .slice(0, limit)
    .map((u) => ({
      tool: getToolById(u.toolId)!,
      launchCount: u.launchCount,
      lastUsedAt: u.lastUsedAt,
    }))
    .filter((x) => Boolean(x.tool));
}

export function getRegistryCounts(): {
  total: number;
  fullyImplemented: number;
  partiallyImplemented: number;
  androidNativeRequired: number;
  requiresConfiguration: number;
  byCapabilityStatus: Record<ToolCapabilityStatus, number>;
  byCategory: Record<ToolCategoryId, number>;
} {
  const byCategory: Record<ToolCategoryId, number> = {
    files: 0,
    pdf: 0,
    apk: 0,
    archive: 0,
    media: 0,
    network: 0,
    security: 0,
    code: 0,
    storage: 0,
  };
  const byCapabilityStatus: Record<ToolCapabilityStatus, number> = {
    implemented: 0,
    device_test_required: 0,
    partially_supported: 0,
    permission_required: 0,
    credentials_required: 0,
    unsupported: 0,
    unavailable: 0,
  };
  let fullyImplemented = 0;
  let partiallyImplemented = 0;
  let androidNativeRequired = 0;
  let requiresConfiguration = 0;

  for (const t of TOOL_REGISTRY) {
    byCategory[t.category]++;
    byCapabilityStatus[t.capabilityStatus]++;
    if (t.implementationStatus === 'fully_implemented') fullyImplemented++;
    else if (t.implementationStatus === 'partially_implemented') partiallyImplemented++;
    else if (t.implementationStatus === 'android_native_required') androidNativeRequired++;
    else if (t.implementationStatus === 'requires_configuration') requiresConfiguration++;
  }

  return {
    total: TOOL_REGISTRY.length,
    fullyImplemented,
    partiallyImplemented,
    androidNativeRequired,
    requiresConfiguration,
    byCapabilityStatus,
    byCategory,
  };
}
