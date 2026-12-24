import { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { DEFAULT_ROOT_CONFIG } from '../services/config';
import type { RootFolderConfig } from '../types/mcu';

interface FolderSettingsModalProps {
  isOpen: boolean;
  config: RootFolderConfig;
  onSave: (next: RootFolderConfig) => void;
  onClose: () => void;
}

export function FolderSettingsModal({
  isOpen,
  config,
  onSave,
  onClose,
}: FolderSettingsModalProps) {
  const [dataRoot, setDataRoot] = useState(config.dataAnalysisRootId);
  const [findingRoot, setFindingRoot] = useState(config.findingRootId);
  const [esbRoot, setEsbRoot] = useState(config.esbRootId);
  const [rumusRoot, setRumusRoot] = useState(config.rumusRootId);

  useEffect(() => {
    if (isOpen) {
      setDataRoot(config.dataAnalysisRootId);
      setFindingRoot(config.findingRootId);
      setEsbRoot(config.esbRootId);
      setRumusRoot(config.rumusRootId);
    }
  }, [isOpen, config]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[250] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">
            Pengaturan Folder Google Drive
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Tutup pengaturan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Folder ID Data Analysis Root
            </label>
            <input
              type="text"
              value={dataRoot}
              onChange={(e) => setDataRoot(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-xs sm:text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Folder ID Monthly Finding Root (STORE HANDLE)
            </label>
            <input
              type="text"
              value={findingRoot}
              onChange={(e) => setFindingRoot(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-xs sm:text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Folder ID Root ESB (Cek Sold Item)
            </label>
            <input
              type="text"
              value={esbRoot}
              onChange={(e) => setEsbRoot(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-xs sm:text-sm outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Folder ID Root Master Rumus (Offline &amp; Online)
            </label>
            <input
              type="text"
              value={rumusRoot}
              onChange={(e) => setRumusRoot(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular text-xs sm:text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setDataRoot(DEFAULT_ROOT_CONFIG.dataAnalysisRootId);
                setFindingRoot(DEFAULT_ROOT_CONFIG.findingRootId);
                setEsbRoot(DEFAULT_ROOT_CONFIG.esbRootId);
                setRumusRoot(DEFAULT_ROOT_CONFIG.rumusRootId);
              }}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Default</span>
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  onSave({
                    dataAnalysisRootId: dataRoot.trim(),
                    findingRootId: findingRoot.trim(),
                    esbRootId: esbRoot.trim(),
                    rumusRootId: rumusRoot.trim(),
                  });
                  onClose();
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
              >
                Terapkan
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
