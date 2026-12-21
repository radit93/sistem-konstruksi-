import React from 'react';

/**
 * Pola tampilan halaman modul per project, mengikuti layar Engineering:
 *   1. ProjectPageHead  : kartu putih berisi modul dan seksi, nama project, JOB, klien.
 *   2. SectionHeader    : judul seksi + keterangan, tombol aksi di kanan.
 *   3. StatTiles        : deret kartu angka ringkas (pcm-tile).
 * Lalu toolbar filter (pcm-toolbar) dan tabel.
 */
/* Nama modul yang sudah ada di judul seksi cukup ditulis sekali. */
function moduleLabel(module, section) {
    if (!section) return module;
    if (section.toLowerCase().startsWith(module.toLowerCase())) return section;
    return `${module}: ${section}`;
}

/** Kartu project bersama, mengacu pada register Isometric Engineering. */
export function ProjectSummaryHeader({ project, badge, stats = [], onBack, actions = null, note, loadingText = 'Memuat data project...' }) {
    return (
        <header className="pcm-project-head mb-4">
            <div className="pcm-project-head__identity">
                {onBack && (
                    <button type="button" className="pcm-page-nav-btn flex-shrink-0" onClick={onBack} title="Kembali ke daftar project" aria-label="Kembali ke daftar project">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="15 18 9 12 15 6" />
                        </svg>
                    </button>
                )}
                <div className="pcm-project-head__text">
                    <h1 className="pcm-project-head__title">{project?.name || loadingText}</h1>
                    <div className="pcm-project-head__meta">
                        {project?.job_no && <span className="pcm-project-head__job pcm-code">Job: {project.job_no}</span>}
                        {project?.client && <span>Klien: {project.client}</span>}
                        {badge && <span className="pcm-project-head__module">{badge}</span>}
                        {note && <span>{note}</span>}
                    </div>
                </div>
            </div>
            {stats.length > 0 && (
                <dl className="pcm-project-head__stats">
                    {stats.map((stat) => (
                        <div key={stat.label} className="pcm-project-head__stat">
                            <dt>{stat.label}</dt>
                            <dd>{stat.value ?? '-'}</dd>
                        </div>
                    ))}
                </dl>
            )}
            {actions && <div className="pcm-project-head__actions">{actions}</div>}
        </header>
    );
}

export function ProjectPageHead({ module, section, project, note, actions = null, loadingText = 'Memuat data project...' }) {
    return <ProjectSummaryHeader project={project} badge={moduleLabel(module, section)} note={note} actions={actions} loadingText={loadingText} />;
}

export function SectionHeader({ title, description, count, countUnit = 'baris', children = null }) {
    return (
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
            <div>
                <h2 className="h4 fw-bold text-dark mb-1">{title}</h2>
                {(description || typeof count === 'number') && (
                    <p className="pcm-cell-sub mb-0">
                        {description}
                        {typeof count === 'number' && (
                            <span className="ms-1 fw-semibold" style={{ color: 'var(--pcm-ink)' }}>({count} {countUnit})</span>
                        )}
                    </p>
                )}
            </div>
            {children && <div className="d-flex flex-wrap align-items-center gap-2">{children}</div>}
        </div>
    );
}

const TILE_TONE = {
    primary: 'pcm-tile__value pcm-tile__value--primary',
    warning: 'pcm-tile__value pcm-tile__value--warning',
};

export function StatTiles({ items = [] }) {
    const col = items.length >= 4 ? 'col-6 col-xl-3' : 'col-6 col-lg-4';
    return (
        <div className="row g-3 mb-4">
            {items.map((item) => (
                <div key={item.label} className={items.length === 5 ? 'col-6 col-lg' : col}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">{item.label}</span>
                        <strong
                            className={`${TILE_TONE[item.tone] || 'pcm-tile__value'}${item.mono ? ' pcm-code' : ''}`}
                            style={item.tone === 'danger' ? { color: 'var(--pcm-danger)' } : item.tone === 'success' ? { color: 'var(--pcm-success)' } : undefined}
                        >
                            {item.value ?? '-'}
                            {item.unit && <span className="pcm-tile__unit">{item.unit}</span>}
                        </strong>
                        {item.note && <span className="pcm-kpi__foot">{item.note}</span>}
                    </div>
                </div>
            ))}
        </div>
    );
}
