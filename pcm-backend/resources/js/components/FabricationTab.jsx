import React, { useMemo, useState } from 'react';
import { api } from '../api';
import { can } from '../auth';
import { formatDateId, toDateInput } from '../dates';
import { PcmSelect } from './SearchSelect';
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
import { ConstructionPageHeader, IsoFilter, JointModal, JointStatusChip, RepairChip, RepairReasonPanel, useIsoFilter } from './construction/jointUi';

// Kolom nyata joints: drawing_no, line_no, spool_no, seq, item_a, spec_a, item_b, spec_b,
// size_in, shop_field ('Shop'/'Field'), joint_type, method, wps, welder, fit_date, weld_date, visual, status.
const isShop = j => (j.shop_field || '').toLowerCase() === 'shop';
export const jointLabel = j => j.spool_no || `#${j.seq ?? j.id}`;

const matchesSearch = (joint, query) => {
    if (!query) return true;
    return [joint.drawing_no, joint.line_no, joint.spool_no, joint.welder, joint.item_a, joint.item_b]
        .some(value => String(value || '').toLowerCase().includes(query))
        || String(joint.seq ?? '').includes(query);
};

export function FabricationTab({ joints, user, onReload, projectSwitcher = null }) {
    const [search, setSearch] = useState('');
    const [selectedJoint, setSelectedJoint] = useState(null);
    const [editData, setEditData] = useState({
        status: '',
        welder: '',
        wps: '',
        fit_date: '',
        weld_date: '',
    });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const canEdit = can(user, 'joint.write');
    const masters = useJointMasters();

    const shopJoints = useMemo(() => (joints || []).filter(isShop), [joints]);
    const isoFilter = useIsoFilter(shopJoints);
    const isoJoints = isoFilter.scoped;
    const filtered = useMemo(() => {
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

    const closeEdit = () => setSelectedJoint(null);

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

    return (
        <div>
            <ConstructionPageHeader
                title="Construction Shop"
                description="Fabrikasi spool di bengkel (shop weld): fit-up, welder, dan tanggal pengelasan per joint."
                actions={(
                    <>
                        <button
                            type="button"
                            className="btn btn-outline-primary btn-sm"
                            onClick={() => downloadConstructionCsv(filtered, 'construction-shop.csv', 'Data Construction Shop')}
                            disabled={filtered.length === 0}
                        >
                            Export CSV
                        </button>
                        {!canEdit && <span className="pcm-chip pcm-chip--neutral">Mode baca</span>}
                    </>
                )}
            />

            <ConstructionKpiCards items={isoJoints} readyLabel="Siap kirim ke lapangan" scopeNote={isoFilter.iso ? `Isometrik ${isoFilter.iso}` : 'Pada project aktif'} />

            <div className="pcm-toolbar mb-3">
                <div className="pcm-toolbar__grow">
                    <input
                        type="search"
                        className="form-control form-control-sm"
                        style={{ maxWidth: '26rem' }}
                        placeholder="Cari drawing, line, spool, seq, welder, atau komponen"
                        aria-label="Cari joint Construction Shop"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                    <IsoFilter {...isoFilter} total={shopJoints.length} />
                    {projectSwitcher}
                </div>
                <span className="pcm-cell-sub">
                    Menampilkan <strong>{filtered.length}</strong> dari {shopJoints.length} joint
                    {isoFilter.iso ? ` · isometrik ${isoFilter.iso}` : ''}
                </span>
            </div>

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: '900px' }}>
                        <thead>
                            <tr>
                                <th className="ps-3">Joint</th>
                                <th>Komponen</th>
                                <th>Welder</th>
                                <th>Fit-up / Weld</th>
                                <th>Status</th>
                                <th>Repair</th>
                                <th className="text-end pe-3">Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filtered.map(j => (
                                <tr key={j.id}>
                                    <td className="ps-3">
                                        <div className="fw-bold text-dark pcm-code">{jointLabel(j)} · Seq {j.seq ?? '-'}</div>
                                        <div className="pcm-cell-sub pcm-code">{j.drawing_no} · {j.line_no || 'tanpa line'}</div>
                                    </td>
                                    <td>
                                        <div className="text-truncate" style={{ maxWidth: '16rem' }} title={`${j.item_a || '-'} ke ${j.item_b || '-'}`}>
                                            {j.item_a || '-'} &rarr; {j.item_b || '-'}
                                        </div>
                                        <div className="pcm-cell-sub">{formatJointSpec(j) || '-'} · {j.joint_type || 'BW'}</div>
                                    </td>
                                    <td className="pcm-code">{j.welder || '-'}</td>
                                    <td>
                                        <div>{formatDateId(j.fit_date)}</div>
                                        <div className="pcm-cell-sub">{formatDateId(j.weld_date)}</div>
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
                            {filtered.length === 0 && (
                                <tr>
                                    <td colSpan="7" className="text-center py-4 pcm-cell-sub">
                                        {shopJoints.length === 0
                                            ? 'Belum ada joint shop weld di project ini. Joint dibuat otomatis dari Welding Map Engineering.'
                                            : 'Tidak ada joint yang cocok dengan pencarian atau filter isometrik.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {selectedJoint && (
                <JointModal
                    title={`Ubah Joint ${jointLabel(selectedJoint)} · Seq ${selectedJoint.seq ?? '-'}`}
                    subtitle={selectedJoint.drawing_no}
                    error={error}
                    onClose={closeEdit}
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
                        <small className="pcm-cell-sub">
                            Pilihan status mengikuti izin role dan tahap joint saat ini.
                        </small>
                    </div>
                    <div className="row g-2 mb-3">
                        <div className="col-6">
                            <MasterSelect
                                category="welder"
                                label="Welder ID / Stencil"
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

                    <ConstructionChecklistSection editData={editData} setEditData={setEditData} masters={masters} />
                </JointModal>
            )}
        </div>
    );
}
