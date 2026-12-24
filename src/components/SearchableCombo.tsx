import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';

interface SearchableComboProps {
  id: string;
  value: string;
  options: string[];
  placeholder?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const MAX_RENDER = 120;

function renderHighlighted(text: string, tokens: string[]) {
  if (!tokens.length) return text;
  const escaped = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter(Boolean);
  if (!escaped.length) return text;
  const rx = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(rx);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-amber-200 text-slate-900 rounded-[2px] px-0.5">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export function SearchableCombo({
  id,
  value,
  options,
  placeholder,
  onChange,
  disabled,
}: SearchableComboProps) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [showAllOnFocus, setShowAllOnFocus] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveIdx(-1);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const query = showAllOnFocus ? '' : value.trim().toLowerCase();
  const tokens = useMemo(
    () => (query ? query.split(/\s+/).filter(Boolean) : []),
    [query]
  );

  const filtered = useMemo(() => {
    const clean = options.filter(Boolean);
    if (!tokens.length) return clean;
    return clean.filter((it) => {
      const low = it.toLowerCase();
      return tokens.every((tk) => low.includes(tk));
    });
  }, [options, tokens]);

  const visible = filtered.slice(0, MAX_RENDER);

  const selectOption = (val: string) => {
    onChange(val);
    setOpen(false);
    setActiveIdx(-1);
    setShowAllOnFocus(false);
  };

  return (
    <div ref={rootRef} className="relative w-full">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={id}
          type="text"
          disabled={disabled}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => {
            const isExact = options.some(
              (it) => it.toLowerCase() === value.trim().toLowerCase()
            );
            setShowAllOnFocus(isExact);
            setOpen(true);
            setActiveIdx(-1);
          }}
          onChange={(e) => {
            setShowAllOnFocus(false);
            onChange(e.target.value);
            setOpen(true);
            setActiveIdx(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) {
                setShowAllOnFocus(true);
                setOpen(true);
              } else {
                setActiveIdx((prev) =>
                  Math.min(visible.length - 1, prev + 1)
                );
              }
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (open) {
                setActiveIdx((prev) => Math.max(0, prev - 1));
              }
            } else if (e.key === 'Enter') {
              if (open && activeIdx >= 0 && visible[activeIdx]) {
                e.preventDefault();
                selectOption(visible[activeIdx]);
              }
            } else if (e.key === 'Escape') {
              setOpen(false);
              setActiveIdx(-1);
            }
          }}
          className="w-full min-h-[42px] pl-3 pr-14 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
        />
        <div className="absolute right-1.5 flex items-center gap-0.5">
          {value.trim() && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              title="Hapus"
              onClick={() => {
                onChange('');
                setShowAllOnFocus(true);
                setOpen(true);
                inputRef.current?.focus();
              }}
              className="p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            title="Tampilkan pilihan"
            onClick={() => {
              if (open) {
                setOpen(false);
              } else {
                setShowAllOnFocus(true);
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
            className="p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      </div>

      {open && !disabled && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-50 max-h-60 overflow-y-auto rounded-xl border border-slate-300 bg-white shadow-xl py-1"
        >
          {visible.length === 0 ? (
            <div className="px-3 py-2.5 text-center text-xs text-slate-500">
              {options.length
                ? 'Tidak ada pilihan yang cocok'
                : 'Belum ada daftar pilihan'}
            </div>
          ) : (
            visible.map((opt, idx) => {
              const isSelected =
                opt.toLowerCase() === value.trim().toLowerCase();
              const isActive = idx === activeIdx;
              return (
                <button
                  key={`${opt}_${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(opt);
                  }}
                  className={`w-full text-left px-3 py-2 text-xs sm:text-sm border-b border-slate-50 last:border-b-0 transition-colors ${
                    isActive
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : isSelected
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-800 hover:bg-blue-50/70'
                  }`}
                >
                  {renderHighlighted(opt, tokens)}
                </button>
              );
            })
          )}
          {filtered.length > MAX_RENDER && (
            <div className="px-3 py-1.5 text-center text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200">
              Menampilkan {MAX_RENDER} dari {filtered.length} item. Ketik untuk
              menyaring...
            </div>
          )}
        </div>
      )}
    </div>
  );
}
