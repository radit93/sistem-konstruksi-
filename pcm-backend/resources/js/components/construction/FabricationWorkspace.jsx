import React, { useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { ProjectGuard } from '../ProjectGuard';
import { QcEngineeringHeader, QcPrimaryButton, QcSearch } from '../qaqc/QcLayout';
import { useJointMasters } from '../ConstructionChecklist';
import { FabricationIsoList } from './FabricationIsoList';
import { FabricationJointTable } from './FabricationJointTable';
import { JointWorkModal } from './JointWorkModal';
import { AddFieldJointModal } from './AddFieldJointModal';
import { drawingKey, emptyFabStats, fabStageOf, fabStats, FAB_MODES } from './fabricationModel';

/**
 * Layar kerja Fabrication (Shop, Fill, Field Erection), pola sama dengan
 * Engineering dan QA/QC: kartu project putih + angka ringkas, daftar
 * isometrik dengan progres, lalu daftar joint per ISO dengan filter ISO,
 * Spool, Tahap, dan pagination.
 */
export function FabricationWorkspace({ mode, projects = [], joints = [], drawings = [], user, activeProjectId, onSetActiveProject, onSelectTab, onReload }) {
    const config = FAB_MODES[mode] || FAB_MODES.shop;
    const canEdit = can(user, 'joint.write');
    const masters = useJointMasters();
    const canAdd = canEdit && config.workTypes.length > 0;

    const [view, setView] = useState('iso'); // 'iso' | 'joints'
    const [iso, setIso] = useState('');
    const [isoSearch, setIsoSearch] = useState('');
    const [editing, setEditing] = useState(null);
    const [adding, setAdding] = useState(false);
    const [patches, setPatches] = useState({});
    const [reportBusy, setReportBusy] = useState(false);

    // Ganti menu atau project: kembali ke daftar ISO.
    useEffect(() => {
        setView('iso');
        setIso('');
        setIsoSearch('');
    }, [mode, activeProjectId]);

    // Hasil simpan langsung dipakai; dilepas begitu data server terbaru tiba.
    useEffect(() => {
        setPatches({});
    }, [joints]);

    const project = useMemo(
        () => projects.find((item) => String(item.id) === String(activeProjectId)) || null,
        [projects, activeProjectId]
    );
    const projectDrawings = useMemo(
        () => drawings.filter((drawing) => String(drawing.project_id || '') === String(activeProjectId)),
        [drawings, activeProjectId]
    );
    const projectJoints = useMemo(() => joints
        .filter((joint) => String(joint.project_id || '') === String(activeProjectId))
        .map((joint) => (patches[joint.id] ? { ...joint, ...patches[joint.id] } : joint)), [joints, activeProjectId, patches]);
    const modeJoints = useMemo(() => projectJoints.filter(config.includes), [projectJoints, config]);
    const stats = useMemo(() => fabStats(modeJoints), [modeJoints]);

    const isoLabels = useMemo(() => Object.fromEntries(projectDrawings.map((drawing) => [
        drawingKey(drawing.drawing_no),
        [drawing.line_no, drawing.sheet ? `Sheet ${String(drawing.sheet).replace(/^\s*sheet\s*/i, '')}` : null].filter(Boolean).join(' · ') || drawing.drawing_no,
    ])), [projectDrawings]);

    const isoItems = useMemo(() => {
        const byIso = {};
        modeJoints.forEach((joint) => {
            const key = drawingKey(joint.drawing_no);
            const bucket = byIso[key] || (byIso[key] = emptyFabStats());
            bucket.total += 1;
            bucket[fabStageOf(joint)] += 1;
        });
        // Joint yang nomor isometriknya belum ada di register Engineering tetap tampil
        // (ditandai), supaya tidak ada joint yang hanya bisa dibuka lewat Semua Joint.
        const registered = new Set(projectDrawings.map((drawing) => drawingKey(drawing.drawing_no)));
        const unregistered = [];
        modeJoints.forEach((joint) => {
            const key = drawingKey(joint.drawing_no);
            if (key && !registered.has(key)) {
                registered.add(key);
                unregistered.push({ id: `iso-${key}`, drawing_no: joint.drawing_no, line_no: joint.line_no, sheet: '', unregistered: true });
            }
        });
        const query = isoSearch.trim().toLowerCase();
        return [...projectDrawings, ...unregistered]
            .filter((drawing) => !query || [drawing.drawing_no, drawing.line_no, drawing.title]
                .some((value) => String(value || '').toLowerCase().includes(query)))
            .map((drawing) => ({ drawing, ...(byIso[drawingKey(drawing.drawing_no)] || emptyFabStats()) }));
    }, [modeJoints, projectDrawings, isoSearch]);

    if (!activeProjectId || !project) {
        return (
            <ProjectGuard
                sectionLabel={config.title}
                projects={projects}
                activeProjectId={activeProjectId || ''}
                onSelectProject={onSetActiveProject}
                onOpenProjectList={onSelectTab ? () => onSelectTab('construction_project_list') : undefined}
            />
        );
    }

    const openIso = (drawing) => {
        setIso(drawing ? drawing.drawing_no : '');
        setView('joints');
    };

    /** Laporan project per ISO: Excel yang sama dengan Engineering dan QA/QC, termasuk isian Fabrication. */
    const downloadReport = async () => {
        setReportBusy(true);
        try {
            const { blob, filename } = await api.fetchFile(`/projects/${activeProjectId}/iso-report/excel`, `ISO_Report_${activeProjectId}.xlsx`);
            api.saveBlob(blob, filename);
        } catch (err) {
            notify(err.message || 'Gagal membuat laporan Excel project.');
        } finally {
            setReportBusy(false);
        }
    };

    const reportButton = (
        <button
            type="button"
            className="btn btn-outline-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-2"
            onClick={downloadReport}
            disabled={reportBusy}
            aria-busy={reportBusy}
            title="Unduh laporan ISO project ke Excel (Engineering, QA-QC, dan Fabrication)"
        >
            {reportBusy && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
            {reportBusy ? 'Membuat Excel...' : 'Laporan Project'}
        </button>
    );
    const addButton = canAdd && <QcPrimaryButton onClick={() => setAdding(true)}>+ Tambah Joint</QcPrimaryButton>;

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            <QcEngineeringHeader
                project={project}
                badge={canEdit ? config.badge : `${config.badge} · MODE BACA`}
                onBack={onSelectTab ? () => onSelectTab('construction_project_list') : undefined}
                stats={[
                    { label: 'Joints', value: stats.total },
                    { label: 'Menunggu QC', value: stats.qc },
                    { label: 'Siap Las', value: stats.ready },
                    { label: 'Repair', value: stats.repair },
                    { label: 'Selesai', value: stats.done },
                ]}
            />

            {view === 'iso' ? (
                <>
                    <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                        <QcSearch value={isoSearch} onChange={setIsoSearch} placeholder="Cari nomor drawing, line no, judul..." />
                        <button type="button" className="btn btn-outline-primary btn-sm fw-bold px-3 py-2 text-nowrap" onClick={() => openIso(null)}>
                            Semua Joint
                        </button>
                        {reportButton}
                        {addButton}
                    </div>
                    <FabricationIsoList items={isoItems} onOpen={openIso} />
                </>
            ) : (
                <FabricationJointTable
                    joints={modeJoints}
                    iso={iso}
                    onIsoChange={setIso}
                    isoLabels={isoLabels}
                    showWorkType={mode === 'erection'}
                    canEdit={canEdit}
                    onEdit={setEditing}
                    onBack={() => setView('iso')}
                    emptyText={config.emptyText}
                    renderActions={() => (
                        <>
                            {reportButton}
                            {addButton}
                        </>
                    )}
                />
            )}

            {editing && (
                <JointWorkModal
                    joint={editing}
                    masters={masters}
                    modeTitle={config.title}
                    onClose={() => setEditing(null)}
                    onSaved={(updated) => {
                        if (updated) setPatches((prev) => ({ ...prev, [updated.id]: updated }));
                        setEditing(null);
                        onReload?.();
                    }}
                />
            )}

            {adding && (
                <AddFieldJointModal
                    workTypes={config.workTypes}
                    drawings={projectDrawings}
                    projectJoints={projectJoints}
                    projectId={activeProjectId}
                    initialDrawingNo={view === 'joints' ? iso : ''}
                    onClose={() => setAdding(false)}
                    onSaved={() => {
                        setAdding(false);
                        onReload?.();
                    }}
                />
            )}
        </div>
    );
}
