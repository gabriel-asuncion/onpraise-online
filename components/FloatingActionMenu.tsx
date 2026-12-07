"use client";

import { useState, type ReactNode } from "react";

type FloatingAction = {
  label: string;
  icon: string;
  onClick: () => void;
  badge?: ReactNode;
  disabled?: boolean;
};

export default function FloatingActionMenu({
  actions,
  label = "Open actions",
  colorClassName = "bg-primary text-on-primary border-primary/30",
}: {
  actions: FloatingAction[];
  label?: string;
  colorClassName?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);

  if (actions.length === 0) return null;

  return (
    <>
      {isOpen && (
        <button
          type="button"
          aria-label="Close actions"
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-30 cursor-default bg-black/10 backdrop-blur-[1px] animate-in fade-in duration-150"
        />
      )}

      <div className="fixed right-5 bottom-[92px] md:bottom-6 z-40 flex flex-col items-end gap-3">
        {isOpen && (
          <div className="flex flex-col items-end gap-2 animate-in slide-in-from-bottom-2 fade-in duration-150">
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                disabled={action.disabled}
                aria-label={action.label}
                onClick={() => {
                  setIsOpen(false);
                  action.onClick();
                }}
                className="h-11 pl-4 pr-3 rounded-full bg-surface-container-highest text-on-surface border border-outline-variant/40 shadow-xl flex items-center gap-2 text-[11px] font-black uppercase tracking-wider cursor-pointer active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>{action.label}</span>
                {action.badge}
                <span className="w-7 h-7 rounded-full bg-surface-container-high flex items-center justify-center">
                  <span className="material-symbols-outlined text-[17px]">{action.icon}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setIsOpen((open) => !open)}
          aria-label={isOpen ? "Close actions" : label}
          aria-expanded={isOpen}
          title={isOpen ? "Close actions" : label}
          className={`w-12 h-12 rounded-full border flex items-center justify-center shadow-xl active:scale-95 transition-all cursor-pointer ${colorClassName}`}
        >
          <span className={`material-symbols-outlined text-[24px] transition-transform duration-200 ${isOpen ? "rotate-45" : ""}`}>
            add
          </span>
        </button>
      </div>
    </>
  );
}
