import React from 'react';
import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
} from 'lucide-react';
import { isArchiveExtension, isImageExtension, isTextCodeExtension, isVideoOrAudioExtension } from '../lib/format';

interface FileIconProps {
  isDirectory: boolean;
  extension?: string;
  mimeType?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const FileIcon: React.FC<FileIconProps> = ({
  isDirectory,
  extension = '',
  mimeType = '',
  size = 'md',
}) => {
  const ext = extension.toLowerCase();
  const boxClass =
    size === 'lg'
      ? 'w-12 h-12 rounded-2xl'
      : size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : 'w-10 h-10 rounded-xl';
  const iconClass = size === 'lg' ? 'w-6 h-6' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (isDirectory) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-400`}
        aria-hidden="true"
      >
        <Folder className={iconClass} />
      </span>
    );
  }

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-rose-500/15 text-rose-600 dark:bg-rose-400/15 dark:text-rose-400`}
        aria-hidden="true"
      >
        <FileText className={iconClass} />
      </span>
    );
  }

  if (isArchiveExtension(ext)) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-orange-500/15 text-orange-600 dark:bg-orange-400/15 dark:text-orange-400`}
        aria-hidden="true"
      >
        <FileArchive className={iconClass} />
      </span>
    );
  }

  if (isImageExtension(ext) || mimeType.startsWith('image/')) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-blue-500/15 text-blue-600 dark:bg-blue-400/15 dark:text-blue-400`}
        aria-hidden="true"
      >
        <FileImage className={iconClass} />
      </span>
    );
  }

  if (['csv', 'xls', 'xlsx'].includes(ext)) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-400`}
        aria-hidden="true"
      >
        <FileSpreadsheet className={iconClass} />
      </span>
    );
  }

  if (['mp3', 'wav', 'ogg', 'flac'].includes(ext) || mimeType.startsWith('audio/')) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-pink-500/15 text-pink-600 dark:bg-pink-400/15 dark:text-pink-400`}
        aria-hidden="true"
      >
        <FileAudio className={iconClass} />
      </span>
    );
  }

  if (isVideoOrAudioExtension(ext) || mimeType.startsWith('video/')) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-violet-500/15 text-violet-600 dark:bg-violet-400/15 dark:text-violet-400`}
        aria-hidden="true"
      >
        <FileVideo className={iconClass} />
      </span>
    );
  }

  if (['ts', 'tsx', 'js', 'jsx', 'kt', 'java', 'py', 'json', 'xml', 'html', 'css', 'yaml', 'yml', 'sql'].includes(ext)) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-indigo-500/15 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-400`}
        aria-hidden="true"
      >
        <FileCode2 className={iconClass} />
      </span>
    );
  }

  if (isTextCodeExtension(ext) || ['doc', 'docx', 'ppt', 'pptx'].includes(ext)) {
    return (
      <span
        className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-sky-500/15 text-sky-600 dark:bg-sky-400/15 dark:text-sky-400`}
        aria-hidden="true"
      >
        <FileText className={iconClass} />
      </span>
    );
  }

  return (
    <span
      className={`${boxClass} shrink-0 inline-flex items-center justify-center bg-slate-500/15 text-slate-600 dark:bg-slate-400/15 dark:text-slate-300`}
      aria-hidden="true"
    >
      <File className={iconClass} />
    </span>
  );
};
