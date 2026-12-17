import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { clearJointMasterCache } from '../ConstructionChecklist';
import { QC_PAGE_SIZE, QcPrimaryButton, QcSearch, TablePagination } from './QcLayout';

/**
 * Welder List QA/QC: lihat welder yang sudah terdaftar dan daftarkan welder
 * baru (master Welder di system_parameters). Ubah, nonaktifkan, dan hapus
 * tetap lewat Master Parameter oleh admin (keputusan user 2026-12-17).
 */
export function QcWelderList({ user }) {
    const canAdd = can(user, 'inspection.write');
    const [welders, setWelders] = useState(null); // null = sedang memuat
    const [loadError, setLoadError] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [form, setForm] = useState(null); // { name, description } saat form tambah terbuka
    const [formError, setFormError] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setLoadError('');
        try {
            const rows = (await api.get('/system-parameters')) || [];
            setWelders(rows
                .filter((row) => row.category === 'welder')
                .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })));
        } catch (err) {
            setLoadError(err.message || 'Daftar welder tidak dapat dimuat.');
            setWelders([]);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = welders || [];
        if (!q) return list;
        return list.filter((row) => `${row.name} ${row.description || ''}`.toLowerCase().includes(q));
    }, [welders, search]);

    useEffect(() => {
        setPage(1);
    }, [search]);

    const totalPages = Math.max(1, Math.ceil(shown.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const paged = shown.slice((safePage - 1) * QC_PAGE_SIZE, safePage * QC_PAGE_SIZE);

    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        setFormError('');
        try {
            await api.post('/system-parameters', {
                category: 'welder',
                name: form.name.trim(),
                description: form.description.trim() || null,
                is_active: true,
            });
            // Initial Check memakai cache master; kosongkan supaya welder baru langsung bisa dipilih.
            clearJointMasterCache();
            notify(`Welder ${form.name.trim()} terdaftar.`);
            setForm(null);
            setSearch('');
            load();
        } catch (err) {
            setFormError(err.message || 'Welder gagal disimpan.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                <QcSearch value={search} onChange={setSearch} placeholder="Cari stamp atau keterangan welder..." />
                {canAdd && !form && (
                    <QcPrimaryButton onClick={() => { setForm({ name: '', description: '' }); setFormError(''); }}>
                        + Welder
                    </QcPrimaryButton>
                )}
            </div>

            {form && (
                <form className="pcm-card p-3 mb-4" onSubmit={submit} aria-label="Daftarkan welder baru">
                    <div className="row g-3 align-items-end">
                        <div className="col-12 col-md-3">
                            <label className="form-label pcm-form-label" htmlFor="qc-welder-name">Welder Stamp</label>
                            <input
                                id="qc-welder-name"
                                className="form-control pcm-code"
                                required
                                maxLength={128}
                                autoFocus
                                placeholder="mis. W-012"
                                value={form.name}
                                onChange={(e) => setForm({ ...form, name: e.target.value })}
                            />
                        </div>
                        <div className="col-12 col-md">
                            <label className="form-label pcm-form-label" htmlFor="qc-welder-desc">Keterangan</label>
                            <input
                                id="qc-welder-desc"
                                className="form-control"
                                maxLength={255}
                                placeholder="mis. Budi, SMAW 6G"
                                value={form.description}
                                onChange={(e) => setForm({ ...form, description: e.target.value })}
                            />
                        </div>
                        <div className="col-12 col-md-auto d-flex gap-2">
                            <button type="button" className="btn btn-outline-secondary" onClick={() => setForm(null)} disabled={saving}>
                                Batal
                            </button>
                            <button type="submit" className="btn btn-primary d-inline-flex align-items-center gap-2" disabled={saving} aria-busy={saving}>
                                {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
                                Simpan
                            </button>
                        </div>
                    </div>
                    {formError && <div className="text-danger small mt-2" role="alert">{formError}</div>}
                </form>
            )}

            {welders === null ? (
                <div className="pcm-state" role="status">
                    <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                    Memuat daftar welder...
                </div>
            ) : loadError ? (
                <div className="alert alert-danger" role="alert">{loadError}</div>
            ) : shown.length === 0 ? (
                <div className="pcm-state">
                    <p className="pcm-state__title">{search ? 'Tidak ada welder yang cocok' : 'Belum ada welder terdaftar'}</p>
                    {!search && canAdd && <p className="pcm-state__text">Tekan "+ Welder" untuk mendaftarkan welder pertama.</p>}
                </div>
            ) : (
                <div className="pcm-card">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th scope="col" className="text-center" style={{ width: '64px' }}><span className="pcm-th-title">No</span></th>
                                    <th scope="col" style={{ width: '24%' }}><span className="pcm-th-title">Welder Stamp</span></th>
                                    <th scope="col"><span className="pcm-th-title">Keterangan</span></th>
                                    <th scope="col" className="text-center" style={{ width: '120px' }}><span className="pcm-th-title">Status</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {paged.map((row, index) => (
                                    <tr key={row.id}>
                                        <td className="text-center pcm-cell-sub">{(safePage - 1) * QC_PAGE_SIZE + index + 1}</td>
                                        <td className="fw-bold pcm-code">{row.name}</td>
                                        <td className="pcm-cell-sub">{row.description || '-'}</td>
                                        <td className="text-center">
                                            <span className={`pcm-chip pcm-chip--${row.is_active ? 'success' : 'danger'}`}>
                                                {row.is_active ? 'Aktif' : 'Nonaktif'}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination page={safePage} totalItems={shown.length} unit="welder" onPageChange={setPage} />
                </div>
            )}
        </div>
    );
}
