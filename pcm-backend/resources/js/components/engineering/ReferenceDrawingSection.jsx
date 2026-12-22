import React, { useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { localDate, formatDateId, toDateInput } from '../../dates';
import { confirmDelete } from '../../confirm';
import { ProjectPageHead } from '../ui/PageLayout';
import { TablePagination } from '../qaqc/QcLayout';
import { FilePreviewModal } from './FilePreviewModal';
import { SearchSelect, PcmSelect } from '../SearchSelect';
import { buildPlantAreaOptions } from '../masterParameters';
import { ActionGroup, DeleteAction, EditAction } from '../ActionIcons';

const TYPE_META = {
    GA: {
        section: 'General Arrangement Drawing',
        short: 'GA',
        addLabel: '+ Tambah GA Drawing',
        empty: 'Belum ada General Arrangement Drawing untuk project ini.',
        note: 'Daftar General Arrangement (GA) Drawing sebagai referensi tata letak pipa per area project.',
    },
    PID: {
        section: 'P&ID (Piping & Instrumentation Diagram)',
        short: 'P&ID',
        addLabel: '+ Tambah P&ID',
        empty: 'Belum ada P&ID untuk project ini.',
        note: 'Daftar Piping & Instrumentation Diagram (P&ID) sebagai acuan proses dan line untuk Isometric Drawing.',
    },
};

const emptyRefForm = () => ({
    drawing_no: '',
    title: '',
    area: '',
    sheet: 'Sheet 1 of 1',
    rev: '0',
    status: 'active',
    distributed_to: '',
    distribution_date: localDate(),
});

export function ReferenceDrawingSection({
    drawingType = 'GA',
    user,
    projects = [],
    drawings = [],
    systemParameters = [],
    activeProjectId = '',
    onReload,
}) {
    const meta = TYPE_META[drawingType] || TYPE_META.GA;
    const canWrite = can(user, 'drawing.write');
    const project = projects.find((p) => String(p.id) === String(activeProjectId));

    const [search, setSearch] = useState('');
    const [areaFilter, setAreaFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [page, setPage] = useState(1);

    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(emptyRefForm);
    const [file, setFile] = useState(null);
    const [busy, setBusy] = useState(false);
    const [formError, setFormError] = useState('');
    const [previewDrawing, setPreviewDrawing] = useState(null);

    const areaOptions = useMemo(
        () => buildPlantAreaOptions(systemParameters),
        [systemParameters]
    );

    const scopedDrawings = useMemo(() => (
        drawings.filter((d) => (
            String(d.project_id) === String(activeProjectId)
            && String(d.drawing_type || 'ISOMETRIC').toUpperCase() === drawingType
        ))
    ), [drawings, activeProjectId, drawingType]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return scopedDrawings.filter((d) => (
            (!areaFilter || d.area === areaFilter)
            && (!statusFilter || d.status === statusFilter)
            && (!q || [d.drawing_no, d.title, d.area, d.sheet, d.rev]
                .some((v) => String(v || '').toLowerCase().includes(q)))
        ));
    }, [scopedDrawings, search, areaFilter, statusFilter]);

    const pages = Math.max(1, Math.ceil(filtered.length / 15));
    const safe = Math.min(page, pages);
    const visible = filtered.slice((safe - 1) * 15, safe * 15);

    const openAdd = () => {
        setEditing(null);
        setForm(emptyRefForm());
        setFile(null);
        setFormError('');
        setShowModal(true);
    };

    const openEdit = (d) => {
        setEditing(d);
        setForm({
            drawing_no: d.drawing_no || '',
            title: d.title || '',
            area: d.area || '',
            sheet: d.sheet || 'Sheet 1 of 1',
            rev: d.rev || '0',
            status: d.status || 'active',
            distributed_to: d.distributed_to || '',
            distribution_date: toDateInput(d.distribution_date) || localDate(),
        });
        setFile(null);
        setFormError('');
        setShowModal(true);
    };

    const handleSave = async (e) => {
        e.preventDefault();
        setFormError('');
        if (!form.drawing_no.trim()) {
            setFormError(`Nomor ${meta.short} wajib diisi.`);
            return;
        }
        setBusy(true);
        try {
            const fd = new FormData();
            fd.append('project_id', String(activeProjectId));
            fd.append('drawing_type', drawingType);
            fd.append('drawing_no', form.drawing_no.trim());
            fd.append('title', form.title.trim());
            fd.append('area', form.area || '');
            fd.append('sheet', form.sheet.trim() || 'Sheet 1 of 1');
            fd.append('rev', form.rev.trim() || '0');
            fd.append('status', form.status || 'active');
            fd.append('distributed_to', form.distributed_to || '');
            fd.append('distribution_date', form.distribution_date || '');
            if (file) fd.append('file', file);

            if (editing) {
                fd.append('_method', 'PUT');
                await api.post(`/drawings/${editing.id}`, fd);
                notify(`${meta.short} ${form.drawing_no.trim()} diperbarui.`);
            } else {
                await api.post('/drawings', fd);
                notify(`${meta.short} ${form.drawing_no.trim()} ditambahkan.`);
            }
            setShowModal(false);
            if (onReload) await onReload();
        } catch (err) {
            setFormError(err.message || `Gagal menyimpan ${meta.short}.`);
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (d) => {
        const ok = await confirmDelete({
            title: `Hapus ${meta.short}`,
            message: `Hapus ${d.drawing_no}? Tautan referensi pada Isometric Drawing akan dilepas.`,
        });
        if (!ok) return;
        try {
            await api.delete(`/drawings/${d.id}`);
            notify(`${meta.short} ${d.drawing_no} dihapus.`);
            if (onReload) await onReload();
        } catch (err) {
            notify(err.message || `Gagal menghapus ${meta.short}.`);
        }
    };

    return (
        <div>
            <ProjectPageHead
                module="Engineering"
                section={meta.section}
                project={project}
                note={meta.note}
            />

            <div className="pcm-toolbar mb-3" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.625rem' }}>
                <div className="pcm-register-search" style={{ flex: '1 1 200px', minWidth: 180 }}>
                    <label className="form-label" htmlFor="ref-dwg-search">Cari nomor, judul, atau area</label>
                    <input
                        id="ref-dwg-search"
                        className="form-control"
                        type="search"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />
                </div>
                <div style={{ flex: '0 1 170px', minWidth: 150 }}>
                    <label className="form-label" htmlFor="ref-dwg-area">Plant Area</label>
                    <select
                        id="ref-dwg-area"
                        className="form-select"
                        value={areaFilter}
                        onChange={(e) => { setAreaFilter(e.target.value); setPage(1); }}
                    >
                        <option value="">Semua Area</option>
                        {areaOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </div>
                <div style={{ flex: '0 1 140px', minWidth: 130 }}>
                    <label className="form-label" htmlFor="ref-dwg-status">Status</label>
                    <select
                        id="ref-dwg-status"
                        className="form-select"
                        value={statusFilter}
                        onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                    >
                        <option value="">Semua</option>
                        <option value="active">Active</option>
                        <option value="hold">Hold</option>
                        <option value="superseded">Superseded</option>
                    </select>
                </div>
                {canWrite && (
                    <button type="button" className="btn btn-primary flex-shrink-0" onClick={openAdd}>
                        {meta.addLabel}
                    </button>
                )}
            </div>

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table pcm-table mb-0">
                        <thead>
                            <tr>
                                <th>Drawing No</th>
                                <th>Judul</th>
                                <th>Area</th>
                                <th>Sheet</th>
                                <th>Rev</th>
                                <th>Status</th>
                                <th>File PDF</th>
                                <th>Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            {!visible.length ? (
                                <tr><td colSpan="8">{meta.empty}</td></tr>
                            ) : visible.map((d) => (
                                <tr key={d.id}>
                                    <td className="pcm-code fw-semibold">{d.drawing_no}</td>
                                    <td>{d.title || '-'}</td>
                                    <td>{d.area || '-'}</td>
                                    <td>{d.sheet || '-'}</td>
                                    <td>Rev {d.rev ?? '0'}</td>
                                    <td>
                                        <span className={`pcm-chip ${d.status === 'active' ? 'pcm-chip--success' : 'pcm-chip--neutral'}`}>
                                            {d.status || 'active'}
                                        </span>
                                    </td>
                                    <td>
                                        {d.scan_path ? (
                                            <button
                                                type="button"
                                                className="btn btn-outline-primary btn-sm"
                                                onClick={() => setPreviewDrawing(d)}
                                            >
                                                Preview PDF
                                            </button>
                                        ) : (
                                            <span className="pcm-cell-sub">Belum ada file</span>
                                        )}
                                    </td>
                                    <td>
                                        {canWrite ? (
                                            <ActionGroup>
                                                <EditAction onClick={() => openEdit(d)} title={`Ubah ${meta.short}`} />
                                                <DeleteAction onClick={() => handleDelete(d)} title={`Hapus ${meta.short}`} />
                                            </ActionGroup>
                                        ) : (
                                            <span className="pcm-cell-sub">Mode baca</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <TablePagination page={safe} totalItems={filtered.length} onPageChange={setPage} />
            </div>

            {showModal && (
                <div className="modal d-block" tabIndex="-1" role="dialog" style={{ backgroundColor: 'rgba(15, 23, 42, 0.5)' }}>
                    <div className="modal-dialog modal-lg modal-dialog-centered">
                        <div className="modal-content">
                            <div className="modal-header">
                                <h5 className="modal-title fw-bold">
                                    {editing ? `Ubah ${meta.section}` : `Tambah ${meta.section}`}
                                </h5>
                                <button type="button" className="btn-close" onClick={() => setShowModal(false)} aria-label="Tutup" />
                            </div>
                            <form onSubmit={handleSave}>
                                <div className="modal-body">
                                    {formError && <div className="alert alert-danger">{formError}</div>}
                                    <div className="row g-3">
                                        <div className="col-md-6">
                                            <label className="form-label" htmlFor="ref-no">Nomor {meta.short} *</label>
                                            <input
                                                id="ref-no"
                                                className="form-control"
                                                value={form.drawing_no}
                                                onChange={(e) => setForm((p) => ({ ...p, drawing_no: e.target.value }))}
                                                placeholder={`Masukkan nomor ${meta.short}`}
                                                required
                                            />
                                        </div>
                                        <div className="col-md-6">
                                            <label className="form-label" htmlFor="ref-title">Judul Drawing</label>
                                            <input
                                                id="ref-title"
                                                className="form-control"
                                                value={form.title}
                                                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                                                placeholder="Judul atau deskripsi drawing"
                                            />
                                        </div>
                                        <div className="col-md-4">
                                            <label className="form-label" htmlFor="ref-area">Plant Area</label>
                                            <SearchSelect
                                                inputId="ref-area"
                                                options={areaOptions}
                                                value={form.area}
                                                onChange={(v) => setForm((p) => ({ ...p, area: v }))}
                                                placeholder="Pilih area"
                                                allowCustom
                                            />
                                        </div>
                                        <div className="col-md-4">
                                            <label className="form-label" htmlFor="ref-sheet">Sheet</label>
                                            <input
                                                id="ref-sheet"
                                                className="form-control"
                                                value={form.sheet}
                                                onChange={(e) => setForm((p) => ({ ...p, sheet: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-md-2">
                                            <label className="form-label" htmlFor="ref-rev">Rev</label>
                                            <input
                                                id="ref-rev"
                                                className="form-control"
                                                value={form.rev}
                                                onChange={(e) => setForm((p) => ({ ...p, rev: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-md-2">
                                            <label className="form-label" htmlFor="ref-status">Status</label>
                                            <PcmSelect
                                                inputId="ref-status"
                                                value={form.status}
                                                onChange={(v) => setForm((p) => ({ ...p, status: v }))}
                                                options={[
                                                    { value: 'active', label: 'Active' },
                                                    { value: 'hold', label: 'Hold' },
                                                    { value: 'superseded', label: 'Superseded' },
                                                ]}
                                            />
                                        </div>
                                        <div className="col-md-6">
                                            <label className="form-label" htmlFor="ref-dist">Distribusi Kepada</label>
                                            <input
                                                id="ref-dist"
                                                className="form-control"
                                                value={form.distributed_to}
                                                onChange={(e) => setForm((p) => ({ ...p, distributed_to: e.target.value }))}
                                                placeholder="Tim / departemen penerima"
                                            />
                                        </div>
                                        <div className="col-md-6">
                                            <label className="form-label" htmlFor="ref-date">Tanggal Distribusi</label>
                                            <input
                                                id="ref-date"
                                                type="date"
                                                className="form-control"
                                                value={form.distribution_date}
                                                onChange={(e) => setForm((p) => ({ ...p, distribution_date: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-12">
                                            <label className="form-label" htmlFor="ref-file">Berkas PDF / Scan (opsional)</label>
                                            <input
                                                id="ref-file"
                                                type="file"
                                                className="form-control"
                                                accept=".pdf,.png,.jpg,.jpeg,.dwg"
                                                onChange={(e) => setFile(e.target.files?.[0] || null)}
                                            />
                                            {editing?.scan_original_name && (
                                                <div className="pcm-cell-sub mt-1">
                                                    File saat ini: {editing.scan_original_name} ({formatDateId(editing.updated_at)})
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button type="button" className="btn btn-outline-secondary" onClick={() => setShowModal(false)}>
                                        Batal
                                    </button>
                                    <button type="submit" className="btn btn-primary" disabled={busy}>
                                        {busy ? 'Menyimpan...' : 'Simpan'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {previewDrawing && (
                <FilePreviewModal
                    drawing={previewDrawing}
                    onClose={() => setPreviewDrawing(null)}
                />
            )}
        </div>
    );
}
