import { FileSpreadsheet, FolderSearch, ShieldCheck } from 'lucide-react';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutScreen({
  onSignIn,
  isSigningIn,
  notice,
}: SignedOutScreenProps) {
  return (
    <div className="min-h-screen bg-[#f4f6f8] flex flex-col justify-between">
      <header className="bg-[#0b1220] text-white border-b border-slate-800 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto h-14 flex items-center justify-between gap-8">
          <span className="text-base font-bold tracking-tight whitespace-nowrap shrink-0">
            MCU · Mobile Checking Utility
          </span>
          <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
            Cost Control Workspace
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="text-xs font-semibold text-blue-700 mb-2">
            Google Drive &amp; Google Sheets Integration
          </div>
          <h1
            className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Verifikasi Evidence Store &amp; TITO dalam Satu Layar
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
            Hubungkan akun Google Workspace Anda untuk membaca folder Data
            Analysis, mendeteksi anomali CAR secara otomatis, membandingkan
            transfer antar store, dan menyimpan status langsung ke Google
            Sheets.
          </p>

          <div className="mt-6 space-y-3 border-t border-b border-slate-100 py-5">
            <div className="flex items-start gap-3">
              <FolderSearch className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div className="text-sm text-slate-700">
                <span className="font-semibold text-slate-900">
                  Akses Folder Data Analysis &amp; Finding
                </span>
                <span className="text-slate-500">
                  {' '}
                  — Muat daftar store per tahun &amp; bulan lengkap dengan
                  pemetaan region.
                </span>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileSpreadsheet className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div className="text-sm text-slate-700">
                <span className="font-semibold text-slate-900">
                  Pemeriksaan In, TITO, Waste &amp; Process
                </span>
                <span className="text-slate-500">
                  {' '}
                  — Validasi UOM Master SO, double input, foto Surat Jalan, dan
                  komparasi 2 store.
                </span>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div className="text-sm text-slate-700">
                <span className="font-semibold text-slate-900">
                  Konfirmasi Sebelum Perubahan
                </span>
                <span className="text-slate-500">
                  {' '}
                  — Setiap update status dan Adjust by CC selalu meminta
                  persetujuan Anda terlebih dahulu.
                </span>
              </div>
            </div>
          </div>

          {notice && (
            <div className="mt-5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
              {notice}
            </div>
          )}

          <div className="mt-6 flex flex-col sm:flex-row sm:items-center gap-3">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="gsi-material-button w-full sm:w-auto"
            >
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span>
                  {isSigningIn ? 'Menghubungkan...' : 'Sign in with Google'}
                </span>
              </div>
            </button>
            <span className="text-xs text-slate-500">
              Token akses disimpan hanya di memori sesi browser ini.
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}
