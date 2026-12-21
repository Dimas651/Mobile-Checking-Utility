import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  X,
  XCircle,
} from 'lucide-react';
import type { CheckItem, RtaMatchResult, RtaRow } from '../types/mcu';
import { RTA_SHEET_URL } from '../services/rtaService';

interface RtaDetailModalProps {
  isOpen: boolean;
  item: CheckItem | null;
  storeName: string;
  match: RtaMatchResult | null;
  onClose: () => void;
}

function DriveThumb({ id, label }: { id: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;

  const openUrl = `https://drive.google.com/open?id=${encodeURIComponent(cleanId)}`;
  const thumbUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(cleanId)}&sz=w600`;

  return (
    <a
      href={openUrl}
      target="_blank"
      rel="noreferrer"
      className="group block rounded-xl border border-slate-200 bg-slate-50 overflow-hidden hover:border-blue-400 transition-colors"
    >
      {!failed ? (
        <img
          src={thumbUrl}
          alt={label}
          onError={() => setFailed(true)}
          className="w-full h-36 object-cover bg-slate-100"
        />
      ) : (
        <div className="w-full h-36 flex flex-col items-center justify-center gap-1.5 text-slate-500 px-2 text-center">
          <ImageIcon className="w-6 h-6 text-slate-400" />
          <span className="text-[11px] font-medium">Preview tidak tersedia</span>
        </div>
      )}
      <div className="px-2.5 py-2 flex items-center justify-between gap-1 bg-white border-t border-slate-100">
        <span className="text-[11px] font-semibold text-slate-700 truncate">
          {label}
        </span>
        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-600 shrink-0">
          Drive
          <ExternalLink className="w-3 h-3" />
        </span>
      </div>
    </a>
  );
}

function MetaField({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return (
    <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </div>
      <div className="mt-0.5 text-xs font-medium text-slate-800 whitespace-pre-wrap break-words">
        {value}
      </div>
    </div>
  );
}

export function RtaDetailModal({
  isOpen,
  item,
  storeName,
  match,
  onClose,
}: RtaDetailModalProps) {
  const [selectedRowNum, setSelectedRowNum] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen && match?.matchedRow) {
      setSelectedRowNum(match.matchedRow.row);
    } else {
      setSelectedRowNum(null);
    }
  }, [isOpen, match]);

  if (!isOpen || !item || !match) return null;

  const candidates = match.candidates || [];
  const activeRow: RtaRow | null =
    candidates.find((c) => c.row === selectedRowNum) ||
    match.matchedRow ||
    null;

  const statusBadge = activeRow
    ? activeRow.approved
      ? {
          cls: 'bg-emerald-50 border-emerald-200 text-emerald-800',
          icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />,
          label: 'Approved (Ceklis ✓)',
        }
      : activeRow.followUp
        ? {
            cls: 'bg-amber-50 border-amber-200 text-amber-800',
            icon: <Clock className="w-4 h-4 text-amber-600 shrink-0" />,
            label: 'Menunggu Approval Purchasing',
          }
        : {
            cls: 'bg-red-50 border-red-200 text-red-800',
            icon: <XCircle className="w-4 h-4 text-red-600 shrink-0" />,
            label: 'Belum Follow Up',
          }
    : null;

  const isExactQty =
    activeRow &&
    match.wasteQty !== null &&
    activeRow.qtyNumeric !== null &&
    Math.abs(match.wasteQty - activeRow.qtyNumeric) <= 0.05;

  const photoItems: Array<{ id: string; label: string }> = [];
  if (activeRow) {
    activeRow.fotoIds.forEach((id, i) =>
      photoItems.push({ id, label: `Foto Retur ${i + 1}` })
    );
    activeRow.buktiReturIds.forEach((id, i) => {
      if (!photoItems.some((p) => p.id === id)) {
        photoItems.push({ id, label: `Bukti Retur ${i + 1}` });
      }
    });
    activeRow.buktiIssueIds.forEach((id, i) => {
      if (!photoItems.some((p) => p.id === id)) {
        photoItems.push({ id, label: `Bukti Issue ${i + 1}` });
      }
    });
  }

  return (
    <div
      className="fixed inset-0 z-[260] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Detail Return Tracking Approval"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#0b1220] text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              RTA — Return Tracking &amp; Approval
            </div>
            <h2 className="mt-0.5 text-sm sm:text-base font-bold truncate">
              {storeName} · {item.item}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono-tabular">
              <span>Waste Tgl {item.date || '-'}</span>
              <span>·</span>
              <span>
                QTY Waste: <strong className="text-white">{item.qty} {item.uom}</strong>
              </span>
              <span>·</span>
              <span>Brs {item.row}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail RTA"
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {!activeRow ? (
            <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800 space-y-1">
              <div className="font-semibold flex items-center gap-2 text-red-900">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>Belum ditemukan pengajuan di Sheet RTA</span>
              </div>
              <p className="text-xs leading-relaxed">
                Tidak ada baris pada tab <strong>RETUR BUAH</strong> dengan
                Store <strong>{storeName}</strong> dan item{' '}
                <strong>{item.item}</strong>.
              </p>
            </div>
          ) : (
            <>
              {candidates.length > 1 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Ditemukan {candidates.length} pengajuan untuk store &amp; item
                    ini:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {candidates.map((cand) => {
                      const active = cand.row === activeRow.row;
                      return (
                        <button
                          key={cand.row}
                          type="button"
                          onClick={() => setSelectedRowNum(cand.row)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                            active
                              ? 'bg-[#0b1220] border-[#0b1220] text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="font-mono-tabular">
                            Brs #{cand.row}
                          </span>
                          <span>·</span>
                          <span className="font-mono-tabular">
                            {cand.qty || '-'}
                          </span>
                          {cand.approved ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-amber-400" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Status Banner */}
              {statusBadge && (
                <div
                  className={`rounded-xl border px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 ${statusBadge.cls}`}
                >
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                    {statusBadge.icon}
                    <span>{statusBadge.label}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-semibold font-mono-tabular">
                    <span className="bg-white/70 px-2 py-0.5 rounded-md border border-current/15">
                      {activeRow.jenis}
                    </span>
                    <span className="bg-white/70 px-2 py-0.5 rounded-md border border-current/15">
                      Baris #{activeRow.row}
                    </span>
                  </div>
                </div>
              )}

              {/* QTY Comparison warning when differs */}
              {!isExactQty && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">QTY Berbeda:</span> Waste
                    mencatat{' '}
                    <strong className="font-mono-tabular">
                      {item.qty} {item.uom}
                    </strong>
                    , sedangkan di RTA tercatat{' '}
                    <strong className="font-mono-tabular">
                      {activeRow.qty || '-'}
                    </strong>
                    .
                  </div>
                </div>
              )}

              {/* 3-Step Timeline */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-3">
                  Tracking Status Approval
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {/* Step 1: Diajukan */}
                  <div className="flex flex-col items-center text-center gap-1.5">
                    <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                      <Check className="w-4 h-4" />
                    </div>
                    <div className="text-[11px] font-bold text-slate-800">
                      Diajukan
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono-tabular leading-tight">
                      {activeRow.timestamp || activeRow.tglDatang || 'Tercatat'}
                    </div>
                  </div>

                  {/* Step 2: Follow Up Purchasing */}
                  <div className="flex flex-col items-center text-center gap-1.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center ${
                        activeRow.followUp || activeRow.approved
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      {activeRow.followUp || activeRow.approved ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="text-[11px] font-bold text-slate-800">
                      Follow Up
                    </div>
                    <div className="text-[10px] text-slate-500 leading-tight line-clamp-2">
                      {activeRow.followUp || 'Belum diisi'}
                    </div>
                  </div>

                  {/* Step 3: Approval Checkbox */}
                  <div className="flex flex-col items-center text-center gap-1.5">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center ${
                        activeRow.approved
                          ? 'bg-emerald-600 text-white'
                          : activeRow.followUp
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      {activeRow.approved ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="text-[11px] font-bold text-slate-800">
                      Approval
                    </div>
                    <div
                      className={`text-[10px] font-semibold leading-tight ${
                        activeRow.approved
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {activeRow.approved ? 'Terceklis ✓' : 'Belum diceklis'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MetaField label="Outlet (RTA)" value={activeRow.outlet} />
                <MetaField label="Area" value={activeRow.area} />
                <MetaField label="Buah / Bahan Baku" value={activeRow.item} />
                <MetaField
                  label="QTY Retur (Kolom K)"
                  value={
                    activeRow.qtySebelumnya
                      ? `${activeRow.qty || '-'} (sebelumnya: ${activeRow.qtySebelumnya})`
                      : activeRow.qty || '-'
                  }
                />
                <MetaField label="Kategori Pengajuan" value={activeRow.kategori} />
                <MetaField label="Progress Status" value={activeRow.progress} />
                <MetaField
                  label="PIC / Jabatan"
                  value={[activeRow.pic, activeRow.jabatan]
                    .filter(Boolean)
                    .join(' · ')}
                />
                <MetaField
                  label="Tgl PO / Kedatangan"
                  value={[
                    activeRow.tglPO ? `PO: ${activeRow.tglPO}` : '',
                    activeRow.tglDatang ? `Datang: ${activeRow.tglDatang}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
                <MetaField label="Alasan Retur" value={activeRow.alasanRetur} />
                <MetaField label="Alasan Detail" value={activeRow.alasanDetail} />
                <MetaField label="Kategori Issue" value={activeRow.kategoriIssue} />
                <MetaField
                  label="Deskripsi Permasalahan"
                  value={activeRow.deskripsi}
                />
              </div>

              {activeRow.followUp && (
                <MetaField
                  label="Follow Up Purchasing (Kolom X)"
                  value={activeRow.followUp}
                />
              )}

              {/* Drive Images */}
              {photoItems.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Foto &amp; Bukti Pendukung ({photoItems.length})
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {photoItems.map((p) => (
                      <DriveThumb key={p.id} id={p.id} label={p.label} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <a
            href={RTA_SHEET_URL}
            target="_blank"
            rel="noreferrer"
            className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <span>Buka Sheet RTA</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-5 py-2 rounded-xl bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
