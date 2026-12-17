import React from 'react';
import { ProjectPageHead, SectionHeader, StatTiles } from '../ui/PageLayout';

/*
 * Kerangka layar QA/QC dan Test Package, mengikuti pola layar HSE: kartu
 * project navy, judul seksi, kartu angka ringkas, lalu toolbar pencarian.
 */

/**
 * @param {{
 *   project: { name?: string, job_no?: string, client?: string } | null,
 *   module?: string,
 *   title: string,
 *   subtitle: string,
 *   stats: Array<{ label: string, value: React.ReactNode, mono?: boolean, tone?: string }>,
 *   readOnly?: boolean,
 *   emptyProjectLabel?: string,
 *   actions?: React.ReactNode,
 * }} props
 */
export function QcProjectHeader({ project, module = 'QA-QC', title, subtitle, stats = [], readOnly = false, emptyProjectLabel, actions = null }) {
    return (
        <>
            <ProjectPageHead
                module={module}
                section={title}
                project={project}
                note={readOnly ? 'Mode baca' : null}
                loadingText={emptyProjectLabel || 'Memuat data project...'}
            />
            <SectionHeader title={title} description={subtitle}>{actions}</SectionHeader>
            {stats.length > 0 && <StatTiles items={stats} />}
        </>
    );
}

/**
 * Kartu project putih sama persis dengan header Isometric Drawing Engineering:
 * tombol kembali, nama project, JOB NO, klien, badge modul, lalu kotak angka.
 *
 * @param {{
 *   project: { name?: string, job_no?: string, client?: string },
 *   badge: string,
 *   stats: Array<{ label: string, value: React.ReactNode }>,
 *   onBack?: () => void,
 * }} props
 */
export function QcEngineeringHeader({ project, badge, stats = [], onBack }) {
    return (
        <div className="bg-white border rounded p-4 mb-4 shadow-sm">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
                <div className="d-flex align-items-center gap-3 min-w-0">
                    {onBack && (
                        <button
                            type="button"
                            className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center flex-shrink-0"
                            onClick={onBack}
                            title="Kembali ke daftar project"
                            aria-label="Kembali ke daftar project"
                        >
                            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="15 18 9 12 15 6" />
                            </svg>
                        </button>
                    )}
                    <div className="min-w-0">
                        <h1 className="h3 fw-bolder text-dark mb-1 text-truncate" style={{ letterSpacing: '-0.02em' }}>
                            {project.name}
                        </h1>
                        <div className="d-flex flex-wrap align-items-center gap-2 small">
                            <span className="fw-bold text-dark pcm-code bg-light px-2 py-0.5 rounded border">
                                JOB NO: {project.job_no || '-'}
                            </span>
                            <span className="text-muted">&bull;</span>
                            <span className="fw-bold" style={{ color: '#0f172a' }}>
                                Client: {project.client || 'General Client'}
                            </span>
                            <span className="badge bg-primary text-white ms-1" style={{ fontSize: '0.6875rem' }}>
                                {badge}
                            </span>
                        </div>
                    </div>
                </div>
                {stats.length > 0 && (
                    <div className="d-flex flex-wrap align-items-center gap-2">
                        {stats.map((stat) => (
                            <div key={stat.label} className="px-3 py-2 bg-light rounded border text-center" style={{ minWidth: '95px' }}>
                                <span className="d-block text-muted text-uppercase fw-bold" style={{ fontSize: '0.6875rem' }}>{stat.label}</span>
                                <strong className="h5 fw-bolder text-dark mb-0">{stat.value}</strong>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

/** Kolom pencarian toolbar, sama dengan Welding Map. */
export function QcSearch({ value, onChange, placeholder, ariaLabel }) {
    return (
        <div className="flex-grow-1 min-w-0" style={{ minWidth: '220px' }}>
            <div className="pcm-search w-100" style={{ maxWidth: '100%' }}>
                <span className="pcm-search__icon">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                </span>
                <input
                    type="search"
                    className="form-control form-control-sm pcm-filter-input w-100"
                    placeholder={placeholder}
                    aria-label={ariaLabel || placeholder}
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                />
            </div>
        </div>
    );
}

/** Tombol aksi utama toolbar (biru aksen), sama dengan "+ Add Joint" Engineering. */
export function QcPrimaryButton({ children, onClick, disabled = false }) {
    return (
        <button
            type="button"
            className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap"
            style={{ backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)', color: 'var(--pcm-surface)' }}
            onClick={onClick}
            disabled={disabled}
        >
            {children}
        </button>
    );
}

export const QC_PAGE_SIZE = 15;

/** Pagination footer seragam 15 baris per tabel, mengikuti Engineering Project List. */
export function TablePagination({ page, totalItems, pageSize = QC_PAGE_SIZE, unit = 'baris', onPageChange }) {
    // Selalu tampil (juga saat cuma satu halaman) supaya jumlah baris terlihat; tombol nonaktif bila 1 halaman.
    if (totalItems <= 0) return null;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize + 1;
    const end = Math.min(safePage * pageSize, totalItems);

    return (
        <div
            className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-top bg-white"
            style={{
                borderBottomLeftRadius: 'var(--pcm-radius-card)',
                borderBottomRightRadius: 'var(--pcm-radius-card)',
            }}
        >
            <div className="pcm-cell-sub" style={{ fontSize: '0.8125rem', color: 'var(--pcm-muted)' }}>
                Menampilkan <strong style={{ color: 'var(--pcm-ink)' }}>{start}</strong> &ndash;{' '}
                <strong style={{ color: 'var(--pcm-ink)' }}>{end}</strong> dari{' '}
                <strong style={{ color: 'var(--pcm-ink)' }}>{totalItems}</strong> {unit}
                <span className="ms-2 fw-normal">
                    (Halaman <strong style={{ color: 'var(--pcm-ink)' }}>{safePage}</strong> dari{' '}
                    <strong style={{ color: 'var(--pcm-ink)' }}>{totalPages}</strong>)
                </span>
            </div>
            <div className="d-flex align-items-center gap-1.5">
                <button
                    type="button"
                    className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center"
                    disabled={safePage <= 1}
                    onClick={() => onPageChange(Math.max(1, safePage - 1))}
                    title="Halaman sebelumnya"
                    aria-label="Halaman sebelumnya"
                >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="15 18 9 12 15 6" />
                    </svg>
                </button>
                <button
                    type="button"
                    className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center"
                    disabled={safePage >= totalPages}
                    onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
                    title="Halaman berikutnya"
                    aria-label="Halaman berikutnya"
                >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="9 18 15 12 9 6" />
                    </svg>
                </button>
            </div>
        </div>
    );
}
