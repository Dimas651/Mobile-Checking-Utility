import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';

interface SearchableComboboxProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  highlighted?: boolean;
  loading?: boolean;
  ariaLabel?: string;
}

const MAX_RENDERED_OPTIONS = 150;

export function SearchableCombobox({
  id,
  value,
  onChange,
  options,
  placeholder = 'Pilih atau ketik...',
  highlighted = false,
  loading = false,
  ariaLabel,
}: SearchableComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
        setHasTyped(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => {
      menuRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }, 60);
    return () => window.clearTimeout(t);
  }, [isOpen]);

  const filteredOptions = useMemo(() => {
    const q = hasTyped ? value.trim().toLowerCase() : '';
    if (!q) {
      return options.slice(0, MAX_RENDERED_OPTIONS);
    }

    const tokens = q.split(/\s+/).filter(Boolean);
    const matches: Array<{ opt: string; score: number }> = [];

    for (const opt of options) {
      const lower = opt.toLowerCase();
      if (!tokens.every((t) => lower.includes(t))) continue;
      let score = 2;
      if (lower === q) score = 0;
      else if (lower.startsWith(q)) score = 1;
      else if (lower.startsWith(tokens[0])) score = 1.5;
      matches.push({ opt, score });
    }

    matches.sort((a, b) => a.score - b.score);
    return matches.slice(0, MAX_RENDERED_OPTIONS).map((m) => m.opt);
  }, [options, value, hasTyped]);

  const handleSelect = (opt: string) => {
    onChange(opt);
    setIsOpen(false);
    setHasTyped(false);
    setActiveIndex(-1);
    inputRef.current?.blur();
  };

  const normalizedVal = value.trim().toLowerCase();

  return (
    <div ref={containerRef} className={`relative ${isOpen ? 'z-40' : ''}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onFocus={() => {
            setIsOpen(true);
            setHasTyped(false);
            setActiveIndex(-1);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setHasTyped(true);
            setIsOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              setIsOpen(true);
              setActiveIndex(0);
              return;
            }
            if (!isOpen) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIndex((prev) =>
                filteredOptions.length === 0
                  ? -1
                  : (prev + 1) % filteredOptions.length
              );
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIndex((prev) =>
                filteredOptions.length === 0
                  ? -1
                  : prev <= 0
                    ? filteredOptions.length - 1
                    : prev - 1
              );
            } else if (e.key === 'Enter' && activeIndex >= 0) {
              const chosen = filteredOptions[activeIndex];
              if (chosen) {
                e.preventDefault();
                handleSelect(chosen);
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setIsOpen(false);
              setHasTyped(false);
            }
          }}
          className={`w-full min-h-[42px] pl-3 pr-16 py-2 rounded-lg border text-sm font-medium outline-none focus:border-blue-500 transition-colors ${
            highlighted
              ? 'bg-blue-50 border-blue-400 text-slate-900'
              : 'bg-white border-slate-300 text-slate-900'
          }`}
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {loading && (
            <Loader2
              className="w-3.5 h-3.5 text-slate-400 animate-spin mr-0.5"
              aria-hidden="true"
            />
          )}
          {value && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Hapus teks"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange('');
                setHasTyped(true);
                setIsOpen(true);
                setActiveIndex(-1);
                inputRef.current?.focus();
              }}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={isOpen ? 'Tutup pilihan' : 'Buka pilihan'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setHasTyped(false);
              } else {
                setIsOpen(true);
                setHasTyped(false);
                setActiveIndex(-1);
                inputRef.current?.focus();
              }
            }}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${
                isOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen && (
        <div
          ref={menuRef}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-40 rounded-xl border border-slate-200 bg-white shadow-xl max-h-52 overflow-y-auto py-1"
        >
          {filteredOptions.length > 0 ? (
            <>
              {filteredOptions.map((opt, idx) => {
                const isSelected = opt.toLowerCase() === normalizedVal;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelect(opt)}
                    className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-800 font-semibold'
                        : isActive
                          ? 'bg-slate-100 text-slate-900 font-medium'
                          : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="leading-snug break-words">{opt}</span>
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    )}
                  </button>
                );
              })}
              {options.length > MAX_RENDERED_OPTIONS && !hasTyped && (
                <div className="px-3 py-1.5 text-[11px] text-slate-400 border-t border-slate-100">
                  Menampilkan {MAX_RENDERED_OPTIONS} dari {options.length} opsi
                  · ketik untuk menyaring
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setIsOpen(false);
                setHasTyped(false);
              }}
              className="w-full text-left px-3 py-2.5 text-xs text-slate-500 hover:bg-slate-50"
            >
              {value.trim()
                ? `Tidak ditemukan di Data Analysis — gunakan "${value.trim()}"`
                : 'Belum ada daftar pilihan'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
