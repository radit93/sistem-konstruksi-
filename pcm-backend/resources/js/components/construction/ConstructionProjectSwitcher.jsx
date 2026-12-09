import React from 'react';

/**
 * Pilihan project aktif di toolbar layar Fabrication.
 * Bila project aktif belum ada di daftar (daftar masih dimuat atau project
 * di luar akses), tampilkan opsi penanda supaya kotak tidak terlihat kosong.
 */
export function ConstructionProjectSwitcher({ projects = [], activeProjectId, onSetActiveProject }) {
    const activeId = activeProjectId ? String(activeProjectId) : '';
    const hasActive = projects.some((project) => String(project.id) === activeId);

    return (
        <select
            className="form-select form-select-sm"
            style={{ width: 'auto', minWidth: '14rem' }}
            value={activeId}
            onChange={(e) => onSetActiveProject(e.target.value)}
            aria-label="Pilih project"
        >
            {!hasActive && (
                <option value={activeId} disabled>
                    {projects.length === 0 ? 'Memuat daftar project...' : 'Pilih project'}
                </option>
            )}
            {projects.map(project => (
                <option key={project.id} value={project.id}>
                    {project.name || project.job_no || `Project #${project.id}`}
                    {project.job_no && project.name ? ` (JOB ${project.job_no})` : ''}
                </option>
            ))}
        </select>
    );
}
