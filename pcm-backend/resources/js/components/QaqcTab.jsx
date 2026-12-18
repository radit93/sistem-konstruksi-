import React, { useCallback, useState, useMemo } from 'react';
import { api, notify } from '../api';
import { can } from '../auth';
import { QcEngineeringHeader, QcSearch } from './qaqc/QcLayout';
import { ProjectGuard } from './ProjectGuard';
import { QcIsoList } from './qaqc/QcIsoList';
import { QcIsoSheet } from './qaqc/QcIsoSheet';

/**
 * QA-QC Inspection: dua menu sidebar, satu tahap per menu (keputusan user 2026-12-17).
 * - view 'check': Initial Check (Welder Stamp, Welding Type, Welding Method per joint).
 * - view 'test' : Post-Weld Test (Visual, RT, UT, PT, MT, PMI: date & result).
 * Menu lama Status Joint, Log Laporan, Rencana NDT, dan Rekap Welder dihapus atas permintaan user.
 */

/** Urutan tahap joint, sama dengan server (CrudController::JOINT_STATUS_RANK) dan Laporan Project. */
const STATUS_RANK = {
    PLANNED: 0, RECEIVED: 1, ISSUED: 2, FITUP_OK: 3, REPAIR: 3,
    WELDED: 4, VISUAL_OK: 5, NDT_OK: 6, TESTED: 7, REINSTATED: 8,
};

/** Field joint yang dikirim balik lembar QC; ditempel ke daftar joint supaya progres langsung berubah. */
const QC_PATCH_FIELDS = [
    'status', 'joint_type', 'welder', 'welding_process', 'wps', 'fit_date', 'weld_date', 'fitup_qc_status',
    'fitup_qc_note', 'fitup_inspector', 'fitup_inspection_date', 'ndt_required', 'repair_no',
];

