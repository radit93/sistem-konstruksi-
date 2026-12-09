import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { confirmDelete } from '../../confirm';
import { PcmSelect } from '../SearchSelect';
import { backdropProps, useModalDismiss } from './useModalDismiss';

const emptyReturn = { material_issuing_id: '', qty: '', condition: 'GOOD', reason: '' };
const emptyAdjustment = { material_storing_id: '', qty_delta: '', reason: '', notes: '' };

const asRows = (value) => (Array.isArray(value) ? value : []);
const formatQty = (value) => (parseFloat(value) || 0).toLocaleString('id-ID');

export function MaterialInventorySection({ activeProjectId, user, projects = [], onToast }) {
    const [returns, setReturns] = useState([]);
    const [adjustments, setAdjustments] = useState([]);
    const [error, setError] = useState('');
    const [issuings, setIssuings] = useState([]);
    const [storings, setStorings] = useState([]);
    const [busy, setBusy] = useState(false);
    const [modal, setModal] = useState(null); // 'return' | 'adjustment'
    const [formError, setFormError] = useState('');
    const [returnForm, setReturnForm] = useState(emptyReturn);
    const [adjustmentForm, setAdjustmentForm] = useState(emptyAdjustment);

    const canWrite = can(user, 'stock.write');
    const project = projects.find((item) => String(item.id) === String(activeProjectId));

    const load = useCallback(async () => {
        setError('');
        try {
            const query = `?project_id=${encodeURIComponent(activeProjectId)}`;
            const [returnRows, adjustmentRows, issuingRows, storingRows] = await Promise.all([
                api.get(`/material-returns${query}`),
                api.get(`/material-adjustments${query}`),
                canWrite ? api.get('/material-issuings') : [],
                canWrite ? api.get('/material-storings') : [],
            ]);
            const inProject = (row) => String(row.project_id) === String(activeProjectId);
            setReturns(asRows(returnRows));
            setAdjustments(asRows(adjustmentRows));
            setIssuings(asRows(issuingRows).filter(inProject));
            setStorings(asRows(storingRows).filter(inProject));
        } catch (err) {
            setError(err.message || 'Gagal memuat transaksi inventory.');
        }
    }, [activeProjectId, canWrite]);

    useEffect(() => { load(); }, [load]);

    // Issuing yang masih bisa diretur beserta sisa qty-nya.
    const returnableIssuings = useMemo(() => {
        const returned = new Map();
        returns.forEach((row) => {
            const key = String(row.material_issuing_id);
            returned.set(key, (returned.get(key) || 0) + (parseFloat(row.qty) || 0));
        });
        return issuings
            .filter((row) => row.status === 'ISSUED' && row.material_storing_id)
            .map((row) => ({
                ...row,
                remaining: Math.round(((parseFloat(row.qty) || 0) - (returned.get(String(row.id)) || 0)) * 100) / 100,
            }))
            .filter((row) => row.remaining > 0);
    }, [issuings, returns]);

    const selectedIssuing = returnableIssuings.find((row) => String(row.id) === String(returnForm.material_issuing_id));
    const selectedStock = storings.find((row) => String(row.id) === String(adjustmentForm.material_storing_id));

    const ACTION_ERRORS = {
        approve: 'Gagal menyetujui adjustment.',
        reject: 'Gagal menolak adjustment.',
        cancel: 'Gagal membatalkan adjustment.',
    };

    const decide = async (id, action) => {
        if (action === 'cancel' && !(await confirmDelete(
            'Batalkan pengajuan adjustment ini? Stok tidak berubah dan pengajuan tidak bisa diaktifkan lagi.',
            { confirmLabel: 'Batalkan Pengajuan', cancelLabel: 'Kembali' },
        ))) {
            return;
        }
        setBusy(true);
        setError('');
        try {
            await api.post(`/material-adjustments/${id}/${action}`, {});
            await load();
            if (onToast) onToast();
        } catch (err) {
            setError(err.message || ACTION_ERRORS[action]);
        } finally {
            setBusy(false);
        }
    };

    const openModal = (kind) => {
        setFormError('');
        setReturnForm(emptyReturn);
        setAdjustmentForm(emptyAdjustment);
        setModal(kind);
    };

    const validateForm = () => {
        if (modal === 'return') {
            const qty = parseFloat(returnForm.qty) || 0;
            if (!selectedIssuing) return 'Pilih bukti issuing yang diretur.';
            if (qty <= 0) return 'Qty return harus lebih dari nol.';
            if (qty > selectedIssuing.remaining) {
                return `Qty return melebihi sisa ${formatQty(selectedIssuing.remaining)} ${selectedIssuing.unit}.`;
            }
            return '';
        }
        const delta = parseFloat(adjustmentForm.qty_delta) || 0;
        if (!selectedStock) return 'Pilih lot stok yang dikoreksi.';
        if (delta === 0) return 'Selisih qty tidak boleh nol.';
        if ((parseFloat(selectedStock.balance) || 0) + delta < 0) return 'Koreksi membuat saldo stok negatif.';
        return '';
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        const invalid = validateForm();
        setFormError(invalid);
        if (invalid) return;

        const isReturn = modal === 'return';
        setBusy(true);
        try {
            await api.post(isReturn ? '/material-returns' : '/material-adjustments', {
                ...(isReturn ? returnForm : adjustmentForm),
                project_id: Number(activeProjectId),
            });
            setModal(null);
            await load();
            if (onToast) onToast();
        } catch (err) {
            setFormError(err.message || (isReturn ? 'Gagal menyimpan material return.' : 'Gagal mengajukan adjustment.'));
        } finally {
            setBusy(false);
        }
    };

    // Modal ditutup lewat tombol, Esc, atau klik backdrop (acuan Engineering).
    useModalDismiss(Boolean(modal), () => setModal(null));

    return (
        <div>
            {/* Header Title & Subtitle */}
            <div className="mb-4">
                <h2 className="h3 fw-bolder text-dark mb-0" style={{ letterSpacing: '-0.02em' }}>
                    Material Return & Stock Adjustment
                </h2>
                <p className="text-muted small mt-1 mb-0">
                    {project ? [project.job_no, project.name].filter(Boolean).join(' - ') : `Project #${activeProjectId}`} · Koreksi stok harus melalui transaksi dan approval yang ketat.
                </p>
            </div>

            {error && <div className="alert alert-danger">{error}</div>}

            <div className="pcm-card mb-4">
                <div className="card-header bg-light border-bottom p-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                    <div className="fw-bold text-dark">Material Return</div>
                    {canWrite && (
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => openModal('return')}>
                            + Input Return
                        </button>
                    )}
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th className="px-3">No</th>
                                <th>Issuing</th>
                                <th>Qty</th>
                                <th>Kondisi</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {returns.length === 0 ? (
                                <tr>
                                    <td colSpan="5" className="text-center text-muted py-4">Belum ada material return.</td>
                                </tr>
                            ) : (
                                returns.map((row) => (
                                    <tr key={row.id}>
                                        <td className="px-3 fw-bold font-monospace text-dark">{row.return_no}</td>
                                        <td className="text-muted small">{row.issuing?.issue_no || '-'}</td>
                                        <td className="fw-semibold text-dark">{row.qty} {row.unit}</td>
                                        <td>
                                            <span className={`pcm-chip ${row.condition === 'GOOD' ? 'pcm-chip--success' : 'pcm-chip--warning'}`}>
                                                {row.condition}
                                            </span>
                                        </td>
                                        <td>
                                            <span className="pcm-chip pcm-chip--neutral">{row.status}</span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="pcm-card">
                <div className="card-header bg-light border-bottom p-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                    <div className="fw-bold text-dark">Stock Adjustment</div>
                    {canWrite && (
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => openModal('adjustment')}>
                            + Ajukan Adjustment
                        </button>
                    )}
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th className="px-3">No</th>
                                <th>Stok / Item</th>
                                <th>Delta</th>
                                <th>Alasan</th>
                                <th>Status</th>
                                <th className="text-end px-3">Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            {adjustments.length === 0 ? (
                                <tr>
                                    <td colSpan="6" className="text-center text-muted py-4">Belum ada adjustment.</td>
                                </tr>
                            ) : (
                                adjustments.map((row) => (
                                    <tr key={row.id}>
                                        <td className="px-3 fw-bold font-monospace text-dark">{row.adjustment_no}</td>
                                        <td>
                                            <div className="fw-semibold text-dark">{row.storing?.item_name || '-'}</div>
                                            <div className="text-muted small font-monospace">{row.storing?.standard_code || ''}</div>
                                        </td>
                                        <td>
                                            <span className={`fw-bold ${row.qty_delta >= 0 ? 'text-success' : 'text-danger'}`}>
                                                {row.qty_delta > 0 ? `+${row.qty_delta}` : row.qty_delta}
                                            </span>
                                        </td>
                                        <td className="text-muted small">{row.reason}</td>
                                        <td>
                                            <span className={`pcm-chip ${row.status === 'APPROVED' ? 'pcm-chip--success' : row.status === 'REJECTED' ? 'pcm-chip--danger' : row.status === 'CANCELLED' ? 'pcm-chip--neutral' : 'pcm-chip--warning'}`}>
                                                {row.status}
                                            </span>
                                        </td>
                                        <td className="text-end px-3">
                                            {/* can_approve dari server: izin approve adjustment dan bukan pengaju sendiri. */}
                                            {row.can_approve && (
                                                <div className="d-inline-flex gap-2">
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-success"
                                                        disabled={busy}
                                                        onClick={() => decide(row.id, 'approve')}
                                                    >
                                                        Approve
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-danger"
                                                        disabled={busy}
                                                        onClick={() => decide(row.id, 'reject')}
                                                    >
                                                        Reject
                                                    </button>
                                                </div>
                                            )}
                                            {/* Pengaju menarik pengajuannya sendiri; keputusan approve/reject tetap milik orang lain. */}
                                            {canWrite && row.can_cancel && (
                                                <div className="d-inline-flex align-items-center gap-2 ms-2">
                                                    {!row.can_approve && <span className="text-muted small">Menunggu approver lain</span>}
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-secondary"
                                                        disabled={busy}
                                                        onClick={() => decide(row.id, 'cancel')}
                                                    >
                                                        Batalkan
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {modal && (
                <div className="modal show d-block pcm-modal" tabIndex="-1" {...backdropProps(() => setModal(null))}>
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content pcm-modal-content">
                            <div className="modal-header bg-white border-bottom px-4 py-3">
                                <h5 className="modal-title fw-bold text-dark">
                                    {modal === 'return' ? 'Input Material Return' : 'Ajukan Stock Adjustment'}
                                </h5>
                                <button type="button" className="btn-close" aria-label="Tutup" onClick={() => setModal(null)}></button>
                            </div>
                            <form onSubmit={handleSubmit}>
                                <div className="modal-body p-4">
                                    {formError && <div className="alert alert-danger py-2 mb-3 small">{formError}</div>}

                                    {modal === 'return' ? (
                                        <div className="row g-3">
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">Bukti Issuing</label>
                                                <PcmSelect
                                                    value={returnForm.material_issuing_id}
                                                    onChange={(e) => setReturnForm({ ...returnForm, material_issuing_id: e.target.value })}
                                                    emptyText="Belum ada issuing yang bisa diretur di project ini"
                                                >
                                                    <option value="">-- Pilih bukti issuing --</option>
                                                    {returnableIssuings.map((row) => (
                                                        <option key={row.id} value={row.id}>
                                                            {`${row.issue_no} - ${row.item_name} (sisa ${formatQty(row.remaining)} ${row.unit})`}
                                                        </option>
                                                    ))}
                                                </PcmSelect>
                                            </div>
                                            <div className="col-6">
                                                <label className="form-label small fw-semibold text-secondary">
                                                    Qty Return{selectedIssuing ? ` (${selectedIssuing.unit})` : ''}
                                                </label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    min="0.01"
                                                    max={selectedIssuing?.remaining}
                                                    className="form-control"
                                                    required
                                                    value={returnForm.qty}
                                                    onChange={(e) => setReturnForm({ ...returnForm, qty: e.target.value })}
                                                />
                                            </div>
                                            <div className="col-6">
                                                <label className="form-label small fw-semibold text-secondary">Kondisi</label>
                                                <PcmSelect
                                                    searchable={false}
                                                    clearable={false}
                                                    value={returnForm.condition}
                                                    onChange={(e) => setReturnForm({ ...returnForm, condition: e.target.value })}
                                                >
                                                    <option value="GOOD">GOOD (kembali ke stok)</option>
                                                    <option value="DAMAGED">DAMAGED (rusak)</option>
                                                    <option value="SCRAP">SCRAP</option>
                                                </PcmSelect>
                                            </div>
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">Alasan</label>
                                                <textarea
                                                    className="form-control"
                                                    rows="2"
                                                    maxLength={2000}
                                                    value={returnForm.reason}
                                                    onChange={(e) => setReturnForm({ ...returnForm, reason: e.target.value })}
                                                ></textarea>
                                                <div className="form-text">Hanya kondisi GOOD yang menambah saldo stok.</div>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="row g-3">
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">Lot Stok</label>
                                                <PcmSelect
                                                    value={adjustmentForm.material_storing_id}
                                                    onChange={(e) => setAdjustmentForm({ ...adjustmentForm, material_storing_id: e.target.value })}
                                                    emptyText="Belum ada lot stok di project ini"
                                                >
                                                    <option value="">-- Pilih lot stok --</option>
                                                    {storings.map((row) => (
                                                        <option key={row.id} value={row.id}>
                                                            {`${row.item_code} - ${row.item_name} (saldo ${formatQty(row.balance)} ${row.unit})`}
                                                        </option>
                                                    ))}
                                                </PcmSelect>
                                            </div>
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">
                                                    Selisih Qty{selectedStock ? ` (${selectedStock.unit})` : ''}
                                                </label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    className="form-control"
                                                    required
                                                    placeholder="Contoh: 5 untuk menambah, -5 untuk mengurangi"
                                                    value={adjustmentForm.qty_delta}
                                                    onChange={(e) => setAdjustmentForm({ ...adjustmentForm, qty_delta: e.target.value })}
                                                />
                                            </div>
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">Alasan</label>
                                                <input
                                                    type="text"
                                                    className="form-control"
                                                    required
                                                    maxLength={128}
                                                    placeholder="Contoh: Selisih stock opname"
                                                    value={adjustmentForm.reason}
                                                    onChange={(e) => setAdjustmentForm({ ...adjustmentForm, reason: e.target.value })}
                                                />
                                            </div>
                                            <div className="col-12">
                                                <label className="form-label small fw-semibold text-secondary">Catatan</label>
                                                <textarea
                                                    className="form-control"
                                                    rows="2"
                                                    maxLength={2000}
                                                    value={adjustmentForm.notes}
                                                    onChange={(e) => setAdjustmentForm({ ...adjustmentForm, notes: e.target.value })}
                                                ></textarea>
                                                <div className="form-text">Saldo baru berubah setelah pengajuan disetujui.</div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                                <div className="modal-footer bg-light border-top px-4 py-3">
                                    <button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Batal</button>
                                    <button type="submit" className="btn btn-primary" disabled={busy}>
                                        {busy ? 'Menyimpan...' : 'Simpan'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
