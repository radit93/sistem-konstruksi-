import React, { useMemo, useState } from 'react';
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
    formatNps,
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

const NPS_OPTIONS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24];

const emptyNewJoint = () => ({
    drawing_no: '',
    line_no: '',
    spool_no: '',
    seq: '',
    size_in: '',
    item_a: '',
    spec_a: '',
    item_b: '',
    spec_b: '',
    erection_type: 'ASSEMBLY',
    joint_type: 'BW'
});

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
        setCreateError('');
        setLoading(true);
        try {
            const payload = {
                ...newJoint,
                status: 'PLANNED',
                project_id: activeProjectId,
                seq: newJoint.seq === '' ? null : Number(newJoint.seq),
                size_in: newJoint.size_in === '' ? null : Number(newJoint.size_in),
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
    const fieldInput = (name, extra = {}) => (
        <input
            type="text"
            className="form-control"
            value={newJoint[name]}
            onChange={e => setNewJoint({ ...newJoint, [name]: e.target.value })}
            {...extra}
        />
    );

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
                >
                    <div className="row g-2">
                        <div className="col-12">
                            <label className="form-label small fw-semibold">Drawing Isometrik *</label>
                            <PcmSelect
                                value={newJoint.drawing_no}
                                onChange={e => {
                                    const drawing = projectDrawings.find(d => d.drawing_no === e.target.value);
                                    setNewJoint({ ...newJoint, drawing_no: e.target.value, line_no: drawing?.line_no || '' });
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
                        <div className="col-6">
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
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Spool No</label>
                            {fieldInput('spool_no', { placeholder: 'SP-01' })}
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Seq Joint</label>
                            <input
                                type="number"
                                min="1"
                                className="form-control"
                                value={newJoint.seq}
                                onChange={e => setNewJoint({ ...newJoint, seq: e.target.value })}
                            />
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Size (NPS)</label>
                            <PcmSelect
                                value={newJoint.size_in}
                                onChange={e => setNewJoint({ ...newJoint, size_in: e.target.value })}
                            >
                                <option value="">-- Pilih Size --</option>
                                {NPS_OPTIONS.map(nps => (
                                    <option key={nps} value={nps}>{formatNps(nps)}</option>
                                ))}
                            </PcmSelect>
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Item A</label>
                            {fieldInput('item_a', { placeholder: 'Pipe' })}
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Spec A</label>
                            {fieldInput('spec_a', { placeholder: 'A106-B' })}
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Item B</label>
                            {fieldInput('item_b', { placeholder: 'Elbow' })}
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Spec B</label>
                            {fieldInput('spec_b', { placeholder: 'A234-WPB' })}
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
