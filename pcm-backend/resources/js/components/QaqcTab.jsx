import React, { useCallback, useState, useMemo } from 'react';
import { api, notify } from '../api';
import { can } from '../auth';
import { localDate } from '../dates';
import { PcmSelect } from './SearchSelect';
import { QcProjectHeader, QcSearch } from './qaqc/QcLayout';
import { QcWorkQueue, qcQueueOf } from './qaqc/QcWorkQueue';
import { QcWelderSummary } from './qaqc/QcWelderSummary';
import { QcNdtPlan } from './qaqc/QcNdtPlan';
import { QcIsoList, qcStageOf } from './qaqc/QcIsoList';
import { QcIsoSheet } from './qaqc/QcIsoSheet';
import {
    HAZARD_CATEGORIES, HAZARD_SEVERITIES, HseModal, submitHseForm, today as hseToday,
} from './hse/HseShared';
import { ActionGroup, EditAction } from './ActionIcons';

/* --------------------------------------------------------------------------
 * Helpers & Formatters
 * ----------------------------------------------------------------------- */
const today = () => localDate();

const specLabel = (j) => [j.spec_a || j.spec_b, j.size_in ? `${j.size_in}\"` : ''].filter(Boolean).join(' ') || '-';

/** Nama joint sama dengan Engineering: "SP-01 J-03". */
const jointNo = (j) => (j.seq != null ? `J-${String(j.seq).padStart(2, '0')}` : `#${j.id}`);
const jointLabel = (j) => [j.spool_no, jointNo(j)].filter(Boolean).join(' ');

const statusChip = (status) => ({
    PLANNED: 'pcm-chip--neutral',
    RECEIVED: 'pcm-chip--neutral',
    ISSUED: 'pcm-chip--neutral',
    FITUP_OK: 'pcm-chip--warning',
    WELDED: 'pcm-chip--primary',
    VISUAL_OK: 'pcm-chip--primary',
    NDT_OK: 'pcm-chip--success',
    REPAIR: 'pcm-chip--warning',
    TESTED: 'pcm-chip--dark',
}[status] || 'pcm-chip--neutral');

/* --------------------------------------------------------------------------
 * Inline SVG Icons (Acorn/Heroicon standard)
 * ----------------------------------------------------------------------- */
const SVG_PROPS = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false'
};

function IconCheck({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <polyline points="20 6 9 17 4 12" />
        </svg>
    );
}

function IconEye({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
        </svg>
    );
}

function IconEdit({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
        </svg>
    );
}

function IconFileText({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
            <polyline points="10 9 9 9 8 9" />
        </svg>
    );
}

function IconList({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="21" y2="18" />
            <line x1="3" y1="6" x2="3.01" y2="6" />
            <line x1="3" y1="12" x2="3.01" y2="12" />
            <line x1="3" y1="18" x2="3.01" y2="18" />
        </svg>
    );
}

function IconAlert({ className = '' }) {
    return (
        <svg className={`pcm-i ${className}`} style={{ width: '1rem', height: '1rem' }} {...SVG_PROPS}>
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
    );
}

/* Field data Fabrication yang ditampilkan read-only di detail joint QA/QC. */
const FAB_SECTIONS = [
    {
        title: 'Fit-up',
        fields: [
            ['fit_date', 'Tanggal fit-up', 'date'],
            ['fitup_alignment', 'Alignment'],
            ['fitup_root_gap', 'Root gap'],
            ['fitup_bevel', 'Bevel'],
            ['fitup_hi_low', 'Hi-low'],
            ['fitup_tack_weld', 'Tack weld'],
            ['fitup_inspector', 'Inspector fit-up'],
            ['fitup_inspection_date', 'Tanggal cek fit-up', 'date'],
        ],
    },
    {
        title: 'Pengelasan',
        fields: [
            ['weld_date', 'Tanggal las', 'date'],
            ['welder', 'Welder'],
            ['wps', 'WPS'],
            ['welding_process', 'Proses las'],
            ['filler_material', 'Filler'],
            ['preheat', 'Preheat'],
            ['interpass_temperature', 'Interpass'],
            ['shop_field', 'Lokasi'],
        ],
    },
    {
        title: 'Repair',
        fields: [
            ['repair_no', 'No repair'],
            ['repair_defect', 'Defect'],
            ['repair_method', 'Metode repair'],
            ['repair_welder', 'Welder repair'],
            ['repair_date', 'Tanggal repair', 'date'],
            ['repair_status', 'Status repair'],
        ],
    },
];

const fabValue = (joint, key, format) => {
    const value = joint?.[key];
    if (value === null || value === undefined || String(value).trim() === '') return '-';
    return format === 'date' ? String(value).slice(0, 10) : String(value);
};

const NDT_REASON_LABEL = {
    RANDOM: 'Sampel acak',
    PENALTY_1: 'Penalti 1',
    PENALTY_2: 'Penalti 2',
    FULL_LOT: 'Seluruh lot',
};

/** Kolom NDT: wajib atau tidak, dan alasan pemilihan sampel (D-8). */
function NdtCell({ joint }) {
    // Info NDT baru relevan setelah joint dilas.
    if (!['WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR', 'TESTED'].includes((joint.status || '').toUpperCase())) {
        return null;
    }
    if ((joint.joint_type || '').toUpperCase() === 'BOLTED') {
        return <span className="small text-muted">Tanpa NDT</span>;
    }
    const percent = Number(joint.ndt_percent ?? 100);
    if (joint.ndt_required === false) {
        return (
            <div>
                <span className="pcm-chip pcm-chip--neutral">Bukan sampel</span>
                <div className="pcm-cell-sub small text-muted">Line {percent}%</div>
            </div>
        );
    }
    const reason = joint.ndt_selected ? NDT_REASON_LABEL[joint.ndt_reason] : null;
    return (
        <div>
            <span className={`pcm-chip ${joint.ndt_reason && joint.ndt_reason !== 'RANDOM' ? 'pcm-chip--danger' : 'pcm-chip--warning'}`}>
                Wajib NDT
            </span>
            <div className="pcm-cell-sub small text-muted">
                {percent >= 100 ? 'Line 100%' : (reason || 'Sudah diperiksa')}
            </div>
        </div>
    );
}

