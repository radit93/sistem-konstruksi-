import React, { useMemo, useState } from 'react';

/* -------------------------------------------------------------------------
 * ProjectGuard
 * Satu layar penjaga untuk modul yang datanya terisolasi per project.
 * Dipakai saat user membuka modul tanpa konteks project: data tidak
 * ditampilkan sama sekali. User memilih project langsung dari daftar,
 * atau membuka Project List untuk mengelola project.
 * ---------------------------------------------------------------------- */

const SEARCH_THRESHOLD = 6;

function IconLock({ open = false }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            <rect x="4" y="10" width="16" height="11" rx="2" />
            <path d={open ? 'M8 10V7a4 4 0 017.75-1.4' : 'M8 10V7a4 4 0 118 0v3'} />
            <path d="M12 15v2.5" />
        </svg>
    );
}

function IconChevron() {
    return (
        <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            <path d="M9 6l6 6-6 6" />
        </svg>
    );
}

export function ProjectGuard({
    sectionLabel = 'Modul ini',
    projects = [],
    activeProjectId = '',
    onSelectProject,
    onOpenProjectList,
    // `description` masih diterima supaya pemanggil lama tidak rusak,
    // tetapi sengaja tidak ditampilkan: layar ini cukup judul dan aksi.
    description: _description,
    loading = false,
}) {
    const [query, setQuery] = useState('');
    const [unlocked, setUnlocked] = useState(false);
    const projectList = Array.isArray(projects) ? projects : [];
    const hasProjects = projectList.length > 0;
    const canPick = Boolean(onSelectProject) && hasProjects;
    const showList = canPick && unlocked;
    const showSearch = showList && projectList.length > SEARCH_THRESHOLD;

    const visibleProjects = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return projectList;
        return projectList.filter((p) => [p.job_no, p.name, p.client]
            .some((v) => String(v || '').toLowerCase().includes(needle)));
    }, [projectList, query]);

    const isGeneric = !sectionLabel || sectionLabel === 'Modul ini';
    const locked = !showList;

    return (
        <div className={locked ? 'pcm-guard-wrap' : undefined}>
        <section className={`pcm-guard${showList ? '' : ' is-locked'}`} role="region" aria-labelledby="pcm-guard-title">
            <div className="pcm-guard__head">
                <span className={`pcm-guard__icon${showList ? ' is-open' : ''}`}><IconLock open={showList} /></span>
                <div className="min-w-0">
                    {!isGeneric && <span className="pcm-guard__module">{sectionLabel}</span>}
                    <h2 className="pcm-guard__title" id="pcm-guard-title">Pilih project terlebih dahulu</h2>
                </div>
            </div>

            {loading && !hasProjects && (
                <div className="pcm-guard__status" role="status">
                    <span className="spinner-border spinner-border-sm" aria-hidden="true" />
                    Memuat daftar project...
                </div>
            )}

            {!loading && !hasProjects && (
                <div className="pcm-guard__status">
                    Belum ada project. Buat folder project baru di Project List.
                </div>
            )}

            {canPick && !unlocked && (
                <div className="pcm-guard__foot">
                    <button
                        type="button"
                        className="btn btn-primary fw-bold pcm-guard__unlock"
                        onClick={() => setUnlocked(true)}
                        aria-expanded="false"
                        aria-controls="pcm-guard-list"
                    >
                        <IconLock open />
                        Buka &amp; pilih project
                    </button>
                    <span className="pcm-guard__count">{projectList.length} project tersedia</span>
                </div>
            )}

            {showList && (
                <div className="pcm-guard__body" id="pcm-guard-list">
                    <div className="pcm-guard__bar">
                        <span className="pcm-guard__label">
                            {projectList.length} project tersedia
                        </span>
                        {showSearch && (
                            <input
                                type="search"
                                className="form-control form-control-sm pcm-guard__search"
                                placeholder="Cari job no, nama, atau klien"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                aria-label="Cari project"
                            />
                        )}
                    </div>

                    {visibleProjects.length > 0 ? (
                        <ul className="pcm-guard__list">
                            {visibleProjects.map((project) => {
                                const active = String(project.id) === String(activeProjectId);
                                return (
                                    <li key={project.id}>
                                        <button
                                            type="button"
                                            className={`pcm-guard__item${active ? ' is-active' : ''}`}
                                            onClick={() => onSelectProject(String(project.id))}
                                            aria-current={active ? 'true' : undefined}
                                        >
                                            <span className="pcm-guard__job">
                                                {project.job_no || `#${project.id}`}
                                            </span>
                                            <span className="pcm-guard__meta">
                                                <span className="pcm-guard__name">
                                                    {project.name || `Project #${project.id}`}
                                                </span>
                                                {project.client && (
                                                    <span className="pcm-guard__client">{project.client}</span>
                                                )}
                                            </span>
                                            <span className="pcm-guard__go"><IconChevron /></span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <p className="pcm-guard__status mb-0">
                            Tidak ada project yang cocok dengan &ldquo;{query.trim()}&rdquo;.
                        </p>
                    )}
                </div>
            )}

            {onOpenProjectList && (showList || !hasProjects) && (
                <div className="pcm-guard__foot">
                    {hasProjects ? (
                        <>
                            <button type="button" className="pcm-guard__link" onClick={() => setUnlocked(false)}>
                                Tutup
                            </button>
                            <span className="pcm-guard__sep" aria-hidden="true">|</span>
                            <span>Project yang dicari belum ada?</span>
                            <button type="button" className="pcm-guard__link" onClick={onOpenProjectList}>
                                Kelola di Project List
                            </button>
                        </>
                    ) : (
                        <button type="button" className="btn btn-primary fw-bold px-3 py-2" onClick={onOpenProjectList}>
                            Buka Project List
                        </button>
                    )}
                </div>
            )}
        </section>
        </div>
    );
}
