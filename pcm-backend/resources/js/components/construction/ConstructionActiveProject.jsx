import React from 'react';

/**
 * Project yang sedang dibuka di layar Fabrication, hanya baca.
 * Layar Fabrication sengaja tidak punya dropdown pindah project: data satu
 * project tidak boleh dilewati ke project lain dari tabel. Ganti project
 * dilakukan dengan menutup project (sidebar) lalu memilih di Project List.
 */
export function ConstructionActiveProject({ projects = [], activeProjectId }) {
    const project = projects.find((item) => String(item.id) === String(activeProjectId || ''));

    return (
        <span className="pcm-chip pcm-chip--neutral" title="Project aktif. Ganti lewat Project List.">
            {project
                ? `${project.job_no ? `JOB ${project.job_no} · ` : ''}${project.name || `Project #${project.id}`}`
                : 'Memuat project...'}
        </span>
    );
}
