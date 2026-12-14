import React, { useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { localDate } from '../../dates';
import { MasterSelect, useJointMasters } from '../ConstructionChecklist';

/*
 * D-9 (b): antrean persetujuan fit-up QA/QC. Fabrication mengajukan fit-up dengan
 * mengisi Tanggal Fit-Up pada joint berstatus ISSUED; QC menyetujui (joint jadi
 * FITUP_OK, Welder & Welding Date terbuka) atau menolak dengan alasan.
 */

const today = () => localDate();
const formatDate = (value) => {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '-';
};

/** Joint yang menunggu keputusan fit-up QC (sudah diajukan atau belum). */
export const fitupQueueOf = (joints) => (joints || []).filter((j) => String(j.status || '').toUpperCase() === 'ISSUED');

export function QcFitupApproval({ joints = [], canEdit = false, onChanged }) {
    const masters = useJointMasters();
    const [showAll, setShowAll] = useState(false);
    const [openId, setOpenId] = useState(null);
    const [form, setForm] = useState({ decision: 'APPROVED', fitup_inspector: '', fitup_inspection_date: today(), fitup_qc_note: '' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const queue = useMemo(() => fitupQueueOf(joints)
        .filter((j) => showAll || j.fit_date)
        .sort((a, b) => String(a.fit_date || '9999').localeCompare(String(b.fit_date || '9999'))
            || String(a.drawing_no || '').localeCompare(String(b.drawing_no || ''), undefined, { numeric: true })),
    [joints, showAll]);

    const open = (joint, decision) => {
        setError('');
        setOpenId(joint.id);
        setForm({ decision, fitup_inspector: joint.fitup_inspector || '', fitup_inspection_date: today(), fitup_qc_note: '' });
    };

    const submit = async (joint) => {
        setError('');
        setBusy(true);
        try {
            await api.post(`/joints/${joint.id}/fitup-approval`, form);
            notify(form.decision === 'APPROVED'
                ? `Fit-up ${joint.drawing_no} ${joint.spool_no || ''} J-${String(joint.seq || '').padStart(2, '0')} disetujui.`
                : 'Fit-up ditolak; Fabrication akan melihat alasannya.');
            setOpenId(null);
            onChanged?.();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan keputusan fit-up.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="pcm-card">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-3 border-bottom">
                <div>
                    <div className="fw-bold text-dark">Persetujuan Fit-up</div>
                    <div className="pcm-cell-sub">Joint ISSUED yang sudah diisi Tanggal Fit-Up oleh Fabrication. Welder &amp; Welding Date baru terbuka setelah disetujui.</div>
                </div>
                <div className="form-check mb-0">
                    <input className="form-check-input" type="checkbox" id="qc-fitup-all" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                    <label className="form-check-label small" htmlFor="qc-fitup-all">Tampilkan juga yang belum diajukan</label>
                </div>
            </div>
            <div className="table-responsive">
                <table className="table table-sm align-middle pcm-table mb-0">
                    <thead>
                        <tr>
                            <th className="ps-3">Drawing No</th>
                            <th>Spool / Joint</th>
                            <th>Material</th>
                            <th className="text-center">Fit Up Date</th>
                            <th>Status QC</th>
                            <th className="text-end pe-3">Aksi</th>
                        </tr>
                    </thead>
                    <tbody>
                        {queue.length === 0 && (
                            <tr><td colSpan={6} className="text-center pcm-cell-sub py-4">Tidak ada fit-up yang menunggu persetujuan.</td></tr>
                        )}
                        {queue.map((j) => (
                            <React.Fragment key={j.id}>
                                <tr>
                                    <td className="ps-3 pcm-code fw-bold">{j.drawing_no}</td>
                                    <td className="pcm-code">{[j.spool_no, `J-${String(j.seq || '').padStart(2, '0')}`].filter(Boolean).join(' / ')}</td>
                                    <td className="small">{[j.item_a, j.item_b].filter(Boolean).join(' – ') || '-'}</td>
                                    <td className="text-center pcm-code">{formatDate(j.fit_date)}</td>
                                    <td className="small">
                                        {j.fitup_qc_status === 'REJECTED'
                                            ? <span className="text-danger fw-bold" title={j.fitup_qc_note || ''}>Ditolak{j.fitup_qc_note ? `: ${j.fitup_qc_note}` : ''}</span>
                                            : (j.fit_date ? 'Menunggu QC' : 'Belum diajukan')}
                                    </td>
                                    <td className="text-end pe-3 text-nowrap">
                                        {canEdit && j.fit_date ? (
                                            <div className="d-inline-flex gap-2">
                                                <button type="button" className="btn btn-primary btn-sm fw-bold" onClick={() => open(j, 'APPROVED')}>Setujui</button>
                                                <button type="button" className="btn btn-outline-danger btn-sm fw-bold" onClick={() => open(j, 'REJECTED')}>Tolak</button>
                                            </div>
                                        ) : <span className="pcm-cell-sub">-</span>}
                                    </td>
                                </tr>
                                {openId === j.id && (
                                    <tr>
                                        <td colSpan={6} className="bg-light p-3">
                                            <div className="row g-2 align-items-end">
                                                <div className="col-12 col-md-4">
                                                    <MasterSelect category="qc_inspector" label="Inspector QC *" value={form.fitup_inspector} onChange={(e) => setForm({ ...form, fitup_inspector: e.target.value })} masters={masters} />
                                                </div>
                                                <div className="col-12 col-md-3">
                                                    <label className="form-label small fw-semibold" htmlFor={`qc-fitup-date-${j.id}`}>Tanggal Pemeriksaan *</label>
                                                    <input id={`qc-fitup-date-${j.id}`} type="date" className="form-control" min={String(j.fit_date || '').slice(0, 10)} value={form.fitup_inspection_date} onChange={(e) => setForm({ ...form, fitup_inspection_date: e.target.value })} />
                                                </div>
                                                <div className="col-12 col-md-5">
                                                    <label className="form-label small fw-semibold" htmlFor={`qc-fitup-note-${j.id}`}>{form.decision === 'REJECTED' ? 'Alasan Penolakan *' : 'Catatan'}</label>
                                                    <input id={`qc-fitup-note-${j.id}`} type="text" className="form-control" maxLength={255} value={form.fitup_qc_note} onChange={(e) => setForm({ ...form, fitup_qc_note: e.target.value })} placeholder={form.decision === 'REJECTED' ? 'Isi Alasan Penolakan' : 'Isi Catatan Bila Perlu'} />
                                                </div>
                                            </div>
                                            {error && <div className="text-danger small mt-2" role="alert">{error}</div>}
                                            <div className="d-flex justify-content-end gap-2 mt-2">
                                                <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={() => setOpenId(null)} disabled={busy}>Batal</button>
                                                <button type="button" className={`btn btn-sm fw-bold ${form.decision === 'REJECTED' ? 'btn-danger' : 'btn-primary'}`} onClick={() => submit(j)} disabled={busy}>
                                                    {busy ? 'Menyimpan...' : (form.decision === 'REJECTED' ? 'Tolak Fit-up' : 'Setujui Fit-up')}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </React.Fragment>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
