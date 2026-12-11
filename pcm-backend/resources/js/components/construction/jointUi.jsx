import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectPageHead, SectionHeader } from '../ui/PageLayout';
import { PcmSelect } from '../SearchSelect';

/**
 * Potongan UI bersama layar Fabrication (Fabrication Shop, Fabrication
 * Fill, Field Erection). Mengikuti acuan Engineering: chip status, modal
 * yang bisa ditutup lewat tombol, Esc, dan klik backdrop (STAGE.md bagian 5).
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

/**
 * Filter per isometrik (drawing_no) untuk layar Fabrication. Pilihan diambil
 * dari joint yang memang ada di layar ini, lengkap dengan jumlah joint-nya.
 * Mengembalikan joint yang sudah tersaring supaya tabel, kartu ringkasan, dan
 * export CSV memakai data yang sama.
 */
export function useIsoFilter(items) {
    const [iso, setIso] = useState('');

    const options = useMemo(() => {
        const counts = new Map();
        (items || []).forEach((joint) => {
            const key = joint.drawing_no || '';
            if (key) counts.set(key, (counts.get(key) || 0) + 1);
        });
        return [...counts.entries()]
            .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
            .map(([value, count]) => ({ value, count }));
    }, [items]);

    // Isometrik yang sudah tidak ada (mis. setelah reload) kembali ke "semua".
    const active = options.some((option) => option.value === iso) ? iso : '';

    const scoped = useMemo(
        () => (active ? (items || []).filter((joint) => joint.drawing_no === active) : (items || [])),
        [items, active]
    );

    return { iso: active, setIso, options, scoped };
}

export function IsoFilter({ iso, setIso, options, total }) {
    return (
        <PcmSelect
            className="pcm-jointbar__iso"
            value={iso}
            onChange={(e) => setIso(e.target.value)}
            ariaLabel="Filter ISO drawing"
        >
            <option value="">All ISO ({total})</option>
            {options.map((option) => (
                <option key={option.value} value={option.value}>
                    {option.value} ({option.count})
                </option>
            ))}
        </PcmSelect>
    );
}

function IconSearch() {
    return (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.35-4.35" />
        </svg>
    );
}

/**
 * Toolbar seragam untuk Fabrication Shop, Fabrication Fill, dan Field
 * Erection: cari, filter isometrik, dan jumlah joint. Ukuran kontrol tetap
 * (tinggi 40px, dropdown 17rem) seperti toolbar Welding Map Engineering,
 * jadi tidak bergeser saat pilihan atau angka berubah.
 */
export function JointToolbar({ search, setSearch, searchLabel, isoFilter, total, shown }) {
    return (
        <div className="pcm-toolbar pcm-jointbar mb-3">
            <div className="pcm-search pcm-jointbar__search">
                <span className="pcm-search__icon"><IconSearch /></span>
                <input
                    type="search"
                    className="form-control form-control-sm pcm-filter-input"
                    placeholder="Cari drawing, line, spool, seq, welder, atau komponen"
                    aria-label={searchLabel}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                />
            </div>
            <IsoFilter {...isoFilter} total={total} />
            <span className="pcm-count pcm-jointbar__count" aria-live="polite">
                <strong>{shown}</strong> / {total} joint
            </span>
        </div>
    );
}

/**
 * Kepala halaman Fabrication, pola sama dengan HSE: kartu project navy, lalu
 * judul seksi dengan tombol aksi di kanan.
 */
export function ConstructionPageHeader({ title, description, project, actions = null }) {
    return (
        <>
            <ProjectPageHead
                module="Fabrication"
                section={title}
                project={project}
                note="Data joint terkunci ke project ini. Ganti lewat Project List."
            />
            <SectionHeader title={title} description={description}>
                {actions}
            </SectionHeader>
        </>
    );
}

// Modal yang sedang terbuka, urut dari bawah ke atas. Esc hanya menutup modal
// paling atas.
const openModals = [];

function useEscapeToClose(onClose) {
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
export function JointModal({ title, subtitle, error, onClose, onSubmit, submitting, submitLabel, submitDisabled = false, children }) {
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
            <div className="modal-dialog modal-lg modal-dialog-centered">
                <form className="modal-content" onSubmit={onSubmit}>
                    <div className="modal-header">
                        <div>
                            <h5 className="modal-title fw-bold text-dark mb-0">{title}</h5>
                            {subtitle && <p className="pcm-modal__sub mb-0">{subtitle}</p>}
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose}></button>
                    </div>
                    <div className="modal-body">
                        {error && <div role="alert" className="alert alert-danger py-2 small">{error}</div>}
                        {children}
                    </div>
                    <div className="modal-footer">
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Batal</button>
                        <button type="submit" disabled={submitting || submitDisabled} className="btn btn-primary btn-sm">
                            {submitting ? 'Menyimpan...' : submitLabel}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
