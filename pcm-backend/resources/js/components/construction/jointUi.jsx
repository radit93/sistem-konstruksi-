import React, { useEffect, useRef } from 'react';

/**
 * Potongan UI bersama layar Fabrication (Fabrication Shop, Fabrication
 * Fill, Field Erection): chip status, alasan repair, dan modal yang bisa
 * ditutup lewat tombol, Esc, dan klik backdrop (STAGE.md bagian 5).
 */

/** Warna status hanya untuk status mutu sungguhan; tahap kerja tetap netral. */
const JOINT_STATUS_VARIANT = {
    VISUAL_OK: 'success',
    NDT_OK: 'success',
    TESTED: 'success',
    REINSTATED: 'success',
    REPAIR: 'warning',
};

const REPAIR_STATUS_VARIANT = {
    OPEN: 'warning',
    CLOSED: 'success',
    CUT_OUT: 'danger',
};

export function JointStatusChip({ status }) {
    const value = status || 'PLANNED';
    const variant = JOINT_STATUS_VARIANT[value] || 'neutral';

    return <span className={`pcm-chip pcm-chip--${variant}`}>{value}</span>;
}

/** Nama defect dari kode QA/QC (POROSITY -> Porosity). */
const defectLabel = (code) => {
    const value = String(code || '').trim();
    if (!value || value === 'NONE') return '';
    return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
};

/**
 * Laporan inspeksi FAIL terbaru untuk joint ini. Data inspeksi sudah ikut di
 * respons /joints (relasi `inspections`), jadi Fabrication bisa membaca
 * alasan REPAIR tanpa izin inspection.view (J-6).
 */
export function latestFailInspection(joint) {
    const rows = Array.isArray(joint?.inspections) ? joint.inspections : [];

    return rows
        .filter((row) => String(row.result || '').toUpperCase() === 'FAIL')
        .sort((a, b) => String(b.insp_date || '').localeCompare(String(a.insp_date || '')) || (b.id || 0) - (a.id || 0))[0] || null;
}

export function RepairChip({ joint }) {
    if (!joint?.repair_no) {
        return <span className="pcm-cell-sub">-</span>;
    }

    const status = joint.repair_status || 'OPEN';
    const fail = latestFailInspection(joint);
    const reason = defectLabel(fail?.defect_type) || joint.repair_defect || '';

    return (
        <div>
            <span className={`pcm-chip pcm-chip--${REPAIR_STATUS_VARIANT[status] || 'neutral'}`}>
                {joint.repair_no} · {status}
            </span>
            {reason && (
                <div className="pcm-cell-sub mt-1" title={fail?.report_no ? `Laporan ${fail.report_no}` : undefined}>
                    {fail ? `${fail.kind} FAIL: ` : ''}{reason}
                </div>
            )}
        </div>
    );
}

/**
 * Ringkasan temuan QC yang menyebabkan REPAIR, ditampilkan di modal joint.
 * Hanya baca: hasil inspeksi tetap milik QA/QC.
 */
export function RepairReasonPanel({ joint, formatDate = (value) => value || '-' }) {
    const fail = latestFailInspection(joint);
    if (!fail) return null;

    const defect = defectLabel(fail.defect_type) || joint.repair_defect || 'Tidak disebutkan';

    return (
        <div
            className="py-2 px-3 small mb-3"
            role="note"
            style={{
                background: 'var(--pcm-warning-soft)',
                border: '1px solid var(--pcm-warning-line)',
                borderRadius: 'var(--pcm-radius-control)',
                color: 'var(--pcm-warning-ink)'
            }}
        >
            <div className="fw-bold mb-1">Temuan QC penyebab repair</div>
            <div>
                {fail.kind} <strong>FAIL</strong>: {defect}
            </div>
            <div style={{ color: 'var(--pcm-body)' }}>
                Laporan {fail.report_no || '-'} · {formatDate(fail.insp_date)}
                {fail.inspector ? ` · Inspector ${fail.inspector}` : ''}
            </div>
            {fail.remarks && <div className="mt-1">Catatan QC: {fail.remarks}</div>}
        </div>
    );
}

// Modal yang sedang terbuka, urut dari bawah ke atas. Esc hanya menutup modal
// paling atas.
const openModals = [];

export function useEscapeToClose(onClose) {
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    useEffect(() => {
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
    }, []);
}

/**
 * Modal form joint. Dipasang hanya saat terbuka; tutup lewat tombol,
 * Esc, atau klik backdrop.
 */
export function JointModal({ title, subtitle, error, onClose, onSubmit, submitting = false, submitLabel = 'Simpan', submitDisabled = false, footer = null, children }) {
    useEscapeToClose(onClose);

    return (
        <div
            className="modal show d-block pcm-modal"
            tabIndex="-1"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            {/* Ukuran dan gaya sama dengan popup joint/ISO Engineering dan QA/QC. */}
            <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                <form className="modal-content border-0" onSubmit={onSubmit}>
                    <div className="modal-header py-3 px-4">
                        <div className="min-w-0">
                            <h2 className="h4 fw-bold text-dark mb-0">{title}</h2>
                            {subtitle && <p className="pcm-modal__sub mb-0 text-truncate">{subtitle}</p>}
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose}></button>
                    </div>
                    <div className="modal-body p-4">
                        {error && <div role="alert" className="alert alert-danger py-2 small">{error}</div>}
                        {children}
                    </div>
                    <div className="modal-footer d-flex justify-content-end gap-2">
                        {footer || (
                            <>
                                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose} disabled={submitting}>Batal</button>
                                <button type="submit" disabled={submitting || submitDisabled} className="btn btn-primary btn-sm">
                                    {submitting && <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />}
                                    {submitLabel}
                                </button>
                            </>
                        )}
                    </div>
                </form>
            </div>
        </div>
    );
}
