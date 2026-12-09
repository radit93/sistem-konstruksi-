import { useEffect, useRef } from 'react';

// Modal yang sedang terbuka, urut dari bawah ke atas. Esc hanya menutup modal
// paling atas, supaya modal dokumen di atas form tidak ikut menutup form-nya.
const openModals = [];

/**
 * Modal Material bisa ditutup tiga cara seperti Engineering: tombol, Esc, dan
 * klik backdrop. Hook ini menangani Esc; pasang `backdropProps(onClose)` di
 * elemen `.modal` untuk klik backdrop.
 */
export function useModalDismiss(open, onClose) {
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
        if (!open) return undefined;

        const entry = {};
        openModals.push(entry);
        const handleKeyDown = (event) => {
            if (event.key === 'Escape' && openModals[openModals.length - 1] === entry) {
                event.stopPropagation();
                closeRef.current?.();
            }
        };
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            const index = openModals.indexOf(entry);
            if (index >= 0) openModals.splice(index, 1);
        };
    }, [open]);
}

/** Klik di luar dialog (backdrop) menutup modal; klik di dalam dialog tidak. */
export function backdropProps(onClose) {
    return {
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => {
            if (event.target === event.currentTarget) onClose();
        },
    };
}
