"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import styles from "./live.module.css";

export function LiveOverlay({ children, title, full = false, sheet = false, onClose }: {
  children: ReactNode;
  title: string;
  full?: boolean;
  sheet?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  return (
    <dialog ref={ref}
      className={`${styles.overlay} ${full ? styles.overlayFull : ""} ${sheet ? styles.overlaySheet : ""}`}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (!full && !sheet && e.target === e.currentTarget) onClose(); }}>
      <div className={styles.overlayFrame}>{children}</div>
    </dialog>
  );
}
