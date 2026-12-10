import React from 'react';

/**
 * Pola tampilan halaman modul per project, mengikuti layar HSE:
 *   1. ProjectPageHead  : kartu navy berisi modul · seksi, nama project, JOB, klien.
 *   2. SectionHeader    : judul seksi + keterangan, tombol aksi di kanan.
 *   3. StatTiles        : deret kartu angka ringkas (pcm-tile).
 * Lalu toolbar filter (pcm-toolbar) dan tabel.
 */
/* "Test Package · Test Package" cukup ditulis sekali. */
function eyebrowText(module, section) {
    if (!section) return module;
    if (section.toLowerCase().startsWith(module.toLowerCase())) return section;
    return `${module} · ${section}`;
}

export function ProjectPageHead({ module, section, project, note, actions = null, loadingText = 'Memuat data project...' }) {
    return (
        <header className="pcm-page-head mb-4">
            <div className="pcm-page-head__text">
                <span className="pcm-eyebrow">{eyebrowText(module, section)}</span>
                <h1 className="pcm-page-head__title">{project?.name || loadingText}</h1>
                <div className="pcm-page-head__aside mt-2">
                    {project?.job_no && <span className="pcm-note pcm-code">JOB {project.job_no}</span>}
                    {project?.client && <span className="pcm-note">Klien: {project.client}</span>}
                    {note && <span className="pcm-note">{note}</span>}
                </div>
            </div>
            {actions && <div className="pcm-page-head__aside">{actions}</div>}
        </header>
    );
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
                            style={item.tone === 'danger' ? { color: 'var(--pcm-danger)' } : item.tone === 'success' ? { color: 'var(--pcm-success, #15803d)' } : undefined}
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
