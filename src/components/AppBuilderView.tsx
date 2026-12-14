import React, { useCallback, useEffect, useState } from 'react';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createStarterXlsxBytes } from '../lib/spreadsheetWorkbook';
import {
  Archive,
  Code2,
  FilePlus2,
  FolderOpen,
  Hammer,
  Loader2,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
} from 'lucide-react';
import { api } from '../lib/api';
import { uint8ArrayToBase64 } from '../lib/fileMediaLoader';
import { formatBytes } from '../lib/format';
import {
  buildDocxBytes,
  buildPptxBytes,
  buildRtfFromText,
  bundleWebProjectToHtml,
  serializeICalendar,
  serializeVCard,
  STARTER_WEB_APP_FILES,
  type WebBuildResult,
  type WebProjectFile,
} from '../lib/universalFormatParsers';
import type { StorageItem } from '../types/fileManager';
import { MobileSafeTextarea } from './MobileSafeTextarea';

interface AppBuilderViewProps {
  onOpenFile: (item: StorageItem) => void;
  onStorageChanged: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const FORMAT_TEMPLATES: Array<{
  id: string;
  label: string;
  ext: string;
  category: string;
}> = [
  { id: 'docx', label: 'Word Document (.docx)', ext: 'docx', category: 'Documents' },
  { id: 'xlsx', label: 'Excel Workbook (.xlsx)', ext: 'xlsx', category: 'Spreadsheets' },
  { id: 'pptx', label: 'PowerPoint Deck (.pptx)', ext: 'pptx', category: 'Presentations' },
  { id: 'pdf', label: 'PDF Document (.pdf)', ext: 'pdf', category: 'PDF' },
  { id: 'rtf', label: 'Rich Text (.rtf)', ext: 'rtf', category: 'Documents' },
  { id: 'svg', label: 'Vector Graphic (.svg)', ext: 'svg', category: 'Images & Design' },
  { id: 'obj', label: '3D Object (.obj)', ext: 'obj', category: '3D Models' },
  { id: 'dxf', label: 'CAD Drawing (.dxf)', ext: 'dxf', category: 'CAD' },
  { id: 'ics', label: 'Calendar Event (.ics)', ext: 'ics', category: 'Calendar' },
  { id: 'vcf', label: 'Contact Card (.vcf)', ext: 'vcf', category: 'Contacts' },
  { id: 'env', label: 'Config (.env)', ext: 'env', category: 'Configuration' },
  { id: 'py', label: 'Python Script (.py)', ext: 'py', category: 'Code' },
];

export const AppBuilderView: React.FC<AppBuilderViewProps> = ({
  onOpenFile,
  onStorageChanged,
  onNotify,
}) => {
  const [projectFolder, setProjectFolder] = useState('MyWebApp');
  const [folders, setFolders] = useState<string[]>([]);
  const [files, setFiles] = useState<WebProjectFile[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildResult, setBuildResult] = useState<WebBuildResult | null>(null);
  const [previewFrame, setPreviewFrame] = useState<'mobile' | 'desktop'>('mobile');
  const [newFileName, setNewFileName] = useState('');
  const [creatingTemplate, setCreatingTemplate] = useState<string | null>(null);

  const scanProjectFolders = useCallback(async () => {
    try {
      const root = await api.listDirectory('local_internal', null, '', false);
      const dirs = root.items.filter((i) => i.isDirectory).map((i) => i.path);
      setFolders(dirs);
    } catch {
      // Ignore
    }
  }, []);

  const loadProjectFolder = useCallback(
    async (folderPath: string) => {
      const clean = folderPath.trim().replace(/^\/+|\/+$/g, '');
      if (!clean) return;
      setLoading(true);
      try {
        const dir = await api.listDirectory('local_internal', null, clean, false);
        const textCandidates = dir.items.filter(
          (i) =>
            !i.isDirectory &&
            /\.(html|htm|css|js|ts|jsx|tsx|json|svg|md|txt)$/i.test(i.name) &&
            !i.name.endsWith('.bundle.html')
        );
        const loaded: WebProjectFile[] = [];
        for (const item of textCandidates) {
          try {
            const res = await api.readTextContent('local_internal', null, item.path);
            loaded.push({ path: item.name, content: res.content });
          } catch {
            // Skip unreadable
          }
        }
        setProjectFolder(clean);
        setFiles(loaded);
        setActiveFilePath(loaded[0]?.path || '');
        if (loaded.length > 0) {
          setBuildResult(bundleWebProjectToHtml(loaded));
        } else {
          setBuildResult(null);
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Folder not found yet.', 'info');
        setFiles([]);
        setActiveFilePath('');
        setBuildResult(null);
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void scanProjectFolders();
  }, [scanProjectFolders]);

  const activeFile = files.find((f) => f.path === activeFilePath) || null;

  const handleInitStarterProject = async () => {
    const clean = projectFolder.trim().replace(/^\/+|\/+$/g, '') || 'MyWebApp';
    setLoading(true);
    try {
      await api.createFolder('local_internal', null, '', clean).catch(() => undefined);
      for (const f of STARTER_WEB_APP_FILES) {
        await api.saveTextContent('local_internal', null, `${clean}/${f.path}`, f.content);
      }
      setFiles(STARTER_WEB_APP_FILES.map((f) => ({ ...f })));
      setActiveFilePath('index.html');
      const built = bundleWebProjectToHtml(STARTER_WEB_APP_FILES);
      setBuildResult(built);
      await scanProjectFolders();
      onStorageChanged();
      onNotify(`Created starter web app project in /${clean}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to initialize project.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const normalizedProjectFolder = () =>
    projectFolder.trim().replace(/^\/+|\/+$/g, '') || 'MyWebApp';

  const handleSaveCurrentFile = async () => {
    if (!activeFile) return;
    const cleanFolder = normalizedProjectFolder();
    try {
      await api.saveTextContent(
        'local_internal',
        null,
        `${cleanFolder}/${activeFile.path}`,
        activeFile.content
      );
      onStorageChanged();
      onNotify(`Saved ${cleanFolder}/${activeFile.path}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save file.', 'error');
    }
  };

  const handleBuildApp = async () => {
    if (files.length === 0) {
      onNotify('Create or load a source project first.', 'error');
      return;
    }
    const cleanFolder = normalizedProjectFolder();
    setBuilding(true);
    try {
      // Save all open source files first
      for (const f of files) {
        await api.saveTextContent('local_internal', null, `${cleanFolder}/${f.path}`, f.content);
      }
      const res = bundleWebProjectToHtml(files);
      setBuildResult(res);
      const outPath = `${cleanFolder}/dist/app.bundle.html`;
      await api.saveTextContent('local_internal', null, outPath, res.bundledHtml);
      onStorageChanged();
      onNotify(
        `Built "${outPath}" (${formatBytes(res.outputSizeBytes)}, ${res.inlinedCssCount} CSS, ${res.inlinedJsCount} JS)`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Build failed.', 'error');
    } finally {
      setBuilding(false);
    }
  };

  const handlePackageZip = async () => {
    if (files.length === 0) return;
    const cleanFolder = normalizedProjectFolder();
    const baseName = cleanFolder.split('/').filter(Boolean).pop() || 'app';
    try {
      const res = await api.createArchive({
        providerId: 'local_internal',
        accountId: null,
        sourcePaths: [cleanFolder],
        destDir: '',
        archiveName: `${baseName}-build.zip`,
        format: 'zip',
      });
      onStorageChanged();
      onNotify(`Packaged "${res.path}" (${formatBytes(res.sizeBytes)})`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not package ZIP.', 'error');
    }
  };

  const handleAddFile = async () => {
    const cleanName = newFileName.trim().replace(/^\/+|\/+$/g, '');
    if (!cleanName) return;
    if (files.some((f) => f.path.toLowerCase() === cleanName.toLowerCase())) {
      onNotify(`File "${cleanName}" already exists in this project.`, 'error');
      return;
    }
    const cleanFolder = normalizedProjectFolder();
    const starter = cleanName.endsWith('.css')
      ? '/* Stylesheet */\n'
      : cleanName.endsWith('.js')
      ? '// Script\n'
      : cleanName.endsWith('.json')
      ? '{\n  "name": "app"\n}\n'
      : '';
    try {
      await api.saveTextContent('local_internal', null, `${cleanFolder}/${cleanName}`, starter);
      setFiles((prev) => [...prev, { path: cleanName, content: starter }]);
      setActiveFilePath(cleanName);
      setNewFileName('');
      onStorageChanged();
      onNotify(`Added "${cleanName}"`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add file.', 'error');
    }
  };

  const handleCreateFormattedFile = async (templateId: string, ext: string) => {
    setCreatingTemplate(templateId);
    const filename = `New_${templateId}_${Date.now().toString().slice(-4)}.${ext}`;
    try {
      if (ext === 'docx') {
        const bytes = await buildDocxBytes(['Document Title', 'Start editing this Word document directly in ZManager.']);
        await api.saveBinaryContent('local_internal', null, filename, uint8ArrayToBase64(bytes));
      } else if (ext === 'xlsx') {
        const bytes = await createStarterXlsxBytes(
          [
            ['Item', 'Quantity', 'Price'],
            ['Sample Entry', 1, 10],
          ],
          'Sheet1'
        );
        await api.saveBinaryContent(
          'local_internal',
          null,
          filename,
          uint8ArrayToBase64(bytes)
        );
      } else if (ext === 'pptx') {
        const bytes = await buildPptxBytes([
          { index: 1, title: 'Presentation Title', bullets: ['First key point', 'Second key point'] },
        ]);
        await api.saveBinaryContent('local_internal', null, filename, uint8ArrayToBase64(bytes));
      } else if (ext === 'pdf') {
        const doc = await PDFDocument.create();
        const page = doc.addPage([595, 842]);
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        page.drawText('New Editable PDF Document', { x: 50, y: 760, size: 20, font });
        const bytes = await doc.save();
        await api.saveBinaryContent('local_internal', null, filename, uint8ArrayToBase64(bytes));
      } else if (ext === 'rtf') {
        await api.saveTextContent('local_internal', null, filename, buildRtfFromText('Rich Text Document\nEditable directly on mobile.'));
      } else if (ext === 'svg') {
        await api.saveTextContent(
          'local_internal',
          null,
          filename,
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160">\n  <rect width="240" height="160" rx="20" fill="#1e293b"/>\n  <circle cx="120" cy="80" r="44" fill="#3b82f6"/>\n</svg>\n`
        );
      } else if (ext === 'obj') {
        await api.saveTextContent(
          'local_internal',
          null,
          filename,
          `# Pyramid 3D Object\nv 0 1 0\nv -1 -1 1\nv 1 -1 1\nv 1 -1 -1\nv -1 -1 -1\nf 1 2 3\nf 1 3 4\nf 1 4 5\nf 1 5 2\nf 2 5 4 3\n`
        );
      } else if (ext === 'dxf') {
        await api.saveTextContent(
          'local_internal',
          null,
          filename,
          `0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n0\n20\n0\n11\n120\n21\n0\n0\nLINE\n10\n120\n20\n0\n11\n120\n21\n80\n0\nLINE\n10\n120\n20\n80\n11\n0\n21\n80\n0\nLINE\n10\n0\n20\n80\n11\n0\n21\n0\n0\nCIRCLE\n10\n60\n20\n40\n40\n24\n0\nENDSEC\n0\nEOF\n`
        );
      } else if (ext === 'ics') {
        await api.saveTextContent(
          'local_internal',
          null,
          filename,
          serializeICalendar({
            summary: 'Project Milestone',
            dtstart: '20261215T090000Z',
            dtend: '20261215T100000Z',
            location: 'Studio',
            description: 'Created in ZManager',
          })
        );
      } else if (ext === 'vcf') {
        await api.saveTextContent(
          'local_internal',
          null,
          filename,
          serializeVCard({
            fullName: 'New Contact',
            org: 'Workspace',
            title: 'Member',
            phone: '+1-555-0199',
            email: 'contact@example.com',
            note: '',
          })
        );
      } else if (ext === 'env') {
        await api.saveTextContent('local_internal', null, filename, 'APP_NAME=ZManagerApp\nPORT=3000\n');
      } else {
        await api.saveTextContent('local_internal', null, filename, 'def main():\n    print("Hello from ZManager")\n\nif __name__ == "__main__":\n    main()\n');
      }

      onStorageChanged();
      const dir = await api.listDirectory('local_internal', null, '', false);
      const created = dir.items.find((i) => i.name === filename);
      onNotify(`Created "${filename}"`, 'success');
      if (created) onOpenFile(created);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create file.', 'error');
    } finally {
      setCreatingTemplate(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-5 lg:px-8 lg:py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            App Builder &amp; Format Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Build, preview, and package HTML/CSS/JS web apps from source folders, or create &amp; edit any mobile file format
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleInitStarterProject()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192c] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> New Starter App
          </button>
          <button
            type="button"
            disabled={building || files.length === 0}
            onClick={() => void handleBuildApp()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {building ? <Loader2 className="w-4 h-4 animate-spin" /> : <Hammer className="w-4 h-4" />}
            Build &amp; Run
          </button>
          <button
            type="button"
            disabled={files.length === 0}
            onClick={() => void handlePackageZip()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11192c] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 disabled:opacity-45 cursor-pointer"
          >
            <Archive className="w-4 h-4" /> Package .ZIP
          </button>
        </div>
      </div>

      {/* Project Folder Selector */}
      <div className="rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 p-4 flex flex-wrap items-center gap-3">
        <FolderOpen className="w-4 h-4 text-blue-500 shrink-0" />
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Project Folder:
        </label>
        <input
          type="text"
          aria-label="Project folder path"
          value={projectFolder}
          onChange={(e) => setProjectFolder(e.target.value)}
          className="flex-1 min-w-[160px] max-w-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
        />
        <button
          type="button"
          onClick={() => void loadProjectFolder(projectFolder)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Load Folder
        </button>
        {folders.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            <span className="text-slate-400">Existing:</span>
            {folders.slice(0, 6).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => void loadProjectFolder(dir)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
              >
                /{dir}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Main Workspace: Source Editor + Live Built App Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Files & Code Editor */}
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 overflow-hidden flex flex-col min-h-[460px]">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <Code2 className="w-4 h-4 text-blue-500 shrink-0 mr-1" />
              {files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setActiveFilePath(f.path)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono whitespace-nowrap cursor-pointer ${
                    f.path === activeFilePath
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>
            {activeFile && (
              <button
                type="button"
                onClick={() => void handleSaveCurrentFile()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> Save File
              </button>
            )}
          </div>

          {loading ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-500" /> Loading project...
            </div>
          ) : activeFile ? (
            <MobileSafeTextarea
              key={activeFile.path}
              aria-label={`Source code for ${activeFile.path}`}
              value={activeFile.content}
              onValueChange={(val) => {
                setFiles((prev) =>
                  prev.map((f) => (f.path === activeFile.path ? { ...f, content: val } : f))
                );
              }}
              spellCheck={false}
              className="flex-1 w-full p-4 font-mono text-xs leading-6 bg-slate-950 text-slate-100 focus:outline-none resize-none"
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <Hammer className="w-9 h-9 text-slate-400" />
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No source project loaded
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                Click &ldquo;New Starter App&rdquo; to scaffold an editable HTML/CSS/JS web app in
                Internal Storage, or load an existing project folder.
              </p>
              <button
                type="button"
                onClick={() => void handleInitStarterProject()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> Create Starter App
              </button>
            </div>
          )}

          {files.length > 0 && (
            <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex items-center gap-2">
              <input
                type="text"
                placeholder="Add file (e.g. utils.js)"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => void handleAddFile()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                Add File
              </button>
            </div>
          )}
        </div>

        {/* Right: Live Built App Preview */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 overflow-hidden flex flex-col min-h-[460px]">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Live Built App Preview
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPreviewFrame('mobile')}
                aria-label="Mobile preview size"
                className={`p-1.5 rounded-lg cursor-pointer ${
                  previewFrame === 'mobile'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewFrame('desktop')}
                aria-label="Desktop preview size"
                className={`p-1.5 rounded-lg cursor-pointer ${
                  previewFrame === 'desktop'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 bg-slate-100 dark:bg-[#090e1a] p-4 flex flex-col items-center justify-center">
            {buildResult ? (
              <iframe
                title="Built web app live preview"
                sandbox="allow-scripts allow-forms"
                srcDoc={buildResult.bundledHtml}
                className={`h-[380px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white shadow-lg transition-all ${
                  previewFrame === 'mobile' ? 'w-full max-w-[340px]' : 'w-full'
                }`}
              />
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400 text-center">
                Build your source project to run it live here and save <code>dist/app.bundle.html</code>.
              </div>
            )}
          </div>

          {buildResult && (
            <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141c2e] text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <span>
                Bundle: {formatBytes(buildResult.outputSizeBytes)} · {buildResult.inlinedCssCount}{' '}
                CSS · {buildResult.inlinedJsCount} JS
              </span>
              {buildResult.warnings.length > 0 && (
                <span className="text-amber-500">{buildResult.warnings[0]}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create & Edit Any File Format Section */}
      <section className="rounded-2xl bg-white dark:bg-[#11192c] border border-slate-200/90 dark:border-slate-800/90 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Create &amp; Edit Any Supported File Format
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Tap any format to create a real editable file in Internal Storage and open its dedicated studio editor
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {FORMAT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={creatingTemplate !== null}
              onClick={() => void handleCreateFormattedFile(tpl.id, tpl.ext)}
              className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0d1424] hover:border-blue-500 transition-colors cursor-pointer disabled:opacity-50"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {tpl.label}
                </span>
                <FilePlus2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {tpl.category}
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
