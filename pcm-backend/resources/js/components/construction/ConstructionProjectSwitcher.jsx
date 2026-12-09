import React from 'react';

/** Pilihan project aktif di toolbar layar Fabrication. */
export function ConstructionProjectSwitcher({ projects = [], activeProjectId, onSetActiveProject }) {
    return (
        <select
            className="form-select form-select-sm"
            style={{ width: 'auto', minWidth: '14rem' }}
            value={activeProjectId}
            onChange={(e) => onSetActiveProject(e.target.value)}
            aria-label="Pilih project"
        >
            {projects.map(project => (
                <option key={project.id} value={project.id}>
                    {project.name || project.job_no || `Project #${project.id}`}
                    {project.job_no && project.name ? ` (JOB ${project.job_no})` : ''}
                </option>
            ))}
        </select>
    );
}
