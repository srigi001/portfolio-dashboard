import React, { useState, useRef, useEffect } from 'react';
import { Info } from 'lucide-react';

/**
 * Accessible hover + tap info button with descriptive tooltip popover.
 * Supports `align="center" | "left" | "right"` to avoid clipping near card edges.
 */
export default function InfoTooltip({ text, title, align = 'center' }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const alignClasses =
    align === 'left'
      ? 'left-0'
      : align === 'right'
      ? 'right-0'
      : 'left-1/2 -translate-x-1/2';

  return (
    <span
      ref={containerRef}
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={title ? `Info: ${title}` : 'More information'}
        aria-expanded={open}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-slate-400 hover:text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/40 transition-colors cursor-pointer"
      >
        <Info className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className={`absolute bottom-full mb-2 ${alignClasses} z-50 w-64 p-3 rounded-lg bg-slate-900 text-slate-100 text-xs leading-relaxed shadow-xl border border-slate-700/80 text-left font-normal normal-case tracking-normal pointer-events-none`}
        >
          {title && (
            <div className="font-semibold text-white mb-1">{title}</div>
          )}
          <div>{text}</div>
        </div>
      )}
    </span>
  );
}
