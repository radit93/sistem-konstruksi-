import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

function DialogIcon({ tone }) {
    const common = {
        width: 19,
        height: 19,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
    };
    if (tone === 'warning') {
        return (
            <svg {...common}>
                <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
        );
    }
    if (tone === 'danger') {
        return (
            <svg {...common}>
                <circle cx="12" cy="12" r="10" />
                <line x1="15" y1="9" x2="9" y2="15" />
                <line x1="9" y1="9" x2="15" y2="15" />
            </svg>
        );
    }
    return (
        <svg {...common}>
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
    );
}

function ConfirmDialog({ message, title = '', confirmLabel, cancelLabel, onClose, tone = 'danger', hint = 'Tindakan ini tidak dapat dibatalkan.', ariaLabel = 'Konfirmasi hapus', zIndex = 1080 }) {
    const cancelRef = useRef(null);
    const confirmRef = useRef(null);

    useEffect(() => {
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        // Fokus ke Batal bila ada (supaya Enter tidak langsung menghapus), atau ke tombol utama pada alert.
        (cancelLabel ? cancelRef.current : confirmRef.current)?.focus();

        const handleKey = (event) => {
            if (event.key === 'Escape') onClose(false);
        };
        window.addEventListener('keydown', handleKey);

        return () => {
            window.removeEventListener('keydown', handleKey);
            document.body.style.overflow = previousOverflow;
        };
    }, [cancelLabel, onClose]);

    const safeTone = ['warning', 'danger', 'primary', 'success'].includes(tone) ? tone : 'primary';
    const btnTone = safeTone === 'warning' ? 'primary' : safeTone;

    return (
        <div
            className="modal fade show d-block pcm-modal pcm-confirm"
            style={{ zIndex }}
            role="alertdialog"
            aria-modal="true"
            aria-label={ariaLabel}
            aria-describedby="pcm-confirm-message"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose(false);
            }}
        >
            <div className="modal-dialog modal-dialog-centered pcm-confirm__dialog">
                <div className={`modal-content pcm-confirm__panel pcm-confirm__panel--${safeTone} border-0`}>
                    <div className="pcm-confirm__body">
                        <button
                            type="button"
                            className="btn-close pcm-confirm__close"
                            aria-label="Tutup"
                            onClick={() => onClose(false)}
                        />
                        <div className={`pcm-confirm__icon pcm-confirm__icon--${safeTone}`}>
                            <DialogIcon tone={safeTone} />
                        </div>
                        <div className="pcm-confirm__content">
                            {title && <h2 className="pcm-confirm__title">{title}</h2>}
                            <p
                                className={title ? 'pcm-confirm__message' : 'pcm-confirm__message pcm-confirm__message--lead'}
                                id="pcm-confirm-message"
                            >
                                {message}
                            </p>
                            {hint && <p className="pcm-confirm__hint">{hint}</p>}
                        </div>
                    </div>
                    <div className="pcm-confirm__actions">
                        {cancelLabel && (
                            <button
                                type="button"
                                ref={cancelRef}
                                className="btn btn-outline-secondary btn-sm fw-semibold"
                                onClick={() => onClose(false)}
                            >
                                {cancelLabel}
                            </button>
                        )}
                        <button
                            type="button"
                            ref={confirmRef}
                            className={`btn btn-${btnTone} btn-sm fw-bold`}
                            style={btnTone === 'primary' ? { backgroundColor: '#1e40af', borderColor: '#1d4ed8' } : undefined}
                            onClick={() => onClose(true)}
                        >
                            {confirmLabel}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

/**
 * Pengganti window.confirm dengan dialog ringkas bergaya dashboard.
 * Mengembalikan Promise<boolean>: true bila pengguna menekan tombol hapus.
 */
let activeDialog = false;

export function confirmDelete(message, options = {}) {
    if (activeDialog) return Promise.resolve(false);
    activeDialog = true;

    return new Promise((resolve) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        let finished = false;

        const finish = (value) => {
            if (finished) return;
            finished = true;
            activeDialog = false;
            resolve(value);
            // Beri kesempatan handler klik selesai sebelum root dilepas.
            window.setTimeout(() => {
                root.unmount();
                host.remove();
            }, 0);
        };

        root.render(
            <ConfirmDialog
                message={message}
                title={options.title || ''}
                confirmLabel={options.confirmLabel || 'Hapus'}
                cancelLabel={options.cancelLabel === undefined ? 'Batal' : options.cancelLabel}
                tone={options.tone || 'danger'}
                hint={options.hint === undefined ? 'Tindakan ini tidak dapat dibatalkan.' : options.hint}
                ariaLabel={options.ariaLabel || 'Konfirmasi hapus'}
                zIndex={options.zIndex || 1080}
                onClose={finish}
            />
        );
    });
}

/**
 * Dialog peringatan bertema dashboard (pengganti window.alert).
 */
export function showAlert(message, options = {}) {
    return confirmDelete(message, {
        confirmLabel: options.confirmLabel || 'Mengerti',
        cancelLabel: null,
        tone: options.tone || 'warning',
        hint: options.hint === undefined ? null : options.hint,
        title: options.title || '',
        ariaLabel: options.ariaLabel || options.title || 'Peringatan',
        zIndex: options.zIndex || 1095,
    });
}

/**
 * Konfirmasi untuk aksi penting yang bukan hapus (setujui, tutup, dst.).
 * Tombol utamanya biru (primary) atau hijau (success).
 */
export function confirmAction(message, options = {}) {
    return confirmDelete(message, {
        confirmLabel: 'Ya, lanjutkan',
        tone: 'primary',
        hint: null,
        ariaLabel: 'Konfirmasi tindakan',
        ...options,
    });
}
