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
