import React, { useMemo } from 'react';
import { FabricationTab } from './FabricationTab';
import { ProjectGuard } from './ProjectGuard';
import { ConstructionProjectSwitcher } from './construction/ConstructionProjectSwitcher';

export function ConstructionLayout({ projects, joints, user, onReload, activeProjectId, onSetActiveProject, onSelectTab }) {
    const projectJoints = useMemo(() => {
        if (!activeProjectId) return [];
        return (joints || []).filter(j => String(j.project_id || '') === String(activeProjectId));
    }, [joints, activeProjectId]);

    if (!activeProjectId) {
        return (
            <ProjectGuard
                sectionLabel="Construction Shop"
                projects={projects}
                activeProjectId={activeProjectId}
                onSelectProject={onSetActiveProject}
                onOpenProjectList={() => onSelectTab?.('construction_project_list')}
            />
        );
    }

    return (
        <div className="container-fluid px-4 py-4">
            <FabricationTab
                joints={projectJoints}
                user={user}
                onReload={onReload}
                projectSwitcher={(
                    <ConstructionProjectSwitcher
                        projects={projects}
                        activeProjectId={activeProjectId}
                        onSetActiveProject={onSetActiveProject}
                    />
                )}
            />
        </div>
    );
}
