import React from 'react';
import { ProjectGuard } from './ProjectGuard';
import { ProjectListSection } from './material/ProjectListSection';
import { MaterialRequirementSection } from './material/MaterialRequirementSection';
import { MaterialReceivingSection } from './material/MaterialReceivingSection';
import { MaterialInspectionSection } from './material/MaterialInspectionSection';
import { MaterialStoringSection } from './material/MaterialStoringSection';
import { WarehousingSection } from './material/WarehousingSection';
import { OpenYardSection } from './material/OpenYardSection';
import { MaterialIssuingSection } from './material/MaterialIssuingSection';
import { MaterialInventorySection } from './material/MaterialInventorySection';

const SECTION_LABELS = {
    material: 'Material Storing',
    mat_storing: 'Material Storing',
    mat_requirement: 'Kebutuhan Material',
    mat_receiving: 'Material Receiving',
    mat_inspection: 'Material Inspection',
    mat_warehouse: 'Warehousing (Indoor)',
    mat_openyard: 'Open Yard Storage',
    mat_issuing: 'Material Issuing',
    mat_inventory: 'Return & Stock Adjustment',
};

export function MaterialTab({
    currentSection = 'material',
    stockMoves = [],
    projects = [],
    activeProject = null,
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    user,
    onReload,
}) {
    /* Material memakai konteks project yang sama dengan Engineering.
       Tanpa project aktif, data stok/penerimaan/pengeluaran tidak dimuat
       sama sekali supaya tidak tercampur antar project. */
    const projectId = activeProjectId ? String(activeProjectId) : '';
    const project = activeProject || projects.find((item) => String(item.id) === projectId) || null;
    const hasProject = projectId !== '';

    /* Halaman Project List milik Material: tetap bisa dibuka walau belum ada
       project aktif, karena dari sinilah project dipilih. */
    if (currentSection === 'mat_project_list') {
        return (
            <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
                <ProjectListSection
                    projects={projects}
                    activeProjectId={projectId}
                    onSelectProject={(id) => {
                        if (onSetActiveProject) onSetActiveProject(id);
                        if (onSelectTab) onSelectTab('mat_storing');
                    }}
                />
            </div>
        );
    }

    if (!hasProject) {
        return (
            <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
                <ProjectGuard
                    sectionLabel={SECTION_LABELS[currentSection] || 'Material Control'}
                    projects={projects}
                    activeProjectId=""
                    description="Material Control (stok, penerimaan, inspeksi, penyimpanan, dan pengeluaran) hanya menampilkan data dari satu project. Pilih project dulu supaya stok dan pengeluaran tidak tercampur antar project."
                    onSelectProject={(id) => {
                        if (onSetActiveProject) onSetActiveProject(id || '');
                    }}
                    onOpenProjectList={() => {
                        if (onSelectTab) onSelectTab('mat_project_list');
                    }}
                />
            </div>
        );
    }

    const sectionProps = {
        user,
        onToast: onReload,
        projects,
        activeProjectId: projectId,
        filterProject: projectId,
    };

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            {/* Header band: judul layar dan konteks project (acuan Engineering, STAGE bagian 5) */}
            <header className="pcm-page-head mb-4">
                <div className="pcm-page-head__text">
                    <span className="pcm-eyebrow">
                        Material Control · {SECTION_LABELS[currentSection] || 'Material Storing'}
                    </span>
                    <h1 className="pcm-page-head__title">{project?.name || (project ? `Project #${projectId}` : 'Memuat project...')}</h1>
                    <div className="pcm-page-head__aside mt-2">
                        {project?.job_no && <span className="pcm-note pcm-code">JOB {project.job_no}</span>}
                        {project?.client && <span className="pcm-note">Klien: {project.client}</span>}
                        <span className="pcm-note">Data material terkunci ke project ini</span>
                    </div>
                </div>
                {onSetActiveProject && (
                    <div className="pcm-page-head__aside">
                        <button
                            type="button"
                            className="btn btn-sm btn-outline-light fw-bold"
                            onClick={() => onSetActiveProject('')}
                        >
                            Ganti Project
                        </button>
                    </div>
                )}
            </header>

            {(currentSection === 'material' || currentSection === 'mat_storing') && (
                <MaterialStoringSection {...sectionProps} />
            )}
            {currentSection === 'mat_requirement' && (
                <MaterialRequirementSection {...sectionProps} />
            )}
            {currentSection === 'mat_receiving' && (
                <MaterialReceivingSection {...sectionProps} />
            )}
            {currentSection === 'mat_inspection' && (
                <MaterialInspectionSection {...sectionProps} />
            )}
            {currentSection === 'mat_warehouse' && (
                <WarehousingSection {...sectionProps} />
            )}
            {currentSection === 'mat_openyard' && (
                <OpenYardSection {...sectionProps} />
            )}
            {currentSection === 'mat_issuing' && (
                <MaterialIssuingSection {...sectionProps} />
            )}
            {currentSection === 'mat_inventory' && (
                <MaterialInventorySection {...sectionProps} />
            )}
        </div>
    );
}
