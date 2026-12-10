import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { can } from '../auth';
import { formatDateId, toDateInput } from '../dates';
import { jointLabel, matchesSearch } from './FabricationTab';
import { PcmSelect } from './SearchSelect';
import { ProjectGuard } from './ProjectGuard';
import { ConstructionPageHeader, JointModal, JointToolbar, JointStatusChip, RepairChip, RepairReasonPanel, useIsoFilter } from './construction/jointUi';
import { ConstructionActiveProject } from './construction/ConstructionActiveProject';
import {
    ConstructionChecklistSection,
    ConstructionKpiCards,
    downloadConstructionCsv,
    emptyConstructionFields,
    formatJointSpec,
    JOINT_STATUS_LABELS,
    jointStatusOptions,
    MasterSelect,
    pickConstructionFields,
    useJointMasters
} from './ConstructionChecklist';

const isField = j => (j.shop_field || '').toLowerCase() === 'field';
const isBolted = j => String(j.joint_type || '').toUpperCase() === 'BOLTED';

/** Jenis pekerjaan erection. Nilainya dipakai backend (erection_type). */
export const ERECTION_TYPES = [
    { value: 'SHOP_WELD', label: 'Shop Weld', field: 'Shop' },
    { value: 'FILL_WELD', label: 'Fill Weld', field: 'Field' },
    { value: 'ASSEMBLY', label: 'Assembly', field: 'Field' },
    { value: 'BOLTED', label: 'Bolted Connection', field: 'Field' }
];

const erectionTypeLabel = (value) => ERECTION_TYPES.find(t => t.value === value)?.label || value || '-';


const emptyNewJoint = () => ({
    drawing_no: '',
    line_no: '',
    spool_no: '',
    seq: '',
    size_in: '',
    bom_a_id: '',
    bom_b_id: '',
    erection_type: 'ASSEMBLY',
    joint_type: 'BW'
});

/** Label baris BOM di dropdown material: spool, item, komponen, ukuran, spec. */
const bomOptionLabel = (row) => [
    row.spool_no,
    row.item_no ? `Item ${row.item_no}` : null,
    [row.component_type, row.size, row.rating_sch].filter(Boolean).join(' '),
    row.material_spec,
].filter(Boolean).join(' · ');

/**
 * Material isometrik dari BOM Engineering. Dibaca ulang setiap kali drawing
 * di form Tambah Joint berganti.
 */
function useDrawingBom(drawingId) {
    const [state, setState] = useState({ rows: [], loading: false, error: '' });

    useEffect(() => {
        if (!drawingId) {
            setState({ rows: [], loading: false, error: '' });
            return undefined;
        }
        let alive = true;
        setState({ rows: [], loading: true, error: '' });
        api.get(`/bill-of-materials?drawing_id=${encodeURIComponent(drawingId)}`)
            .then((data) => {
                if (!alive) return;
                const rows = (Array.isArray(data) ? data : [])
                    .filter((row) => String(row.drawing_id) === String(drawingId))
                    .sort((a, b) => String(a.spool_no || '').localeCompare(String(b.spool_no || ''), undefined, { numeric: true })
                        || String(a.item_no || '').localeCompare(String(b.item_no || ''), undefined, { numeric: true }));
                setState({ rows, loading: false, error: '' });
            })
            .catch((err) => {
                if (alive) setState({ rows: [], loading: false, error: err.message || 'BOM isometrik gagal dimuat.' });
            });
        return () => {
            alive = false;
        };
    }, [drawingId]);

    return state;
}

