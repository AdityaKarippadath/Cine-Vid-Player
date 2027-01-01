import React from 'react';
import { Loader2, CheckCircle2, AlertTriangle, X, Ban } from 'lucide-react';
import { LibraryScanProgress } from '../../shared/types';

interface ScanProgressBarProps {
  progress: LibraryScanProgress | null;
  onCancel: () => void;
  onDismiss: () => void;
}

export const ScanProgressBar: React.FC<ScanProgressBarProps> = ({
  progress,
  onCancel,
  onDismiss
}) => {
  if (!progress) return null;

  const pct =
    progress.filesDiscovered > 0
      ? Math.min(100, Math.round((progress.filesProcessed / progress.filesDiscovered) * 100))
      : 0;

  return (
    <div className="mx-4 sm:mx-6 mt-4 p-3.5 rounded-xl bg-[#101114] border border-cyan-500/25 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {progress.isScanning ? (
            <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
          ) : progress.canceled ? (
            <Ban className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white">
              {progress.isScanning
                ? 'Scanning Media Folder...'
                : progress.canceled
                  ? 'Scan Canceled'
                  : 'Library Scan Complete'}
            </div>
            <div className="text-[11px] text-gray-400 truncate font-mono-time">
              {progress.currentFolder || 'Preparing...'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-mono-time text-cyan-300">
            {progress.filesProcessed} / {progress.filesDiscovered}
          </span>
          {progress.isScanning ? (
            <button
              type="button"
              onClick={onCancel}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white transition-colors"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              aria-label="Dismiss scan status"
              onClick={onDismiss}
              className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Track */}
      <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div
          className="h-full bg-cyan-400 transition-all duration-200"
          style={{ width: `${progress.completed ? 100 : pct}%` }}
        />
      </div>

      {/* Summary Counts */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-400 font-mono-time">
        <span>Remaining: {progress.filesRemaining}</span>
        <span className="text-emerald-400">Added: {progress.addedCount}</span>
        <span>Updated: {progress.updatedCount}</span>
        {progress.missingCount > 0 && (
          <span className="text-amber-400">Missing: {progress.missingCount}</span>
        )}
        {progress.errors.length > 0 && (
          <span className="text-red-400 flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />
            {progress.errors.length} error{progress.errors.length > 1 ? 's' : ''}
          </span>
        )}
      </div>
    </div>
  );
};