export function QaqcTab({
    joints: serverJoints = [],
    drawings = [],
    projects = [],
    user,
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    onReload,
    view = 'check', // 'check' | 'test'
}) {
    const stage = view === 'test' ? 'test' : 'check';
    const [search, setSearch] = useState('');
    const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId || '');
    const [qcSheet, setQcSheet] = useState(null); // { drawing } lembar QC isometrik yang terbuka
    const [isoReportBusy, setIsoReportBusy] = useState(false);
    const activeProject = (projects || []).find(p => String(p.id) === String(selectedProjectId));
    const canEdit = can(user, 'inspection.write');

    React.useEffect(() => {
        setSelectedProjectId(activeProjectId || '');
    }, [activeProjectId]);

    const drawingProjectOf = useMemo(() => {
        const map = {};
        (drawings || []).forEach(d => {
            // Nomor drawing bisa sama di proyek lain; utamakan milik proyek terpilih.
            if (d.drawing_no && (!map[d.drawing_no] || String(d.project_id) === String(selectedProjectId))) {
                map[d.drawing_no] = d.project_id;
            }
        });
        return map;
    }, [drawings, selectedProjectId]);

    const jointInProject = useCallback((joint) => {
        const owner = joint.project_id || drawingProjectOf[joint.drawing_no];
        return String(owner || '') === String(selectedProjectId);
    }, [drawingProjectOf, selectedProjectId]);

    /* Hasil simpan lembar QC langsung dipakai (progress bar, kartu atas) tanpa menunggu
       muat ulang data lengkap. Patch dilepas begitu data server sudah sama. */
    const [jointPatches, setJointPatches] = useState({});
    React.useEffect(() => {
        setJointPatches((prev) => {
            const ids = Object.keys(prev);
            if (ids.length === 0) return prev;
            const byId = new Map((serverJoints || []).map((j) => [String(j.id), j]));
            const next = {};
            ids.forEach((id) => {
                const server = byId.get(id);
                const same = server && QC_PATCH_FIELDS.every((f) => String(server[f] ?? '') === String(prev[id][f] ?? ''));
                if (!same) next[id] = prev[id];
            });
            return Object.keys(next).length === ids.length ? prev : next;
        });
    }, [serverJoints]);
    const joints = useMemo(() => {
        if (Object.keys(jointPatches).length === 0) return serverJoints || [];
        return (serverJoints || []).map((j) => (jointPatches[j.id] ? { ...j, ...jointPatches[j.id] } : j));
    }, [serverJoints, jointPatches]);
    const applyQcRows = (rows) => {
        if (!Array.isArray(rows) || rows.length === 0) return;
        setJointPatches((prev) => {
            const next = { ...prev };
            rows.forEach((row) => {
                next[row.joint_id] = Object.fromEntries(QC_PATCH_FIELDS.map((f) => [f, row[f] ?? null]));
            });
            return next;
        });
    };

    const projectJoints = useMemo(() => (joints || []).filter(jointInProject), [joints, jointInProject]);
    const projectDrawings = useMemo(
        () => (drawings || []).filter(d => String(d.project_id) === String(selectedProjectId)),
        [drawings, selectedProjectId],
    );

    // Urutan isometrik sama dengan tabel Isometric Drawing Engineering; search hanya menyaring.
    const isoDrawings = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return projectDrawings;
        return projectDrawings.filter(d => (d.drawing_no || '').toLowerCase().includes(q)
            || (d.line_no || '').toLowerCase().includes(q)
            || (d.title || '').toLowerCase().includes(q));
    }, [projectDrawings, search]);

    // Aturan hitung sama dengan Engineering dan Laporan Project (ProjectIsoReport): hanya joint
    // yang isometriknya ada di project, status dibandingkan menurut urutan tahap.
    const qcStats = useMemo(() => {
        const isoNos = new Set(projectDrawings.map(d => String(d.drawing_no || '').toLowerCase()));
        const withIso = projectJoints.filter(j => isoNos.has(String(j.drawing_no || '').toLowerCase()));
        const reached = (status) => withIso.filter(j => (STATUS_RANK[(j.status || '').toUpperCase()] ?? 0) >= STATUS_RANK[status]).length;
        return {
            drawings: projectDrawings.length,
            joints: withIso.length,
            visualOk: reached('VISUAL_OK'),
            ndtOk: reached('NDT_OK'),
            // Joint yang pernah di-repair (punya nomor repair), termasuk yang sudah dilas ulang.
            repair: withIso.filter(j => j.repair_no).length,
        };
    }, [projectJoints, projectDrawings]);

    /** Laporan project per ISO (Excel yang sama dengan tombol di Engineering), berisi data Engineering sampai QC. */
    const downloadIsoReport = async () => {
        setIsoReportBusy(true);
        try {
            const { blob, filename } = await api.fetchFile(`/projects/${selectedProjectId}/iso-report/excel`, `ISO_Report_${selectedProjectId}.xlsx`);
            api.saveBlob(blob, filename);
        } catch (err) {
            notify(err.message || 'Gagal membuat laporan Excel project.');
        } finally {
            setIsoReportBusy(false);
        }
    };

    // Sama dengan Engineering: data QC hanya tampil setelah project dipilih.
    if (!selectedProjectId || !activeProject) {
        return (
            <ProjectGuard
                sectionLabel="QA-QC Inspection"
                projects={projects}
                activeProjectId={selectedProjectId || ''}
                onSelectProject={(id) => { if (onSetActiveProject) onSetActiveProject(id); }}
                onOpenProjectList={onSelectTab ? () => onSelectTab('qaqc_project_list') : undefined}
            />
        );
    }

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            {/* Kartu project putih + kotak angka, sama dengan header Isometric Drawing Engineering */}
            <QcEngineeringHeader
                project={activeProject}
                badge={canEdit ? 'QA-QC' : 'QA-QC · MODE BACA'}
                onBack={onSelectTab ? () => onSelectTab('qaqc_project_list') : undefined}
                stats={[
                    { label: 'Drawing', value: qcStats.drawings },
                    { label: 'Joints', value: qcStats.joints },
                    { label: 'Visual OK', value: qcStats.visualOk },
                    { label: 'NDT OK', value: qcStats.ndtOk },
                    { label: 'Repair', value: qcStats.repair },
                ]}
            />

            <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                <QcSearch value={search} onChange={setSearch} placeholder="Cari nomor drawing, line no, judul..." />
                <button
                    type="button"
                    className="btn btn-outline-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-2"
                    onClick={downloadIsoReport}
                    disabled={isoReportBusy}
                    aria-busy={isoReportBusy}
                    title="Unduh laporan ISO project ke Excel (Engineering sampai QA-QC)"
                >
                    {isoReportBusy && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
                    {isoReportBusy ? 'Membuat Excel...' : 'Laporan Project'}
                </button>
            </div>

            <QcIsoList
                drawings={isoDrawings}
                joints={projectJoints}
                stage={stage}
                onOpen={(drawing) => setQcSheet({ drawing })}
            />
            {qcSheet && (
                <QcIsoSheet
                    drawing={qcSheet.drawing}
                    stage={stage}
                    canEdit={canEdit}
                    user={user}
                    onClose={() => setQcSheet(null)}
                    onSaved={(rows) => {
                        applyQcRows(rows);
                        if (onReload) onReload();
                    }}
                />
            )}
        </div>
    );
}