export function QaqcTab({
    joints = [],
    inspections = [],
    drawings = [],
    projects = [],
    user,
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    onReload
}) {
    const [search, setSearch] = useState('');
    const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId || '');
    const [selectedDrawingNo, setSelectedDrawingNo] = useState('');
    const [subTab, setSubTab] = useState('iso'); // 'iso' | 'joints' | 'reports' | 'ndt' | 'welders'
    const [qcSheet, setQcSheet] = useState(null); // { drawing, tab } lembar QC isometrik yang terbuka
    const [queueFilter, setQueueFilter] = useState(''); // '' | 'vt' | 'ndt' | 'repair' | 'clear'
    const [sampleBusyId, setSampleBusyId] = useState(null);
    const activeProject = (projects || []).find(p => String(p.id) === String(selectedProjectId));

    // Sinkronkan selectedProjectId jika prop activeProjectId berubah
    React.useEffect(() => {
        if (activeProjectId) {
            setSelectedProjectId(activeProjectId);
        }
    }, [activeProjectId]);

    // Modals
    const [showInspectModal, setShowInspectModal] = useState(false);
    const [showEditReportModal, setShowEditReportModal] = useState(false);
    const [showDetailJointModal, setShowDetailJointModal] = useState(false);
    const [showDetailReportModal, setShowDetailReportModal] = useState(false);

    // Active Objects
    const [activeJoint, setActiveJoint] = useState(null);
    const [activeReport, setActiveReport] = useState(null);

    // Form states
    const [formData, setFormData] = useState({
        kind: 'VISUAL',
        result: 'PASS',
        defect_type: 'NONE',
        inspector: user?.name || '',
        insp_date: today(),
        remarks: '',
        repair_cycle: { cycle: '', date: '', result: '' }
    });

    const [editFormData, setEditFormData] = useState({
        inspector: '',
        insp_date: today(),
        defect_type: 'NONE',
        remarks: '',
        repair_cycle: { cycle: '', date: '', result: '' }
    });

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const canEdit = can(user, 'inspection.write');

    /* Jalur pintas QA/QC → HSE: temuan inspeksi bisa dikirim sebagai hazard.
       Yang disimpan tetap satu baris hazard HSE; data QC tidak diduplikasi. */
    const canReportHazard = can(user, 'hse.hazard.report') || can(user, 'hse.write');
    const [hseFinding, setHseFinding] = useState(null);
    const [hseForm, setHseForm] = useState({
        found_date: hseToday(),
        location: '',
        category: 'UNSAFE_CONDITION',
        severity: 'MEDIUM',
        description: '',
        due_date: '',
    });
    const [hsePhoto, setHsePhoto] = useState(null);
    const [hseBusy, setHseBusy] = useState(false);
    const [hseError, setHseError] = useState('');
    const [hseCreated, setHseCreated] = useState(null);

    // Drawing lookup helper
    const drawingLookup = useMemo(() => {
        const map = {};
        (drawings || []).forEach(d => {
            // Nomor drawing bisa sama di proyek lain; utamakan milik proyek terpilih.
            if (d.drawing_no && (!map[d.drawing_no] || String(d.project_id) === String(selectedProjectId))) {
                map[d.drawing_no] = d;
            }
        });
        return map;
    }, [drawings, selectedProjectId]);

    const jointInProject = useCallback((joint) => {
        const owner = joint.project_id || drawingLookup[joint.drawing_no]?.project_id;
        return String(owner || '') === String(selectedProjectId);
    }, [drawingLookup, selectedProjectId]);

    // Active drawing object
    const currentDrawing = selectedDrawingNo ? drawingLookup[selectedDrawingNo] : null;

    // Filtered options for Drawing dropdown
    const drawingOptions = useMemo(() => {
        let list = drawings || [];
        if (selectedProjectId) {
            list = list.filter(d => String(d.project_id) === String(selectedProjectId));
        }
        return list.map(d => ({
            value: d.drawing_no,
            label: `${d.drawing_no}${d.sheet ? ` (${d.sheet})` : ''} - ${d.line_no || 'No Line'}`
        }));
    }, [drawings, selectedProjectId]);

    // Joint dalam project dan isometric terpilih (dasar antrian dan rekap welder).
    const scopedJoints = useMemo(() => (joints || []).filter(j => {
        if (selectedProjectId && !jointInProject(j)) {
            return false;
        }
        return !selectedDrawingNo || (j.drawing_no || '').toLowerCase() === selectedDrawingNo.toLowerCase();
    }), [joints, selectedProjectId, selectedDrawingNo, jointInProject]);

    // Isometrik untuk daftar Pemeriksaan per ISO (ikut filter project & isometric).
    const isoDrawings = useMemo(() => (drawings || []).filter(d => (!selectedProjectId || String(d.project_id) === String(selectedProjectId))
        && (!selectedDrawingNo || (d.drawing_no || '').toLowerCase() === selectedDrawingNo.toLowerCase())), [drawings, selectedProjectId, selectedDrawingNo]);
    const qcTodo = useMemo(() => scopedJoints.filter(j => ['pre', 'post'].includes(qcStageOf(j))).length, [scopedJoints]);

    const scopedInspections = useMemo(() => {
        const ids = new Set(scopedJoints.map(j => j.id));
        return (inspections || []).filter(r => ids.has(r.joint_id));
    }, [inspections, scopedJoints]);

    // Filter Joints
    const filteredJoints = useMemo(() => {
        return scopedJoints.filter(j => {
            // Antrian inspeksi yang dipilih
            if (queueFilter && qcQueueOf(j) !== queueFilter) {
                return false;
            }
            // Text search
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return (j.spool_no || '').toLowerCase().includes(q) ||
                String(j.seq || '').includes(q) ||
                jointLabel(j).toLowerCase().includes(q) ||
                (j.drawing_no || '').toLowerCase().includes(q) ||
                (j.line_no || '').toLowerCase().includes(q) ||
                (j.welder || '').toLowerCase().includes(q);
        });
    }, [scopedJoints, queueFilter, search]);

    // Filter Inspection Reports
    const filteredReports = useMemo(() => {
        return (inspections || []).filter(r => {
            const joint = (joints || []).find(j => j.id === r.joint_id);

            // Project filter
            if (selectedProjectId && joint && !jointInProject(joint)) {
                return false;
            }
            // Isometric filter
            if (selectedDrawingNo && joint && (joint.drawing_no || '').toLowerCase() !== selectedDrawingNo.toLowerCase()) {
                return false;
            }
            // Text search
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return (r.report_no || '').toLowerCase().includes(q) ||
                (r.inspector || '').toLowerCase().includes(q) ||
                (r.kind || '').toLowerCase().includes(q) ||
                (r.remarks || '').toLowerCase().includes(q) ||
                (joint?.spool_no || '').toLowerCase().includes(q) ||
                (joint?.drawing_no || '').toLowerCase().includes(q);
        });
    }, [inspections, joints, selectedProjectId, selectedDrawingNo, search, jointInProject]);

    // Angka ringkas di kartu project: hanya joint dan laporan project terpilih
    // (sebelumnya menghitung semua project, E-09).
    const qcStats = useMemo(() => {
        const scopedJoints = (joints || []).filter(j => !selectedProjectId || jointInProject(j));
        const scopedIds = new Set(scopedJoints.map(j => j.id));
        const reports = (inspections || []).filter(r => !selectedProjectId || scopedIds.has(r.joint_id)).length;
        const count = (statuses) => scopedJoints.filter(j => statuses.includes((j.status || '').toUpperCase())).length;
        const repair = count(['REPAIR']);

        return {
            reports,
            visualOk: count(['VISUAL_OK', 'NDT_OK', 'TESTED']),
            ndtOk: count(['NDT_OK', 'TESTED']),
            repair,
            repairRate: scopedJoints.length ? `${((repair / scopedJoints.length) * 100).toFixed(1)}%` : '-',
        };
    }, [joints, inspections, selectedProjectId, jointInProject]);

    // Handlers
    // Nomor laporan bersifat pratinjau; nomor final dibuat server saat simpan.
    const reportPreview = (joint, kind) => {
        if (!joint) return '';
        // Sama dengan server: project milik joint, job_no lalu code (E-12).
        const projectId = joint.project_id || selectedProjectId;
        const project = (projects || []).find(p => String(p.id) === String(projectId));
        const jobCode = String(project?.job_no || project?.code || 'PROJECT').replace(/[^A-Za-z0-9-]/g, '').toUpperCase() || 'PROJECT';
        const isoClean = (joint.drawing_no || 'ISO').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const seqPad = String(joint.seq || 1).padStart(2, '0');
        const kindCode = kind === 'VISUAL' ? 'VT' : kind;
        const count = (inspections || []).filter(
            i => String(i.joint_id) === String(joint.id) && i.kind === kind
        ).length + 1;

        return `QC-${jobCode}-${isoClean}-J${seqPad}-${kindCode}-${String(count).padStart(2, '0')}`;
    };

    /* Aturan yang sama dengan server: visual setelah sambungan selesai
       dikerjakan, NDT setelah visual lulus. */
    const isBoltedJoint = (j) => (j?.joint_type || '').toUpperCase() === 'BOLTED';
    const canInspectNdt = (j) => ['VISUAL_OK', 'NDT_OK'].includes((j?.status || '').toUpperCase());
    const canInspect = (j) => canInspectNdt(j)
        || (j?.status || '').toUpperCase() === (isBoltedJoint(j) ? 'FITUP_OK' : 'WELDED');

    const handleOpenInspect = (j) => {
        setActiveJoint(j);

        setFormData({
            kind: canInspectNdt(j) && !isBoltedJoint(j) ? 'RT' : 'VISUAL',
            result: 'PASS',
            defect_type: 'NONE',
            inspector: user?.name || '',
            insp_date: today(),
            remarks: '',
            repair_cycle: { cycle: '', date: '', result: '' }
        });
        setError('');
        setShowInspectModal(true);
    };

    const handleSaveInspection = async (e) => {
        e.preventDefault();
        if (!activeJoint) return;
        setError('');
        setLoading(true);
        try {
            await api.post('/inspections', {
                joint_id: activeJoint.id,
                ...formData
            });
            setShowInspectModal(false);
            setActiveJoint(null);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan hasil inspeksi');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenEditReport = (r) => {
        setActiveReport(r);
        setEditFormData({
            inspector: r.inspector || '',
            insp_date: r.insp_date || today(),
            defect_type: r.defect_type || 'NONE',
            remarks: r.remarks || '',
            repair_cycle: r.repair_cycle || { cycle: '', date: '', result: '' }
        });
        setError('');
        setShowEditReportModal(true);
    };

    const handleSaveEditReport = async (e) => {
        e.preventDefault();
        if (!activeReport) return;
        setError('');
        setLoading(true);
        try {
            await api.put(`/inspections/${activeReport.id}`, {
                ...editFormData
            });
            setShowEditReportModal(false);
            setActiveReport(null);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal memperbarui laporan inspeksi');
        } finally {
            setLoading(false);
        }
    };

    /* D-8: QC memilih/membatalkan joint sebagai sampel NDT. Hanya untuk line
       di bawah 100%; aturan target per welder dijaga server. */
    const canToggleSample = (j) => canEdit
        && !isBoltedJoint(j)
        && Number(j?.ndt_percent ?? 100) < 100
        // Joint yang sudah punya laporan NDT otomatis sampel; tidak perlu tombol.
        && (j?.ndt_selected || j?.ndt_required === false)
        && ['WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR'].includes((j?.status || '').toUpperCase());

    const handleToggleSample = async (j) => {
        setSampleBusyId(j.id);
        try {
            const res = await api.put(`/qc/ndt-selection/${j.id}`, { selected: !j.ndt_selected });
            notify(res.ndt_selected
                ? `${jointLabel(j)} dipilih sebagai sampel NDT.`
                : `${jointLabel(j)} dibatalkan dari sampel NDT.`);
            if (onReload) onReload();
        } catch (err) {
            notify(err.message || 'Gagal mengubah sampel NDT.');
        } finally {
            setSampleBusyId(null);
        }
    };

    const handleOpenDetailJoint = (j) => {
        setActiveJoint(j);
        setShowDetailJointModal(true);
    };

    const handleOpenDetailReport = (r) => {
        setActiveReport(r);
        setShowDetailReportModal(true);
    };

    const closeHseModal = () => {
        setHseFinding(null);
        setHsePhoto(null);
        setHseError('');
        setHseCreated(null);
    };

    const hseProjectId = () => {
        if (selectedProjectId) return selectedProjectId;
        const joint = hseFinding?.joint;
        const drawingProject = joint ? (joint.project_id || drawingLookup[joint.drawing_no]?.project_id) : null;
        return drawingProject || activeProjectId || '';
    };

    /* Buka form hazard dengan lokasi/uraian yang sudah terisi dari laporan QC.
       Petugas QA/QC cukup meninjau lalu mengirim; status tetap OPEN dan
       verifikasi/penutupan tetap di tangan HSE. */
    const handleOpenHseReport = (r) => {
        const joint = (joints || []).find((j) => j.id === r.joint_id) || null;
        const place = [joint?.line_no, joint?.drawing_no].filter(Boolean).join(' - ');
        const defect = r.defect_type && r.defect_type !== 'NONE'
            ? `defect ${r.defect_type}`
            : `hasil inspeksi ${r.kind || 'QC'} ${r.result || ''}`.trim();

        setHseFinding({ report: r, joint });
        setHseForm({
            found_date: hseToday(),
            location: place || joint?.spool_no || 'Area QA/QC',
            category: 'UNSAFE_CONDITION',
            severity: r.result === 'FAIL' ? 'HIGH' : 'MEDIUM',
            description: `Temuan QC ${r.report_no || ''}: ${defect}${r.remarks ? ` - ${r.remarks}` : ''}`,
            due_date: '',
        });
        setHsePhoto(null);
        setHseError('');
        setHseCreated(null);
    };

    const handleSubmitHseReport = async (event) => {
        event.preventDefault();
        if (!hseFinding) return;

        const projectId = hseProjectId();
        if (!projectId) {
            setHseError('Project belum dipilih. Pilih project dulu di layar QA/QC.');
            return;
        }

        setHseBusy(true);
        setHseError('');

        try {
            const payload = { ...hseForm, project_id: projectId };
            if (!payload.due_date) delete payload.due_date;

            const created = await submitHseForm(
                '/hse-hazards',
                payload,
                { photo_before_file: hsePhoto }
            );
            setHseCreated(created);
            if (onReload) onReload();
        } catch (err) {
            setHseError(err.message || 'Gagal mengirim laporan hazard ke HSE.');
        } finally {
            setHseBusy(false);
        }
    };

    const handleOpenHseMenu = () => {
        const projectId = hseProjectId();
        if (projectId && onSetActiveProject) onSetActiveProject(projectId);
        closeHseModal();
        if (onSelectTab) onSelectTab('hse_hazard');
    };

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            {/* Kartu konteks project + angka ringkas (pola Engineering / Welding Map) */}
            <QcProjectHeader
                project={activeProject}
                emptyProjectLabel="Semua project"
                title="QA-QC Inspection"
                subtitle="Pemeriksaan sebelum las, visual (VT), NDT (RT, MT, PT, UT), PMI, dan repair"
                readOnly={!canEdit}
                stats={[
                    { label: 'Laporan QC', value: qcStats.reports },
                    { label: 'Visual OK', value: qcStats.visualOk },
                    { label: 'NDT OK', value: qcStats.ndtOk },
                    { label: 'Repair', value: `${qcStats.repair} / ${qcStats.repairRate}`, mono: true },
                ]}
            />

            {/* Toolbar: cari, project, isometric */}
            <div className="pcm-toolbar pcm-qc-toolbar mb-3">
                <QcSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Cari spool, no joint, welder, no laporan, inspector..."
                />
                <PcmSelect
                    value={selectedProjectId}
                    ariaLabel="Filter project"
                    menuAlign="right"
                    onChange={(e) => {
                        const val = e.target.value;
                        setSelectedProjectId(val);
                        setSelectedDrawingNo('');
                        if (onSetActiveProject) {
                            onSetActiveProject(val);
                        }
                    }}
                >
                    <option value="">Semua project</option>
                    {(projects || []).map(p => (
                        <option key={p.id} value={String(p.id)}>
                            Job {p.job_no || p.code || p.id} - {p.name}
                        </option>
                    ))}
                </PcmSelect>
                <PcmSelect
                    value={selectedDrawingNo}
                    ariaLabel="Filter isometric drawing"
                    menuAlign="right"
                    onChange={(e) => setSelectedDrawingNo(e.target.value)}
                >
                    <option value="">Semua isometric</option>
                    {drawingOptions.map(d => (
                        <option key={d.value} value={d.value}>{d.label}</option>
                    ))}
                </PcmSelect>
            </div>

            {/* Konteks isometric yang sedang difilter */}
            {currentDrawing && (
                <div className="bg-white border rounded px-3 py-2 mb-3 d-flex align-items-center justify-content-between flex-wrap gap-2 small text-muted">
                    <div>
                        <span className="fw-bold me-2" style={{ color: 'var(--pcm-ink)' }}>Isometric:</span>
                        <span className="pcm-code fw-bold me-2" style={{ color: 'var(--pcm-primary)' }}>{currentDrawing.drawing_no}</span>
                        <span className="me-2">&bull; {currentDrawing.sheet || 'Sheet 1 of 1'}</span>
                        <span className="me-2">&bull; Rev {currentDrawing.rev ?? '0'}</span>
                        <span>&bull; Line: <strong>{currentDrawing.line_no || '-'}</strong> ({currentDrawing.line_service || 'Standard'})</span>
                    </div>
                    <div className="d-flex gap-2">
                        {/* Dihitung dari joint nyata isometrik ini, bukan angka rencana drawing. */}
                        <span className="pcm-chip pcm-chip--neutral pcm-code">{scopedJoints.length} joint</span>
                        <span className="pcm-chip pcm-chip--neutral pcm-code">{Math.round(scopedJoints.reduce((sum, j) => sum + (Number(j.size_in) || 0), 0) * 100) / 100} dia-inch</span>
                    </div>
                </div>
            )}

            {/* Antrian inspeksi (di tab Pemeriksaan per ISO antriannya sudah tampil per isometrik) */}
            {subTab !== 'iso' && (
                <QcWorkQueue
                    joints={scopedJoints}
                    active={queueFilter}
                    onSelect={(key) => {
                        setQueueFilter(key);
                        if (key) setSubTab('joints');
                    }}
                />
            )}

            {/* Sub-tab Navigation: Joints, Log Laporan, Rencana NDT, Rekap Welder */}
            <div className="d-flex align-items-center justify-content-between mb-3 flex-wrap gap-2">
                <div className="d-flex flex-wrap gap-2" role="group">
                    <button
                        type="button"
                        onClick={() => setSubTab('iso')}
                        className={`btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5 ${
                            subTab === 'iso' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                    >
                        <IconCheck />
                        <span>Pemeriksaan per ISO ({qcTodo})</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('joints')}
                        className={`btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5 ${
                            subTab === 'joints' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                    >
                        <IconList />
                        <span>Daftar Joint &amp; Status QC ({filteredJoints.length})</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('reports')}
                        className={`btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5 ${
                            subTab === 'reports' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                    >
                        <IconFileText />
                        <span>Log Laporan Inspeksi (LPG) ({filteredReports.length})</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('ndt')}
                        className={`btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5 ${
                            subTab === 'ndt' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                    >
                        <IconCheck />
                        <span>Rencana NDT</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('welders')}
                        className={`btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5 ${
                            subTab === 'welders' ? 'btn-primary' : 'btn-outline-secondary'
                        }`}
                    >
                        <IconAlert />
                        <span>Rekap Welder</span>
                    </button>
                </div>
                <div className="text-muted small">
                    {subTab === 'joints' && `Menampilkan ${filteredJoints.length} joint terdaftar`}
                    {subTab === 'iso' && 'Pilih isometrik, lalu periksa joint sebelum dan sesudah las'}
                    {subTab === 'reports' && `Menampilkan ${filteredReports.length} laporan QC resmi`}
                    {subTab === 'ndt' && 'Persen NDT per line dan sampel per welder'}
                    {subTab === 'welders' && 'Kinerja welder pada project dan isometric terpilih'}
                </div>
            </div>

            {/* Tab 1: Joint Traceability Table */}
            {subTab === 'joints' && (
                <div className="pcm-card">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th scope="col" className="text-center" style={{ width: '90px' }}>
                                        <span className="pcm-th-title">No Joint</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '130px' }}>
                                        <span className="pcm-th-title">Spool &amp; Tipe</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '155px' }}>
                                        <span className="pcm-th-title">Isometric &amp; Line</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '150px' }}>
                                        <span className="pcm-th-title">Spec &amp; Size</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ width: '110px' }}>
                                        <span className="pcm-th-title">Welder / Loc</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ width: '130px' }}>
                                        <span className="pcm-th-title">Status QC</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ minWidth: '170px' }}>
                                        <span className="pcm-th-title">Aksi</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredJoints.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="text-center py-5 text-muted">
                                            <div className="py-3">
                                                <IconFileText className="text-muted mb-2" />
                                                <p className="mb-1 fw-bold text-dark">Tidak ada data joint</p>
                                                <small className="text-muted">Coba ubah filter Project atau kata kunci pencarian.</small>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    filteredJoints.map(j => (
                                        <tr key={j.id}>
                                            <td className="text-center font-monospace">
                                                <div className="pcm-code fw-bolder text-primary" style={{ fontSize: '0.875rem' }}>
                                                    {jointNo(j)}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="pcm-code fw-bold text-dark" style={{ fontSize: '0.8125rem' }}>
                                                    {j.spool_no || '-'}
                                                </div>
                                                <div className="pcm-cell-sub small text-muted">
                                                    {j.joint_type || 'Butt Weld'}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="pcm-code fw-bold text-dark" style={{ fontSize: '0.8125rem' }}>
                                                    {j.drawing_no || '-'}
                                                </div>
                                                <div className="pcm-cell-sub small text-muted">
                                                    {j.line_no || 'Line unassigned'}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-dark" style={{ fontSize: '0.8125rem' }}>
                                                    {specLabel(j)}
                                                </div>
                                                {j.wps && (
                                                    <div className="pcm-cell-sub small text-muted">
                                                        WPS: {j.wps}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="text-center">
                                                <div className="pcm-code fw-bold text-dark" style={{ fontSize: '0.8125rem' }}>
                                                    {j.welder || '-'}
                                                </div>
                                                <span className={`pcm-chip ${(j.shop_field || '').toLowerCase() === 'shop' ? 'pcm-chip--neutral' : 'pcm-chip--warning'}`}>
                                                    {(j.shop_field || 'SHOP').toUpperCase()}
                                                </span>
                                            </td>
                                            <td className="text-center">
                                                <span className={`pcm-chip ${statusChip(j.status)}`}>
                                                    {j.status || 'PLANNED'}
                                                </span>
                                                <div className="mt-1">
                                                    <NdtCell joint={j} />
                                                </div>
                                                {canToggleSample(j) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleToggleSample(j)}
                                                        className="btn btn-link btn-sm p-0 small"
                                                        disabled={sampleBusyId === j.id}
                                                        title={j.ndt_selected
                                                            ? 'Batalkan joint ini dari sampel NDT'
                                                            : 'Jadikan joint ini sampel NDT'}
                                                    >
                                                        {j.ndt_selected ? 'Batal sampel' : 'Jadikan sampel'}
                                                    </button>
                                                )}
                                            </td>
                                            <td className="text-end text-nowrap">
                                                <div className="d-inline-flex gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenDetailJoint(j)}
                                                        className="btn btn-outline-secondary btn-sm px-2.5 py-1"
                                                        title="Lihat spesifikasi lengkap &amp; riwayat inspeksi"
                                                    >
                                                        <IconEye className="me-1" />
                                                        <span>Detail</span>
                                                    </button>
                                                    {canEdit && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenInspect(j)}
                                                            className="btn btn-primary btn-sm px-2.5 py-1 fw-bold"
                                                            disabled={!canInspect(j)}
                                                            title={canInspect(j)
                                                                ? 'Catat hasil inspeksi Visual atau NDT'
                                                                : `Belum bisa diinspeksi (status ${j.status || 'PLANNED'})`}
                                                        >
                                                            <IconCheck className="me-1" />
                                                            <span>Catat QC</span>
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Pemeriksaan per ISO: QC sebelum las dan sesudah las (keputusan user 2026-12-15) */}
            {subTab === 'iso' && (
                <QcIsoList
                    drawings={isoDrawings}
                    joints={scopedJoints}
                    onOpen={(drawing, tab) => setQcSheet({ drawing, tab })}
                />
            )}
            {qcSheet && (
                <QcIsoSheet
                    drawing={qcSheet.drawing}
                    initialTab={qcSheet.tab}
                    canEdit={canEdit}
                    onClose={() => setQcSheet(null)}
                    onSaved={onReload}
                />
            )}

            {/* Tab 3: Rencana NDT (D-8) */}
            {subTab === 'ndt' && (
                <QcNdtPlan projectId={selectedProjectId} canEdit={canEdit} onChanged={onReload} />
            )}

            {/* Tab 4: Rekap Welder */}
            {subTab === 'welders' && (
                <QcWelderSummary joints={scopedJoints} inspections={scopedInspections} />
            )}

            {/* Tab 2: Inspection Reports Log (LPG) */}
            {subTab === 'reports' && (
                <div className="pcm-card">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th scope="col" style={{ minWidth: '190px' }}>
                                        <span className="pcm-th-title">No Laporan (Report No)</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '160px' }}>
                                        <span className="pcm-th-title">Ref Isometric &amp; Joint</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ width: '100px' }}>
                                        <span className="pcm-th-title">Metode</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ width: '100px' }}>
                                        <span className="pcm-th-title">Hasil</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '120px' }}>
                                        <span className="pcm-th-title">Defect Type</span>
                                    </th>
                                    <th scope="col" style={{ minWidth: '140px' }}>
                                        <span className="pcm-th-title">Inspector</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ width: '110px' }}>
                                        <span className="pcm-th-title">Tanggal</span>
                                    </th>
                                    <th scope="col" className="text-center" style={{ minWidth: '250px' }}>
                                        <span className="pcm-th-title">Aksi</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredReports.length === 0 ? (
                                    <tr>
                                        <td colSpan="8" className="text-center py-5 text-muted">
                                            <div className="py-3">
                                                <IconFileText className="text-muted mb-2" />
                                                <p className="mb-1 fw-bold text-dark">Belum ada laporan inspeksi tersimpan</p>
                                                <small className="text-muted">Pilih tab Daftar Joint untuk mencatat hasil inspeksi baru.</small>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    filteredReports.map((r) => {
                                        const joint = (joints || []).find(j => j.id === r.joint_id);
                                        return (
                                            <tr key={r.id}>
                                                <td>
                                                    <div className="pcm-code fw-bold text-primary" style={{ fontSize: '0.8125rem' }}>
                                                        {r.report_no}
                                                    </div>
                                                    {r.remarks && (
                                                        <div className="pcm-cell-sub small text-muted text-truncate" style={{ maxWidth: '240px' }} title={r.remarks}>
                                                            {r.remarks}
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    <div className="pcm-code text-dark" style={{ fontSize: '0.8125rem' }}>
                                                        {joint?.drawing_no || '-'}
                                                    </div>
                                                    <div className="pcm-cell-sub small text-muted">
                                                        {joint ? jointLabel(joint) : `Joint ID #${r.joint_id}`}
                                                    </div>
                                                </td>
                                                <td className="text-center">
                                                    <span className="pcm-chip pcm-chip--neutral pcm-code">
                                                        {r.kind}
                                                    </span>
                                                </td>
                                                <td className="text-center">
                                                    <span className={`pcm-chip ${r.result === 'PASS' ? 'pcm-chip--success' : 'pcm-chip--warning'}`}>
                                                        {r.result}
                                                    </span>
                                                </td>
                                                <td>
                                                    <span className="text-muted small">
                                                        {r.defect_type && r.defect_type !== 'NONE' ? r.defect_type : 'Bebas Cacat'}
                                                    </span>
                                                </td>
                                                <td>
                                                    <div className="fw-semibold text-dark small">
                                                        {r.inspector || '-'}
                                                    </div>
                                                </td>
                                                <td className="text-center font-monospace small text-muted">
                                                    {r.insp_date || '-'}
                                                </td>
                                                <td className="text-center text-nowrap pcm-action-cell">
                                                    <ActionGroup>
                                                        {canReportHazard && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenHseReport(r)}
                                                                className="btn btn-outline-danger btn-sm px-2.5 py-1"
                                                                title="Laporkan temuan QC ini sebagai hazard ke HSE"
                                                            >
                                                                <IconAlert className="me-1" />
                                                                <span>Ke HSE</span>
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenDetailReport(r)}
                                                            className="btn btn-outline-secondary btn-sm px-2.5 py-1"
                                                            title="Lihat lembar laporan inspeksi lengkap"
                                                        >
                                                            <IconEye className="me-1" />
                                                            <span>Detail</span>
                                                        </button>
                                                        {canEdit && (
                                                            <EditAction onClick={() => handleOpenEditReport(r)} title="Perbaiki catatan atau typo laporan" />
                                                        )}
                                                    </ActionGroup>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Modal Lapor Temuan QC ke HSE */}
            {hseFinding && (
                <HseModal
                    title="Laporkan temuan ke HSE"
                    subtitle={`Sumber: laporan QC ${hseFinding.report.report_no || ''} - data QC tidak diduplikasi, hanya dibuat satu hazard HSE.`}
                    size="modal-lg"
                    onClose={closeHseModal}
                    footer={hseCreated ? (
                        <>
                            {onSelectTab && (
                                <button type="button" className="btn btn-outline-dark btn-sm" onClick={handleOpenHseMenu}>
                                    Buka menu HSE
                                </button>
                            )}
                            <button type="button" className="btn btn-dark btn-sm" onClick={closeHseModal}>
                                Tutup
                            </button>
                        </>
                    ) : (
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={closeHseModal}>
                                Batal
                            </button>
                            <button type="submit" form="qaqc-hse-form" className="btn btn-danger btn-sm" disabled={hseBusy}>
                                {hseBusy ? 'Mengirim…' : 'Kirim ke HSE'}
                            </button>
                        </>
                    )}
                >
                    {hseCreated ? (
                        <div className="alert alert-success mb-0">
                            <div className="fw-bold mb-1">Terkirim sebagai {hseCreated.hazard_no}.</div>
                            <div className="small">
                                Status <strong>OPEN</strong>. HSE akan memverifikasi dan menunjuk PIC.
                                Temuan ini sudah masuk ke menu <strong>HSE Safety → Hazard &amp; Temuan</strong>.
                            </div>
                        </div>
                    ) : (
                        <form id="qaqc-hse-form" onSubmit={handleSubmitHseReport} className="row g-3">
                            {hseError && (
                                <div className="col-12">
                                    <div className="alert alert-danger py-2 small mb-0">{hseError}</div>
                                </div>
                            )}

                            <div className="col-12">
                                <div className="bg-light border rounded p-3 small">
                                    <div>
                                        <span className="text-muted">Laporan QC:</span>{' '}
                                        <strong>{hseFinding.report.report_no || '-'}</strong>
                                        {' · '}{hseFinding.report.kind || '-'}{' · '}{hseFinding.report.result || '-'}
                                    </div>
                                    <div>
                                        <span className="text-muted">Joint:</span>{' '}
                                        {hseFinding.joint ? jointLabel(hseFinding.joint) : `#${hseFinding.report.joint_id}`}
                                        {hseFinding.joint?.drawing_no ? ` · ${hseFinding.joint.drawing_no}` : ''}
                                    </div>
                                    {(hseFinding.report.defect_type && hseFinding.report.defect_type !== 'NONE') && (
                                        <div>
                                            <span className="text-muted">Defect:</span>{' '}
                                            <strong className="text-danger">{hseFinding.report.defect_type}</strong>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Lokasi / area <span className="text-danger">*</span></label>
                                <input
                                    className="form-control"
                                    required
                                    value={hseForm.location}
                                    onChange={(event) => setHseForm({ ...hseForm, location: event.target.value })}
                                />
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Tanggal ditemukan</label>
                                <input
                                    type="date"
                                    className="form-control"
                                    value={hseForm.found_date}
                                    onChange={(event) => setHseForm({ ...hseForm, found_date: event.target.value })}
                                />
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Kategori</label>
                                <select
                                    className="form-select"
                                    value={hseForm.category}
                                    onChange={(event) => setHseForm({ ...hseForm, category: event.target.value })}
                                >
                                    {HAZARD_CATEGORIES.map(([value, label]) => (
                                        <option key={value} value={value}>{label}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Severity</label>
                                <select
                                    className="form-select"
                                    value={hseForm.severity}
                                    onChange={(event) => setHseForm({ ...hseForm, severity: event.target.value })}
                                >
                                    {HAZARD_SEVERITIES.map(([value, label]) => (
                                        <option key={value} value={value}>{label}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="col-12">
                                <label className="form-label small fw-semibold">Uraian temuan <span className="text-danger">*</span></label>
                                <textarea
                                    className="form-control"
                                    rows="3"
                                    required
                                    value={hseForm.description}
                                    onChange={(event) => setHseForm({ ...hseForm, description: event.target.value })}
                                />
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Due date tindak lanjut</label>
                                <input
                                    type="date"
                                    className="form-control"
                                    value={hseForm.due_date}
                                    onChange={(event) => setHseForm({ ...hseForm, due_date: event.target.value })}
                                />
                            </div>

                            <div className="col-md-6">
                                <label className="form-label small fw-semibold">Foto kondisi (before)</label>
                                <input
                                    type="file"
                                    className="form-control"
                                    accept="image/*"
                                    onChange={(event) => setHsePhoto(event.target.files?.[0] || null)}
                                />
                            </div>

                            <div className="col-12 text-muted small">
                                QA/QC tercatat sebagai pelapor. PIC boleh dari departemen/perusahaan lain,
                                dan HSE yang memverifikasi sampai status CLOSED.
                            </div>
                        </form>
                    )}
                </HseModal>
            )}

            {/* Modal Input Inspeksi Baru (Auto Report No & Locked Reference) */}
            {showInspectModal && activeJoint && (
                <div className="modal show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.4)', zIndex: 1050 }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow">
                            <form onSubmit={handleSaveInspection}>
                                <div className="modal-header border-bottom py-3 px-4 bg-light">
                                    <div>
                                        <h5 className="modal-title fw-bold text-dark mb-0">
                                            Catat Hasil Inspeksi QC &bull; {jointLabel(activeJoint)}
                                        </h5>
                                        <small className="text-muted">Standar evaluasi pengelasan piping ASME B31.3</small>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn-close"
                                        onClick={() => setShowInspectModal(false)}
                                    />
                                </div>
                                <div className="modal-body p-4">
                                    {error && <div className="alert alert-warning py-2 small mb-3">{error}</div>}

                                    {/* Master Traceability Context */}
                                    <div className="bg-light border rounded p-3 mb-3">
                                        <div className="row g-2 small">
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Isometric Drawing:</span>{' '}
                                                <span className="pcm-code fw-bold text-dark">{activeJoint.drawing_no || '-'}</span>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Line No:</span>{' '}
                                                <span className="pcm-code fw-bold text-dark">{activeJoint.line_no || '-'}</span>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Spool &amp; Seq:</span>{' '}
                                                <strong className="text-dark">{jointLabel(activeJoint)}</strong>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Welder / Loc:</span>{' '}
                                                <strong className="text-dark">{activeJoint.welder || '-'}</strong> ({activeJoint.shop_field || 'SHOP'})
                                            </div>
                                            <div className="col-12">
                                                <span className="text-muted">Spec &amp; Size:</span>{' '}
                                                <strong className="text-dark">{specLabel(activeJoint)}</strong>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Report No Preview (Read-Only) */}
                                    <div className="mb-3">
                                        <label className="form-label small fw-semibold text-muted mb-1">
                                            Pratinjau Nomor Laporan (Dibuat Server Saat Disimpan)
                                        </label>
                                        <input
                                            type="text"
                                            readOnly
                                            className="form-control font-monospace bg-light"
                                            value={reportPreview(activeJoint, formData.kind)}
                                        />
                                        <small className="text-muted" style={{ fontSize: '0.75rem' }}>
                                            Nomor final mengikuti job number project, isometric, joint sequence, metode inspeksi, dan counter server.
                                        </small>
                                    </div>

                                    <div className="row g-3 mb-3">
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Jenis Inspeksi</label>
                                            <PcmSelect
                                                searchable={false}
                                                value={formData.kind}
                                                onChange={(e) => {
                                                    const newKind = e.target.value;
                                                    setFormData({ ...formData, kind: newKind });
                                                }}
                                            >
                                                <option value="VISUAL">VISUAL INSPECTION (VT)</option>
                                                {canInspectNdt(activeJoint) && <option value="RT">RADIOGRAPHY TEST (RT)</option>}
                                                {canInspectNdt(activeJoint) && <option value="PT">PENETRANT TEST (PT)</option>}
                                                {canInspectNdt(activeJoint) && <option value="UT">ULTRASONIC TEST (UT)</option>}
                                                {canInspectNdt(activeJoint) && <option value="MT">MAGNETIC PARTICLE TEST (MT)</option>}
                                                <option value="PMI">PMI ALLOY VERIFICATION</option>
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Hasil Keputusan</label>
                                            <PcmSelect
                                                searchable={false}
                                                value={formData.result}
                                                onChange={(e) => setFormData({ ...formData, result: e.target.value })}
                                            >
                                                <option value="PASS">PASS (Diterima / Lolos)</option>
                                                <option value="FAIL">FAIL (Perlu Perbaikan / Rework)</option>
                                            </PcmSelect>
                                        </div>
                                    </div>

                                    <div className="row g-3 mb-3">
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Defect Type (Jika Ada Temuan)</label>
                                            <PcmSelect
                                                searchable={false}
                                                value={formData.defect_type}
                                                onChange={(e) => setFormData({ ...formData, defect_type: e.target.value })}
                                            >
                                                <option value="NONE">NONE (Bebas Cacat)</option>
                                                <option value="POROSITY">Porosity</option>
                                                <option value="UNDERCUT">Undercut</option>
                                                <option value="INCOMPLETE_PENETRATION">Incomplete Penetration</option>
                                                <option value="CRACK">Crack</option>
                                                <option value="SLAG">Slag Inclusion</option>
                                                <option value="LACK_OF_FUSION">Lack of Fusion</option>
                                                <option value="MISALIGNMENT">Excessive Misalignment</option>
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Nama Inspector</label>
                                            <input
                                                type="text"
                                                required
                                                className="form-control"
                                                value={formData.inspector}
                                                onChange={(e) => setFormData({ ...formData, inspector: e.target.value })}
                                            />
                                        </div>
                                    </div>

                                    <div className="mb-3">
                                        <label className="form-label small fw-semibold">Tanggal Inspeksi</label>
                                        <input
                                            type="date"
                                            className="form-control"
                                            value={formData.insp_date}
                                            onChange={(e) => setFormData({ ...formData, insp_date: e.target.value })}
                                        />
                                    </div>

                                    {/* Siklus Perbaikan jika FAIL (Tanpa Merah) */}
                                    {formData.result === 'FAIL' && (
                                        <div className="border rounded p-3 mb-3 bg-light">
                                            <div className="small fw-bold text-dark mb-2">
                                                Tracking Siklus Perbaikan (Repair Cycle)
                                            </div>
                                            <div className="row g-2">
                                                <div className="col-4">
                                                    <label className="form-label small text-muted">Cycle</label>
                                                    <select
                                                        className="form-select form-select-sm"
                                                        value={formData.repair_cycle?.cycle || ''}
                                                        onChange={(e) => setFormData({
                                                            ...formData,
                                                            repair_cycle: { ...formData.repair_cycle, cycle: e.target.value }
                                                        })}
                                                    >
                                                        <option value="">Pilih</option>
                                                        <option value="R1">R1 (Repair ke-1)</option>
                                                        <option value="R2">R2 (Repair ke-2)</option>
                                                    </select>
                                                </div>
                                                <div className="col-4">
                                                    <label className="form-label small text-muted">Tanggal Rework</label>
                                                    <input
                                                        type="date"
                                                        className="form-control form-control-sm"
                                                        value={formData.repair_cycle?.date || ''}
                                                        onChange={(e) => setFormData({
                                                            ...formData,
                                                            repair_cycle: { ...formData.repair_cycle, date: e.target.value }
                                                        })}
                                                    />
                                                </div>
                                                <div className="col-4">
                                                    <label className="form-label small text-muted">Status Rework</label>
                                                    <select
                                                        className="form-select form-select-sm"
                                                        value={formData.repair_cycle?.result || ''}
                                                        onChange={(e) => setFormData({
                                                            ...formData,
                                                            repair_cycle: { ...formData.repair_cycle, result: e.target.value }
                                                        })}
                                                    >
                                                        <option value="">Pilih</option>
                                                        <option value="OPEN">OPEN (Menunggu Welder)</option>
                                                        <option value="IN_PROGRESS">IN PROGRESS</option>
                                                        <option value="RE-INSPECT">RE-INSPECT</option>
                                                    </select>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    <div className="mb-3">
                                        <label className="form-label small fw-semibold">Catatan Temuan Lapangan</label>
                                        <textarea
                                            className="form-control"
                                            rows="3"
                                            value={formData.remarks}
                                            onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                                            placeholder="Tuliskan temuan visual / referensi laporan NDT / catatan pengelasan di sini..."
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer bg-light border-top py-2 px-4">
                                    <button
                                        type="button"
                                        className="btn btn-outline-secondary btn-sm"
                                        onClick={() => setShowInspectModal(false)}
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={loading}
                                        className="btn btn-primary btn-sm fw-bold px-3"
                                    >
                                        {loading ? 'Menyimpan...' : 'Simpan Laporan QC'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Edit Laporan Inspeksi (Fix Typo without altering Report No) */}
            {showEditReportModal && activeReport && (
                <div className="modal show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.4)', zIndex: 1050 }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow">
                            <form onSubmit={handleSaveEditReport}>
                                <div className="modal-header border-bottom py-3 px-4 bg-light">
                                    <div>
                                        <h5 className="modal-title fw-bold text-dark mb-0">
                                            Koreksi Laporan QC &bull; {activeReport.report_no}
                                        </h5>
                                        <small className="text-muted">Koreksi catatan, nama inspector, atau tanggal inspeksi</small>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn-close"
                                        onClick={() => setShowEditReportModal(false)}
                                    />
                                </div>
                                <div className="modal-body p-4">
                                    {error && <div className="alert alert-warning py-2 small mb-3">{error}</div>}

                                    {/* Locked Reference Notice */}
                                    <div className="bg-light border rounded p-3 mb-3">
                                        <div className="row g-2 small">
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Nomor Laporan (Terkunci):</span>{' '}
                                                <span className="pcm-code fw-bold text-primary">{activeReport.report_no}</span>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Metode / Jenis:</span>{' '}
                                                <span className="pcm-chip pcm-chip--neutral pcm-code">{activeReport.kind}</span>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Hasil Saat Ini:</span>{' '}
                                                <span className={`pcm-chip ${activeReport.result === 'PASS' ? 'pcm-chip--success' : 'pcm-chip--warning'}`}>
                                                    {activeReport.result}
                                                </span>
                                            </div>
                                            <div className="col-12 col-sm-6">
                                                <span className="text-muted">Joint Terkait:</span>{' '}
                                                <strong className="text-dark">ID #{activeReport.joint_id}</strong>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="row g-3 mb-3">
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Nama Inspector</label>
                                            <input
                                                type="text"
                                                required
                                                className="form-control"
                                                value={editFormData.inspector}
                                                onChange={(e) => setEditFormData({ ...editFormData, inspector: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-sm-6">
                                            <label className="form-label small fw-semibold">Tanggal Inspeksi</label>
                                            <input
                                                type="date"
                                                required
                                                className="form-control"
                                                value={editFormData.insp_date}
                                                onChange={(e) => setEditFormData({ ...editFormData, insp_date: e.target.value })}
                                            />
                                        </div>
                                    </div>

                                    <div className="mb-3">
                                        <label className="form-label small fw-semibold">Defect Type</label>
                                        <PcmSelect
                                            searchable={false}
                                            value={editFormData.defect_type}
                                            onChange={(e) => setEditFormData({ ...editFormData, defect_type: e.target.value })}
                                        >
                                            <option value="NONE">NONE (Bebas Cacat)</option>
                                            <option value="POROSITY">Porosity</option>
                                            <option value="UNDERCUT">Undercut</option>
                                            <option value="INCOMPLETE_PENETRATION">Incomplete Penetration</option>
                                            <option value="CRACK">Crack</option>
                                            <option value="SLAG">Slag Inclusion</option>
                                            <option value="LACK_OF_FUSION">Lack of Fusion</option>
                                            <option value="MISALIGNMENT">Excessive Misalignment</option>
                                        </PcmSelect>
                                    </div>

                                    <div className="mb-3">
                                        <label className="form-label small fw-semibold">Catatan Temuan Lapangan</label>
                                        <textarea
                                            className="form-control"
                                            rows="3"
                                            value={editFormData.remarks}
                                            onChange={(e) => setEditFormData({ ...editFormData, remarks: e.target.value })}
                                            placeholder="Tuliskan temuan visual / referensi laporan NDT / catatan pengelasan di sini..."
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer bg-light border-top py-2 px-4">
                                    <button
                                        type="button"
                                        className="btn btn-outline-secondary btn-sm"
                                        onClick={() => setShowEditReportModal(false)}
                                    >
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={loading}
                                        className="btn btn-primary btn-sm fw-bold px-3"
                                    >
                                        {loading ? 'Menyimpan...' : 'Perbarui Laporan'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Detail Joint & Riwayat Inspeksi */}
            {showDetailJointModal && activeJoint && (
                <div className="modal show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.4)', zIndex: 1050 }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header border-bottom py-3 px-4 bg-light">
                                <div>
                                    <h5 className="modal-title fw-bold text-dark mb-0">
                                        Detail Sambungan &bull; {jointLabel(activeJoint)}
                                    </h5>
                                    <small className="text-muted">{jointLabel(activeJoint)} &bull; {activeJoint.drawing_no || 'Isometric unassigned'}</small>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    onClick={() => setShowDetailJointModal(false)}
                                />
                            </div>
                            <div className="modal-body p-4">
                                {/* Spesifikasi Teknis */}
                                <div className="row g-3 mb-4">
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Isometric Drawing</div>
                                            <div className="pcm-code fw-bold text-dark">{activeJoint.drawing_no || '-'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Line Number</div>
                                            <div className="pcm-code fw-bold text-dark">{activeJoint.line_no || '-'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Spool Number</div>
                                            <div className="fw-bold text-dark">{activeJoint.spool_no || '-'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Size &amp; Material Spec</div>
                                            <div className="fw-bold text-dark">{specLabel(activeJoint)}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Welder ID / Lokasi</div>
                                            <div className="fw-bold text-dark">
                                                {activeJoint.welder || '-'} ({activeJoint.shop_field || 'SHOP'})
                                            </div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Status Saat Ini</div>
                                            <span className={`pcm-chip ${statusChip(activeJoint.status)} mt-0.5`}>
                                                {activeJoint.status || 'PLANNED'}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Data Fabrication (hanya baca): dicatat role Fabrication di layar
                                    Fabrication Shop/Fill/Erection. QA/QC membacanya di sini, tanpa menu
                                    Fabrication. Nilai kosong tampil "-", bukan angka contoh. */}
                                <h6 className="fw-bold text-dark mb-2">
                                    Data Fabrication <span className="text-muted fw-normal small">(hanya baca, diisi Fabrication)</span>
                                </h6>
                                <div className="bg-light border rounded p-3 mb-4">
                                    {FAB_SECTIONS.map((section) => (
                                        <div key={section.title} className="mb-2">
                                            <div className="small fw-bold text-uppercase mb-1" style={{ color: 'var(--pcm-muted)', letterSpacing: '0.04em' }}>
                                                {section.title}
                                            </div>
                                            <div className="row g-2 small">
                                                {section.fields.map(([key, label, format]) => (
                                                    <div key={key} className="col-6 col-md-3">
                                                        <span className="text-muted">{label}:</span>{' '}
                                                        <strong>{fabValue(activeJoint, key, format)}</strong>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                    {activeJoint.construction_remarks && (
                                        <div className="small mt-2">
                                            <span className="text-muted">Remarks Fabrication:</span>{' '}
                                            <strong>{activeJoint.construction_remarks}</strong>
                                        </div>
                                    )}
                                </div>

                                {/* Riwayat Laporan Inspeksi pada Joint Ini */}
                                <h6 className="fw-bold text-dark mb-2">Riwayat Inspeksi QC Terkait</h6>
                                <div className="border rounded">
                                    <div className="table-responsive">
                                        <table className="table table-sm align-middle pcm-table mb-0">
                                            <thead className="table-light">
                                                <tr>
                                                    <th className="ps-3">Report No</th>
                                                    <th>Metode</th>
                                                    <th>Hasil</th>
                                                    <th>Inspector</th>
                                                    <th>Tanggal</th>
                                                    <th>Catatan</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {(inspections || []).filter(i => String(i.joint_id) === String(activeJoint.id)).length === 0 ? (
                                                    <tr>
                                                        <td colSpan="6" className="text-center py-3 text-muted small">
                                                            Belum ada laporan inspeksi untuk joint ini.
                                                        </td>
                                                    </tr>
                                                ) : (
                                                    (inspections || []).filter(i => String(i.joint_id) === String(activeJoint.id)).map(rep => (
                                                        <tr key={rep.id}>
                                                            <td className="ps-3 font-monospace fw-bold text-primary small">{rep.report_no}</td>
                                                            <td><span className="pcm-chip pcm-chip--neutral pcm-code">{rep.kind}</span></td>
                                                            <td>
                                                                <span className={`pcm-chip ${rep.result === 'PASS' ? 'pcm-chip--success' : 'pcm-chip--warning'}`}>
                                                                    {rep.result}
                                                                </span>
                                                            </td>
                                                            <td className="small">{rep.inspector}</td>
                                                            <td className="small text-muted">{rep.insp_date}</td>
                                                            <td className="small text-muted">{rep.remarks || '-'}</td>
                                                        </tr>
                                                    ))
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                            <div className="modal-footer bg-light border-top py-2 px-4">
                                <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => setShowDetailJointModal(false)}
                                >
                                    Tutup
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Detail Laporan (Official Inspection Sheet View) */}
            {showDetailReportModal && activeReport && (
                <div className="modal show d-block" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.4)', zIndex: 1050 }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg">
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header border-bottom py-3 px-4 bg-light">
                                <div>
                                    <h5 className="modal-title fw-bold text-dark mb-0">
                                        Lembar Laporan Hasil Inspeksi QC &bull; {activeReport.report_no}
                                    </h5>
                                    <small className="text-muted">Format resmi inspeksi piping sesuai standar ASME B31.3</small>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    onClick={() => setShowDetailReportModal(false)}
                                />
                            </div>
                            <div className="modal-body p-4">
                                <div className="border rounded p-3 mb-3 bg-light">
                                    <div className="row g-3">
                                        <div className="col-12 col-sm-6">
                                            <div className="text-muted small">Nomor Laporan</div>
                                            <div className="pcm-code fw-bolder text-primary h5 mb-0">{activeReport.report_no}</div>
                                        </div>
                                        <div className="col-12 col-sm-6 text-sm-end">
                                            <div className="text-muted small">Status Evaluasi</div>
                                            <span className={`pcm-chip ${activeReport.result === 'PASS' ? 'pcm-chip--success' : 'pcm-chip--warning'} mt-1`}>
                                                {activeReport.result} &bull; {activeReport.result === 'PASS' ? 'Lolos' : 'Rework'}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <div className="row g-3 mb-3">
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Metode Uji</div>
                                            <div className="fw-bold text-dark">{activeReport.kind}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Inspector</div>
                                            <div className="fw-bold text-dark">{activeReport.inspector || '-'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-4">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Tanggal Uji</div>
                                            <div className="fw-bold text-dark">{activeReport.insp_date || '-'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-6">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Defect Type</div>
                                            <div className="fw-bold text-dark">{activeReport.defect_type || 'NONE'}</div>
                                        </div>
                                    </div>
                                    <div className="col-12 col-sm-6 col-md-6">
                                        <div className="p-2.5 bg-light rounded">
                                            <div className="text-muted small">Standar Acuan</div>
                                            <div className="fw-bold text-dark">ASME B31.3 Table 341.3.2</div>
                                        </div>
                                    </div>
                                </div>

                                <div className="mb-3">
                                    <label className="form-label small fw-semibold text-muted mb-1">Catatan / Keterangan Temuan</label>
                                    <div className="p-3 bg-light rounded border small text-dark">
                                        {activeReport.remarks || 'Tidak ada catatan tambahan.'}
                                    </div>
                                </div>
                            </div>
                            <div className="modal-footer bg-light border-top py-2 px-4">
                                <button
                                    type="button"
                                    className="btn btn-outline-secondary btn-sm"
                                    onClick={() => setShowDetailReportModal(false)}
                                >
                                    Tutup
                                </button>
                                {canEdit && (
                                    <button
                                        type="button"
                                        className="btn btn-primary btn-sm fw-bold px-3"
                                        onClick={() => {
                                            setShowDetailReportModal(false);
                                            handleOpenEditReport(activeReport);
                                        }}
                                    >
                                        <IconEdit className="me-1" />
                                        <span>Edit Catatan / Typo</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