export function FieldErectionTab({
    projects = [],
    joints,
    drawings = [],
    user,
    onReload,
    activeProjectId,
    onSetActiveProject,
    allowedWorkTypes = null
}) {
    /**
     * Menu Construction Fill hanya mengerjakan fill weld, sedangkan Field
     * Erection mengerjakan assembly dan bolted connection. Daftar ini yang
     * memisahkan kedua menu sekaligus membatasi pilihan saat membuat joint.
     */
    const workTypeOptions = useMemo(
        () => ERECTION_TYPES.filter(t => t.field === 'Field' && (!allowedWorkTypes || allowedWorkTypes.includes(t.value))),
        [allowedWorkTypes]
    );
    const pageLabel = allowedWorkTypes && allowedWorkTypes.length === 1 && allowedWorkTypes[0] === 'FILL_WELD'
        ? 'Construction Fill'
        : 'Field Erection';

    const [selectedJoint, setSelectedJoint] = useState(null);
    const [editData, setEditData] = useState({
        status: '',
        welder: '',
        fit_date: '',
        weld_date: '',
    });
    const [newJoint, setNewJoint] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [createError, setCreateError] = useState('');

    const canEdit = can(user, 'joint.write');
    const masters = useJointMasters();

    const activeProject = useMemo(
        () => projects.find(project => String(project.id) === String(activeProjectId)) || null,
        [projects, activeProjectId]
    );

    const projectDrawings = useMemo(
        () => (drawings || []).filter(d => String(d.project_id || '') === String(activeProjectId)),
        [drawings, activeProjectId]
    );

    const projectJoints = useMemo(() => {
        if (!activeProjectId) return [];
        return (joints || []).filter(joint => String(joint.project_id || '') === String(activeProjectId));
    }, [joints, activeProjectId]);

    const fieldJoints = useMemo(() => {
        const items = projectJoints.filter(isField);
        if (!allowedWorkTypes) return items;
        return items.filter(joint => allowedWorkTypes.includes(String(joint.erection_type || '')));
    }, [projectJoints, allowedWorkTypes]);

    const isoFilter = useIsoFilter(fieldJoints);
    const isoJoints = isoFilter.scoped;
    const [search, setSearch] = useState('');
    const visibleJoints = useMemo(() => {
        const query = search.trim().toLowerCase();
        return isoJoints.filter(joint => matchesSearch(joint, query));
    }, [isoJoints, search]);

    const openEdit = (j) => {
        setError('');
        setSelectedJoint(j);
        setEditData({
            status: j.status || '',
            welder: j.welder || '',
            wps: j.wps || '',
            fit_date: toDateInput(j.fit_date),
            weld_date: toDateInput(j.weld_date),
            ...emptyConstructionFields,
            ...pickConstructionFields(j)
        });
    };

    const newDrawing = newJoint
        ? projectDrawings.find(d => d.drawing_no === newJoint.drawing_no) || null
        : null;
    const bom = useDrawingBom(newDrawing?.id || '');
    const bomSpools = useMemo(
        () => [...new Set(bom.rows.map(row => row.spool_no).filter(Boolean))],
        [bom.rows]
    );
    const bomById = (id) => bom.rows.find(row => String(row.id) === String(id)) || null;
    const materialA = newJoint ? bomById(newJoint.bom_a_id) : null;
    const materialB = newJoint ? bomById(newJoint.bom_b_id) : null;
    const bomEmpty = Boolean(newDrawing) && !bom.loading && !bom.error && bom.rows.length === 0;

    /** Seq berikutnya yang belum dipakai di drawing + spool ini. */
    const nextSeq = (drawingNo, spoolNo) => {
        const used = projectJoints
            .filter(j => j.drawing_no === drawingNo && String(j.spool_no || '') === String(spoolNo || ''))
            .map(j => Number(j.seq) || 0);
        return String((used.length ? Math.max(...used) : 0) + 1);
    };

    const openCreate = () => {
        setCreateError('');
        setNewJoint({
            ...emptyNewJoint(),
            erection_type: workTypeOptions[0]?.value || 'ASSEMBLY'
        });
    };

    const handleUpdate = async (e) => {
        e.preventDefault();
        if (!selectedJoint) return;
        setError('');
        setLoading(true);
        try {
            await api.put(`/joints/${selectedJoint.id}`, editData);
            setSelectedJoint(null);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan joint.');
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        if (!newJoint) return;
        if (!newJoint.drawing_no) {
            setCreateError('Drawing isometrik wajib dipilih.');
            return;
        }
        if (!newJoint.bom_a_id || !newJoint.bom_b_id) {
            setCreateError('Material A dan Material B wajib dipilih dari BOM isometrik.');
            return;
        }
        setCreateError('');
        setLoading(true);
        try {
            const payload = {
                ...newJoint,
                status: 'PLANNED',
                project_id: activeProjectId,
                seq: newJoint.seq === '' ? null : Number(newJoint.seq),
                bom_a_id: Number(newJoint.bom_a_id),
                bom_b_id: Number(newJoint.bom_b_id),
                joint_type: newJoint.erection_type === 'BOLTED' ? 'BOLTED' : newJoint.joint_type
            };
            await api.post('/joints', payload);
            setNewJoint(null);
            if (onReload) onReload();
        } catch (err) {
            setCreateError(err.message || 'Gagal menambah joint.');
        } finally {
            setLoading(false);
        }
    };

    if (!activeProjectId) {
        return (
            <ProjectGuard
                sectionLabel={pageLabel}
                projects={projects}
                activeProjectId={activeProjectId}
                onSelectProject={onSetActiveProject}
            />
        );
    }

    const selectedBolted = selectedJoint ? isBolted(selectedJoint) : false;
    const pageDescription = allowedWorkTypes && allowedWorkTypes.length === 1 && allowedWorkTypes[0] === 'FILL_WELD'
        ? 'Sambungan fill weld lapangan per project'
        : 'Assembly dan bolted connection lapangan per project';

    const isFillPage = pageLabel === 'Construction Fill';

    return (
        <div className="container-fluid px-4 py-4">
            <ConstructionPageHeader
                title={pageLabel}
                description={`${pageDescription}.`}
                actions={(
                    <>
                        <ConstructionActiveProject
                            projects={projects}
                            activeProjectId={activeProjectId}
                        />
                        <button
                            type="button"
                            className="btn btn-outline-primary btn-sm"
                            disabled={visibleJoints.length === 0}
                            onClick={() => downloadConstructionCsv(
                                visibleJoints,
                                isFillPage ? 'construction-fill.csv' : 'field-erection.csv',
                                isFillPage ? 'Data Construction Fill' : 'Data Field Erection'
                            )}
                        >
                            Export CSV
                        </button>
                        {canEdit ? (
                            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                                + Tambah Joint
                            </button>
                        ) : (
                            <span className="pcm-chip pcm-chip--neutral">Mode baca</span>
                        )}
                    </>
                )}
            />

            <ConstructionKpiCards items={isoJoints} readyLabel="Kesiapan hydrotest" scopeNote={isoFilter.iso ? `Isometrik ${isoFilter.iso}` : 'Pada project aktif'} />

            <JointToolbar
                search={search}
                setSearch={setSearch}
                searchLabel={`Cari joint ${pageLabel}`}
                isoFilter={isoFilter}
                total={fieldJoints.length}
                shown={visibleJoints.length}
            />

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: '900px' }}>
                        <thead>
                            <tr>
                                <th className="ps-3">Joint</th>
                                <th>Pekerjaan</th>
                                <th>Komponen</th>
                                <th>Welder</th>
                                <th>Status</th>
                                <th>Repair</th>
                                <th className="text-end pe-3">Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleJoints.map(j => (
                                <tr key={j.id}>
                                    <td className="ps-3">
                                        <div className="fw-bold text-dark pcm-code">{jointLabel(j)} · Seq {j.seq ?? '-'}</div>
                                        <div className="pcm-cell-sub pcm-code">{j.drawing_no} · {j.line_no || 'tanpa line'}</div>
                                    </td>
                                    <td>
                                        <span className="pcm-chip pcm-chip--neutral">{erectionTypeLabel(j.erection_type)}</span>
                                        <div className="pcm-cell-sub mt-1">{isBolted(j) ? 'Bolted' : (j.joint_type || 'BW')}</div>
                                    </td>
                                    <td>
                                        <div className="text-truncate" style={{ maxWidth: '16rem' }} title={`${j.item_a || '-'} ke ${j.item_b || '-'}`}>
                                            {j.item_a || '-'} &rarr; {j.item_b || '-'}
                                        </div>
                                        <div className="pcm-cell-sub">{formatJointSpec(j) || '-'}</div>
                                    </td>
                                    <td className={isBolted(j) ? 'pcm-cell-sub' : 'pcm-code'}>
                                        {isBolted(j) ? 'Tanpa las' : (j.welder || '-')}
                                    </td>
                                    <td><JointStatusChip status={j.status} /></td>
                                    <td><RepairChip joint={j} /></td>
                                    <td className="text-end pe-3">
                                        {canEdit ? (
                                            <button
                                                type="button"
                                                onClick={() => openEdit(j)}
                                                className="btn btn-sm btn-outline-primary"
                                                title="Ubah status, welder, dan checklist joint"
                                            >
                                                Ubah
                                            </button>
                                        ) : (
                                            <span className="pcm-cell-sub">-</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {visibleJoints.length === 0 && (
                                <tr>
                                    <td colSpan="7" className="text-center py-4 pcm-cell-sub">
                                        {fieldJoints.length === 0 ? (
                                            <>
                                                Belum ada joint {workTypeOptions.map(t => t.label.toLowerCase()).join(' atau ')} di project ini.
                                                {canEdit && <> Gunakan <strong>Tambah Joint</strong> untuk membuatnya.</>}
                                            </>
                                        ) : 'Tidak ada joint yang cocok dengan pencarian atau filter isometrik.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {newJoint && (
                <JointModal
                    title={`Tambah Joint ${erectionTypeLabel(newJoint.erection_type)}`}
                    subtitle="Joint baru selalu berstatus PLANNED."
                    error={createError}
                    onClose={() => setNewJoint(null)}
                    onSubmit={handleCreate}
                    submitting={loading}
                    submitLabel="Simpan Joint"
                    submitDisabled={!newDrawing || bom.loading || bom.rows.length === 0 || !newJoint.bom_a_id || !newJoint.bom_b_id}
                >
                    <div className="row g-2">
                        <div className="col-12">
                            <label className="form-label small fw-semibold">Drawing Isometrik *</label>
                            <PcmSelect
                                value={newJoint.drawing_no}
                                onChange={e => {
                                    const drawing = projectDrawings.find(d => d.drawing_no === e.target.value);
                                    setNewJoint({
                                        ...newJoint,
                                        drawing_no: e.target.value,
                                        line_no: drawing?.line_no || '',
                                        spool_no: '',
                                        seq: '',
                                        bom_a_id: '',
                                        bom_b_id: ''
                                    });
                                }}
                                required
                            >
                                <option value="">-- Pilih Drawing --</option>
                                {projectDrawings.map(d => (
                                    <option key={d.id} value={d.drawing_no}>
                                        {d.drawing_no} · {d.line_no || '-'}
                                    </option>
                                ))}
                            </PcmSelect>
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Jenis Pekerjaan *</label>
                            <PcmSelect
                                value={newJoint.erection_type}
                                onChange={e => setNewJoint({ ...newJoint, erection_type: e.target.value })}
                            >
                                {workTypeOptions.map(t => (
                                    <option key={t.value} value={t.value}>{t.label}</option>
                                ))}
                            </PcmSelect>
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Jenis Sambungan *</label>
                            <PcmSelect
                                value={newJoint.erection_type === 'BOLTED' ? 'BOLTED' : newJoint.joint_type}
                                onChange={e => setNewJoint({ ...newJoint, joint_type: e.target.value })}
                                disabled={newJoint.erection_type === 'BOLTED'}
                            >
                                <option value="BW">Butt Weld (BW)</option>
                                <option value="SW">Socket Weld (SW)</option>
                                <option value="FW">Fillet Weld (FW)</option>
                                <option value="THD">Threaded (THD)</option>
                                <option value="BOLTED">Bolted Connection</option>
                            </PcmSelect>
                        </div>
                        <div className="col-12">
                            <label className="form-label small fw-semibold">Line No</label>
                            <input
                                type="text"
                                className="form-control pcm-code"
                                value={newJoint.line_no || ''}
                                placeholder={newJoint.drawing_no ? 'Drawing belum punya line' : 'Ikut drawing'}
                                readOnly
                                aria-describedby="fe-line-hint"
                            />
                            <small id="fe-line-hint" className="pcm-cell-sub">Diambil dari register drawing Engineering.</small>
                        </div>
                        <div className="col-12">
                            <div className="pcm-form-section mt-1">
                                <span className="pcm-form-section__title">MATERIAL DARI BOM ISOMETRIK</span>
                                {!newDrawing && (
                                    <p className="pcm-cell-sub mb-0">Pilih drawing isometrik dulu untuk melihat materialnya.</p>
                                )}
                                {newDrawing && bom.loading && (
                                    <p className="pcm-cell-sub mb-0">Memuat BOM {newDrawing.drawing_no}...</p>
                                )}
                                {newDrawing && bom.error && (
                                    <div className="pcm-alert mb-0" role="alert">{bom.error}</div>
                                )}
                                {bomEmpty && (
                                    <div className="pcm-alert mb-0" role="alert">
                                        BOM isometrik {newDrawing.drawing_no} belum diisi Engineering. Minta engineer
                                        melengkapi BOM dulu, baru joint bisa ditambahkan.
                                    </div>
                                )}
                                {newDrawing && bom.rows.length > 0 && (
                                    <div className="row g-3">
                                        <div className="col-6">
                                            <label className="form-label small fw-semibold">Spool No</label>
                                            <PcmSelect
                                                value={newJoint.spool_no}
                                                onChange={e => setNewJoint({
                                                    ...newJoint,
                                                    spool_no: e.target.value,
                                                    seq: e.target.value ? nextSeq(newJoint.drawing_no, e.target.value) : ''
                                                })}
                                                ariaLabel="Spool No"
                                            >
                                                <option value="">-- Pilih Spool --</option>
                                                {bomSpools.map(spool => <option key={spool} value={spool}>{spool}</option>)}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-6">
                                            <label className="form-label small fw-semibold">Seq Joint</label>
                                            <input
                                                type="number"
                                                min="1"
                                                className="form-control"
                                                value={newJoint.seq}
                                                placeholder="Otomatis setelah pilih spool"
                                                onChange={e => setNewJoint({ ...newJoint, seq: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12">
                                            <label className="form-label small fw-semibold">Material A *</label>
                                            <PcmSelect
                                                value={newJoint.bom_a_id}
                                                onChange={e => setNewJoint({ ...newJoint, bom_a_id: e.target.value })}
                                                ariaLabel="Material A"
                                            >
                                                <option value="">-- Pilih material dari BOM --</option>
                                                {bom.rows.map(row => <option key={row.id} value={String(row.id)}>{bomOptionLabel(row)}</option>)}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12">
                                            <label className="form-label small fw-semibold">Material B *</label>
                                            <PcmSelect
                                                value={newJoint.bom_b_id}
                                                onChange={e => setNewJoint({ ...newJoint, bom_b_id: e.target.value })}
                                                ariaLabel="Material B"
                                            >
                                                <option value="">-- Pilih material dari BOM --</option>
                                                {bom.rows.map(row => <option key={row.id} value={String(row.id)}>{bomOptionLabel(row)}</option>)}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-6">
                                            <label className="form-label small fw-semibold">Size</label>
                                            <input
                                                type="text"
                                                className="form-control pcm-code"
                                                value={materialA?.size || materialB?.size || ''}
                                                placeholder="Ikut Material A"
                                                readOnly
                                            />
                                        </div>
                                        <div className="col-6">
                                            <label className="form-label small fw-semibold">Rating / Sch</label>
                                            <input
                                                type="text"
                                                className="form-control pcm-code"
                                                value={materialA?.rating_sch || materialB?.rating_sch || ''}
                                                placeholder="Ikut Material A"
                                                readOnly
                                            />
                                        </div>
                                        <div className="col-12">
                                            <small className="pcm-cell-sub">
                                                Item, spesifikasi, dan ukuran diambil dari BOM Engineering, tidak diketik manual.
                                            </small>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="col-12">
                            <small className="pcm-cell-sub">
                                Lokasi shop/field ditentukan otomatis dari jenis pekerjaan yang dipilih.
                            </small>
                        </div>
                    </div>
                </JointModal>
            )}

            {selectedJoint && (
                <JointModal
                    title={`Ubah ${erectionTypeLabel(selectedJoint.erection_type)} · ${jointLabel(selectedJoint)} Seq ${selectedJoint.seq ?? '-'}`}
                    subtitle={selectedJoint.drawing_no}
                    error={error}
                    onClose={() => setSelectedJoint(null)}
                    onSubmit={handleUpdate}
                    submitting={loading}
                    submitLabel="Simpan Perubahan"
                >
                    <RepairReasonPanel joint={selectedJoint} formatDate={formatDateId} />
                    <div className="mb-3">
                        <label className="form-label small fw-semibold">Status Tahapan Joint</label>
                        <PcmSelect
                            value={editData.status}
                            onChange={e => setEditData({ ...editData, status: e.target.value })}
                            disabled={jointStatusOptions(selectedJoint).length <= 1}
                        >
                            {jointStatusOptions(selectedJoint).map(status => (
                                <option key={status} value={status}>
                                    {JOINT_STATUS_LABELS[status] || status}
                                </option>
                            ))}
                        </PcmSelect>
                        <small className="pcm-cell-sub d-block">
                            Pilihan status mengikuti izin role dan tahap joint saat ini.
                            {selectedBolted && ' Sambungan bolted tidak melewati tahap pengelasan.'}
                        </small>
                    </div>
                    {!selectedBolted && (
                        <>
                            <div className="row g-2 mb-3">
                                <div className="col-6">
                                    <MasterSelect
                                        category="welder"
                                        label="Welder Lapangan"
                                        value={editData.welder}
                                        onChange={e => setEditData({ ...editData, welder: e.target.value })}
                                        masters={masters}
                                    />
                                </div>
                                <div className="col-6">
                                    <MasterSelect
                                        category="wps"
                                        label="WPS"
                                        value={editData.wps}
                                        onChange={e => setEditData({ ...editData, wps: e.target.value })}
                                        masters={masters}
                                    />
                                </div>
                            </div>
                            <div className="row g-2 mb-3">
                                <div className="col-6">
                                    <label className="form-label small fw-semibold">Tanggal Fit-Up</label>
                                    <input
                                        type="date"
                                        className="form-control"
                                        value={editData.fit_date}
                                        onChange={e => setEditData({ ...editData, fit_date: e.target.value })}
                                    />
                                </div>
                                <div className="col-6">
                                    <label className="form-label small fw-semibold">Tanggal Pengelasan</label>
                                    <input
                                        type="date"
                                        className="form-control"
                                        value={editData.weld_date}
                                        onChange={e => setEditData({ ...editData, weld_date: e.target.value })}
                                    />
                                </div>
                            </div>
                        </>
                    )}

                    <ConstructionChecklistSection
                        editData={editData}
                        setEditData={setEditData}
                        showWelding={!selectedBolted}
                        masters={masters}
                    />
                </JointModal>
            )}
        </div>
    );
}
