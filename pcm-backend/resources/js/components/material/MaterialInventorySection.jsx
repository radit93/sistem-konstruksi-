import React, { useEffect, useState } from 'react';
import { api } from '../../api';

export function MaterialInventorySection({ activeProjectId, user }) {
    const [returns, setReturns] = useState([]);
    const [adjustments, setAdjustments] = useState([]);
    const [error, setError] = useState('');
    const canWrite = user?.permissions?.includes?.('stock.write') || user?.role === 'superadmin';

    const load = async () => {
        try {
            const query = `?project_id=${encodeURIComponent(activeProjectId)}`;
            const [returnRows, adjustmentRows] = await Promise.all([
                api.get(`/material-returns${query}`),
                api.get(`/material-adjustments${query}`),
            ]);
            setReturns(Array.isArray(returnRows) ? returnRows : []);
            setAdjustments(Array.isArray(adjustmentRows) ? adjustmentRows : []);
        } catch (err) {
            setError(err.message || 'Gagal memuat transaksi inventory.');
        }
    };

    useEffect(() => { load(); }, [activeProjectId]);

    const approve = async (id) => {
        try {
            await api.post(`/material-adjustments/${id}/approve`, {});
            await load();
        } catch (err) { setError(err.message || 'Gagal menyetujui adjustment.'); }
    };

    return (
        <div>
            {/* Header Title & Subtitle */}
            <div className="mb-4">
                <h2 className="h3 fw-bolder text-dark mb-0" style={{ letterSpacing: '-0.02em' }}>
                    Material Return & Stock Adjustment
                </h2>
                <p className="text-muted small mt-1 mb-0">
                    Project #{activeProjectId} · Koreksi stok harus melalui transaksi dan approval yang ketat.
                </p>
            </div>

            {error && <div className="alert alert-danger">{error}</div>}

            <div className="pcm-card mb-4">
                <div className="card-header bg-light border-bottom p-3">
                    <div className="fw-bold text-dark">Material Return</div>
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0">
                        <thead className="table-light text-muted text-uppercase" style={{ fontSize: '0.78rem', letterSpacing: '0.5px' }}>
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
                                            <span className={`badge ${row.condition === 'GOOD' ? 'bg-success' : 'bg-warning text-dark'}`}>
                                                {row.condition}
                                            </span>
                                        </td>
                                        <td>
                                            <span className="badge bg-light text-dark border">{row.status}</span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="pcm-card">
                <div className="card-header bg-light border-bottom p-3">
                    <div className="fw-bold text-dark">Stock Adjustment</div>
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0">
                        <thead className="table-light text-muted text-uppercase" style={{ fontSize: '0.78rem', letterSpacing: '0.5px' }}>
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
                                            <span className={`badge ${row.status === 'APPROVED' ? 'bg-success' : row.status === 'REJECTED' ? 'bg-danger' : 'bg-warning text-dark'}`}>
                                                {row.status}
                                            </span>
                                        </td>
                                        <td className="text-end px-3">
                                            {canWrite && row.status === 'PENDING' && (user?.role === 'superadmin' || Number(row.requested_by) !== Number(user?.id)) && (
                                                <button 
                                                    className="btn btn-sm btn-outline-success" 
                                                    onClick={() => approve(row.id)}
                                                >
                                                    Approve
                                                </button>
                                            )}
                                            {canWrite && row.status === 'PENDING' && Number(row.requested_by) === Number(user?.id) && user?.role !== 'superadmin' && (
                                                <span className="text-muted small">Menunggu approver lain</span>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
