import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
} from 'lucide-react';
import {
  analyzeTextMetrics,
  computeLineDiff,
  convertTextCase,
  decodeBase64Utf8,
  decodeHtmlEntities,
  encodeBase64Utf8,
  encodeHtmlEntities,
  formatAndValidateXml,
  formatOrMinifyJson,
  parseCsvRows,
  parseMarkdownSafe,
  removeDuplicateLines,
  serializeCsvRows,
  sortLines,
  testRegexPattern,
} from '../../lib/textCodeToolsEngine';
import { api } from '../../lib/api';
import { WorkspaceFilePicker } from './ToolIconResolver';

export type CodeToolTab =
  | 'json'
  | 'xml'
  | 'regex'
  | 'encode'
  | 'csv'
  | 'markdown'
  | 'diff'
  | 'transform';

const TABS: Array<{ id: CodeToolTab; label: string }> = [
  { id: 'json', label: 'JSON' },
  { id: 'xml', label: 'XML' },
  { id: 'regex', label: 'Regex' },
  { id: 'encode', label: 'Base64 / URL / HTML' },
  { id: 'csv', label: 'CSV Table' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'diff', label: 'Text Diff' },
  { id: 'transform', label: 'Text Utilities' },
];

export function CodeToolsWorkspace({
  initialTab = 'json',
  onNotify,
}: {
  initialTab?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<CodeToolTab>(
    TABS.some((t) => t.id === initialTab) ? (initialTab as CodeToolTab) : 'json'
  );

  useEffect(() => {
    if (initialTab && TABS.some((t) => t.id === initialTab)) {
      setTab(initialTab as CodeToolTab);
    }
  }, [initialTab]);

  // JSON
  const [jsonInput, setJsonInput] = useState('{"app":"Manager","version":"2.4.0","features":["tools","apk","vault","pdf","sftp","7z"]}');
  const [jsonMode, setJsonMode] = useState<'format' | 'minify'>('format');
  const jsonResult = useMemo(() => formatOrMinifyJson(jsonInput, jsonMode, 2), [jsonInput, jsonMode]);

  // XML
  const [xmlInput, setXmlInput] = useState(
    '<?xml version="1.0" encoding="utf-8"?><manifest package="com.nexus.filemanager"><uses-permission name="INTERNET"/></manifest>'
  );
  const xmlResult = useMemo(() => formatAndValidateXml(xmlInput), [xmlInput]);

  // Regex
  const [regexPattern, setRegexPattern] = useState('\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b');
  const [regexFlags, setRegexFlags] = useState('gi');
  const [regexSample, setRegexSample] = useState(
    'Contact admin@example.com or support@manager.local for help.'
  );
  const regexResult = useMemo(
    () => testRegexPattern(regexPattern, regexFlags, regexSample),
    [regexPattern, regexFlags, regexSample]
  );

  // Encoders
  const [encodeKind, setEncodeKind] = useState<'base64' | 'url' | 'html'>('base64');
  const [encodeDirection, setEncodeDirection] = useState<'encode' | 'decode'>('encode');
  const [encodeInput, setEncodeInput] = useState('Manager File Tools — UTF-8 ready!');
  const encodeOutput = useMemo(() => {
    try {
      if (encodeKind === 'base64') {
        return {
          ok: true,
          value: encodeDirection === 'encode' ? encodeBase64Utf8(encodeInput) : decodeBase64Utf8(encodeInput),
        };
      }
      if (encodeKind === 'url') {
        return {
          ok: true,
          value: encodeDirection === 'encode' ? encodeURIComponent(encodeInput) : decodeURIComponent(encodeInput),
        };
      }
      return {
        ok: true,
        value: encodeDirection === 'encode' ? encodeHtmlEntities(encodeInput) : decodeHtmlEntities(encodeInput),
      };
    } catch (err) {
      return { ok: false, value: err instanceof Error ? err.message : 'Conversion failed.' };
    }
  }, [encodeKind, encodeDirection, encodeInput]);

  // CSV
  const [csvText, setCsvText] = useState('Name,Category,SizeKB\nreport.pdf,Document,240\nphoto.jpg,Image,1820\nbackup.zip,Archive,4120');
  const csvRows = useMemo(() => parseCsvRows(csvText), [csvText]);

  // Markdown
  const [mdInput, setMdInput] = useState(
    '# Release Notes\n\n- Real **AES-256-GCM** encryption\n- Static `APK` manifest & DEX inspection\n\n> Safe AST rendering with zero raw HTML injection.'
  );
  const mdBlocks = useMemo(() => parseMarkdownSafe(mdInput), [mdInput]);

  // Diff
  const [diffLeft, setDiffLeft] = useState('version=1.6.0\nport=3000\nmode=local\n');
  const [diffRight, setDiffRight] = useState('version=2.4.0\nport=3000\nmode=local\ntools=enabled\n');
  const diffLines = useMemo(() => computeLineDiff(diffLeft, diffRight), [diffLeft, diffRight]);

  // Text Utilities
  const [textUtilInput, setTextUtilInput] = useState('banana\napple\norange\napple\ncherry');
  const textMetrics = useMemo(() => analyzeTextMetrics(textUtilInput), [textUtilInput]);

  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify('Copied to clipboard', 'success');
    } catch {
      onNotify('Clipboard unavailable in this browser context', 'error');
    }
  };

  const loadWorkspaceFile = async (relPath: string) => {
    try {
      const res = await api.readTextContent('local_internal', null, relPath);
      if (tab === 'json') setJsonInput(res.content);
      else if (tab === 'xml') setXmlInput(res.content);
      else if (tab === 'csv') setCsvText(res.content);
      else if (tab === 'markdown') setMdInput(res.content);
      else if (tab === 'regex') setRegexSample(res.content);
      else if (tab === 'encode') setEncodeInput(res.content);
      else if (tab === 'diff') setDiffLeft(res.content);
      else setTextUtilInput(res.content);
      onNotify(`Loaded ${res.name}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to read file', 'error');
    }
  };

  const downloadText = (filename: string, content: string, mimeType = 'text/plain') => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const updateCsvCell = (rIdx: number, cIdx: number, val: string) => {
    const next = csvRows.map((row, ri) =>
      ri === rIdx ? row.map((cell, ci) => (ci === cIdx ? val : cell)) : row
    );
    setCsvText(serializeCsvRows(next));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                tab === t.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <WorkspaceFilePicker
          mode="file"
          label="Load File into Editor"
          onSelect={(paths) => {
            if (paths[0]) void loadWorkspaceFile(paths[0]);
          }}
        />
      </div>

      {tab === 'json' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">JSON Input</label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setJsonMode('format')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    jsonMode === 'format'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Pretty Print
                </button>
                <button
                  type="button"
                  onClick={() => setJsonMode('minify')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    jsonMode === 'minify'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Minify
                </button>
              </div>
            </div>
            <textarea
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              rows={12}
              spellCheck={false}
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {jsonResult.ok
                  ? `Valid JSON (${jsonResult.stats?.keys ?? 0} keys · depth ${jsonResult.stats?.depth ?? 0})`
                  : 'Validation Error'}
              </span>
              {jsonResult.ok && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyText(jsonResult.output)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadText('formatted.json', jsonResult.output, 'application/json')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                  >
                    <Download className="w-3.5 h-3.5" /> Export
                  </button>
                </div>
              )}
            </div>
            {jsonResult.ok ? (
              <pre className="w-full h-[274px] overflow-auto rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-emerald-200">
                {jsonResult.output}
              </pre>
            ) : (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-rose-700 dark:text-rose-300">
                {jsonResult.error}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'xml' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">XML Input</label>
            <textarea
              value={xmlInput}
              onChange={(e) => setXmlInput(e.target.value)}
              rows={12}
              spellCheck={false}
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {xmlResult.ok ? `Valid XML (${xmlResult.tagCount} elements)` : 'XML Syntax Error'}
              </span>
              {xmlResult.ok && (
                <button
                  type="button"
                  onClick={() => void copyText(xmlResult.formatted)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy
                </button>
              )}
            </div>
            {xmlResult.ok ? (
              <pre className="w-full h-[274px] overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-sky-200">
                {xmlResult.formatted}
              </pre>
            ) : (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-rose-700 dark:text-rose-300">
                {xmlResult.error}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'regex' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-2">
            <input
              value={regexPattern}
              onChange={(e) => setRegexPattern(e.target.value)}
              placeholder="Regular expression pattern"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            />
            <input
              value={regexFlags}
              onChange={(e) => setRegexFlags(e.target.value)}
              placeholder="Flags (gi)"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            />
          </div>
          <textarea
            value={regexSample}
            onChange={(e) => setRegexSample(e.target.value)}
            rows={5}
            className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
          />
          {!regexResult.ok ? (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-300">
              {regexResult.error}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-white dark:bg-slate-900">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Matches Found: {regexResult.matches.length}
              </div>
              {regexResult.matches.length === 0 ? (
                <div className="text-xs text-slate-500">No matches in test text.</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {regexResult.matches.map((m, i) => (
                    <span
                      key={`${m.index}-${i}`}
                      className="px-2.5 py-1 rounded-lg text-xs font-mono bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/30"
                    >
                      #{i + 1} @{m.index}: {m.match}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'encode' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['base64', 'url', 'html'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setEncodeKind(k)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold uppercase ${
                  encodeKind === k
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setEncodeDirection((d) => (d === 'encode' ? 'decode' : 'encode'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-sky-300"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Mode: {encodeDirection === 'encode' ? 'Encode' : 'Decode'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <textarea
              value={encodeInput}
              onChange={(e) => setEncodeInput(e.target.value)}
              rows={8}
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Output</span>
                {encodeOutput.ok && (
                  <button
                    type="button"
                    onClick={() => void copyText(encodeOutput.value)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                )}
              </div>
              <pre
                className={`w-full h-[180px] overflow-auto rounded-2xl border p-3 text-xs font-mono whitespace-pre-wrap break-all ${
                  encodeOutput.ok
                    ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                    : 'border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                {encodeOutput.value}
              </pre>
            </div>
          </div>
        </div>
      )}

      {tab === 'csv' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {csvRows.length} rows × {csvRows[0]?.length || 0} columns (click any cell to edit)
            </span>
            <button
              type="button"
              onClick={() => downloadText('table.csv', csvText, 'text/csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs border-collapse">
              <tbody>
                {csvRows.map((row, ri) => (
                  <tr
                    key={ri}
                    className={
                      ri === 0
                        ? 'bg-slate-100 dark:bg-slate-800 font-semibold'
                        : 'border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
                    }
                  >
                    {row.map((cell, ci) => (
                      <td key={ci} className="p-1.5 border-r border-slate-200/70 dark:border-slate-800">
                        <input
                          value={cell}
                          onChange={(e) => updateCsvCell(ri, ci, e.target.value)}
                          className="w-full bg-transparent px-1.5 py-1 rounded focus:outline-none focus:bg-blue-50 dark:focus:bg-slate-900"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <textarea
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            rows={4}
            className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
          />
        </div>
      )}

      {tab === 'markdown' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <textarea
            value={mdInput}
            onChange={(e) => setMdInput(e.target.value)}
            rows={12}
            className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
          />
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2.5 overflow-auto max-h-[300px]">
            {mdBlocks.map((block, idx) => {
              if (block.type === 'heading') {
                const cls =
                  block.level === 1
                    ? 'text-lg font-bold'
                    : block.level === 2
                    ? 'text-base font-bold'
                    : 'text-sm font-semibold';
                return (
                  <div key={idx} className={`${cls} text-slate-900 dark:text-white`}>
                    {block.text}
                  </div>
                );
              }
              if (block.type === 'code') {
                return (
                  <pre
                    key={idx}
                    className="rounded-xl bg-slate-900 text-slate-100 p-3 text-xs font-mono overflow-x-auto"
                  >
                    {block.code}
                  </pre>
                );
              }
              if (block.type === 'quote') {
                return (
                  <blockquote
                    key={idx}
                    className="border-l-4 border-indigo-500 pl-3 text-xs italic text-slate-600 dark:text-slate-300"
                  >
                    {block.text}
                  </blockquote>
                );
              }
              if (block.type === 'list') {
                return (
                  <ul key={idx} className="list-disc pl-5 text-xs space-y-1 text-slate-700 dark:text-slate-200">
                    {block.items.map((it, i) => (
                      <li key={i}>{it}</li>
                    ))}
                  </ul>
                );
              }
              if (block.type === 'hr') {
                return <hr key={idx} className="border-slate-200 dark:border-slate-800" />;
              }
              return (
                <p key={idx} className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                  {block.text}
                </p>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'diff' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <textarea
              value={diffLeft}
              onChange={(e) => setDiffLeft(e.target.value)}
              rows={6}
              placeholder="Original text"
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
            <textarea
              value={diffRight}
              onChange={(e) => setDiffRight(e.target.value)}
              rows={6}
              placeholder="Modified text"
              className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden font-mono text-xs">
            {diffLines.rows.map((line, idx) => (
              <div
                key={idx}
                className={`px-3 py-1 flex gap-3 ${
                  line.type === 'added'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : line.type === 'removed'
                    ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="w-4 shrink-0 font-bold">
                  {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                </span>
                <span className="whitespace-pre-wrap break-all">{line.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'transform' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              { label: 'Words', value: textMetrics.words },
              { label: 'Characters', value: textMetrics.characters },
              { label: 'Lines', value: textMetrics.lines },
              { label: 'UTF-8 Bytes', value: textMetrics.bytesUtf8 },
              { label: 'Est. Read', value: `${textMetrics.readingTimeMinutes} min` },
            ].map((m) => (
              <div
                key={m.label}
                className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2"
              >
                <div className="text-[10px] uppercase text-slate-500">{m.label}</div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">{m.value}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTextUtilInput((v) => sortLines(v, 'asc'))}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800"
            >
              Sort A–Z
            </button>
            <button
              type="button"
              onClick={() => setTextUtilInput((v) => sortLines(v, 'desc'))}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800"
            >
              Sort Z–A
            </button>
            <button
              type="button"
              onClick={() => {
                const res = removeDuplicateLines(textUtilInput);
                setTextUtilInput(res.output);
                onNotify(`Removed ${res.removedCount} duplicate line(s)`, 'info');
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800"
            >
              Deduplicate Lines
            </button>
            {(['upper', 'lower', 'title', 'camel', 'snake', 'kebab'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTextUtilInput((v) => convertTextCase(v, mode))}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 capitalize"
              >
                {mode}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void copyText(textUtilInput)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            >
              <Check className="w-3.5 h-3.5" /> Copy Result
            </button>
          </div>
          <textarea
            value={textUtilInput}
            onChange={(e) => setTextUtilInput(e.target.value)}
            rows={10}
            className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
          />
        </div>
      )}
    </div>
  );
}
