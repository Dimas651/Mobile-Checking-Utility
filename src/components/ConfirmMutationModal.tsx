import { useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type { PendingMutationConfirmation } from '../types/mcu';

interface ConfirmMutationModalProps {
  confirmation: PendingMutationConfirmation | null;
  onCancel: () => void;
}

export function ConfirmMutationModal({
  confirmation,
  onCancel,
}: ConfirmMutationModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!confirmation) return null;

  const toneBtnMap = {
    green: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    amber: 'bg-amber-600 hover:bg-amber-700 text-white',
    red: 'bg-red-600 hover:bg-red-700 text-white',
    blue: 'bg-blue-600 hover:bg-blue-700 text-white',
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await confirmation.onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[300] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!submitting) onCancel();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            {confirmation.tone === 'green' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            )}
            <h3 className="text-base font-bold text-slate-900">
              {confirmation.title}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Tutup konfirmasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-slate-700 leading-relaxed">
            {confirmation.description}
          </p>

          {confirmation.details.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 max-h-48 overflow-y-auto">
              {confirmation.details.map((line, i) => (
                <div
                  key={i}
                  className="text-xs text-slate-700 font-mono-tabular leading-snug"
                >
                  • {line}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${toneBtnMap[confirmation.tone]}`}
          >
            {submitting ? 'Menyimpan...' : confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
