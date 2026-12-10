import React from 'react';

/*
 * Kerangka layar QA/QC dan Test Package, disalin dari pola Engineering
 * (Welding Map): satu kartu konteks project dengan kotak angka di kanan,
 * lalu toolbar pencarian di bawahnya. Warna hanya dari token --pcm-*.
 */

const statLabelStyle = { fontSize: '0.6875rem', color: 'var(--pcm-muted)' };

/**
 * @param {{
 *   project: { name?: string, job_no?: string, client?: string } | null,
 *   title: string,
 *   subtitle: string,
 *   stats: Array<{ label: string, value: React.ReactNode, mono?: boolean }>,
 *   readOnly?: boolean,
 * }} props
 */
export function QcProjectHeader({ project, title, subtitle, stats = [], readOnly = false }) {
    return (
        <div className="bg-white border rounded p-3 p-md-4 mb-4 shadow-sm">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
                <div className="min-w-0">
                    <h1
                        className="h3 fw-bolder mb-1 text-break"
                        style={{ letterSpacing: '-0.02em', color: 'var(--pcm-ink)' }}
                    >
                        {project ? project.name : title}
                    </h1>
                    <div className="d-flex flex-wrap align-items-center gap-2 small">
                        {project ? (
                            <>
                                <span className="fw-bold pcm-code bg-light px-2 py-0.5 rounded border" style={{ color: 'var(--pcm-ink)' }}>
                                    JOB NO: {project.job_no || '-'}
                                </span>
                                {project.client && (
                                    <>
                                        <span className="text-muted">&bull;</span>
                                        <span className="fw-bold" style={{ color: 'var(--pcm-ink)' }}>Client: {project.client}</span>
                                    </>
                                )}
                                <span className="text-muted">&bull;</span>
                                <span className="text-muted">{title}</span>
                            </>
                        ) : (
                            <span className="text-muted">{subtitle}</span>
                        )}
                        {readOnly && <span className="pcm-chip pcm-chip--neutral">Mode baca</span>}
                    </div>
                </div>

                {stats.length > 0 && (
                    <div className="d-flex flex-wrap align-items-center gap-2 pcm-qc-stats">
                        {stats.map((stat) => (
                            <div
                                key={stat.label}
                                className="px-3 py-2 bg-light rounded border text-center"
                                style={{ minWidth: '95px' }}
                            >
                                <span className="d-block text-uppercase fw-bold" style={statLabelStyle}>{stat.label}</span>
                                <strong
                                    className={`h5 fw-bolder mb-0${stat.mono ? ' pcm-code' : ''}`}
                                    style={{ color: 'var(--pcm-ink)' }}
                                >
                                    {stat.value}
                                </strong>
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
