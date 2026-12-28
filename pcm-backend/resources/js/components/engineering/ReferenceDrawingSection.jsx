import React, { useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { localDate, formatDateId, toDateInput } from '../../dates';
import { confirmDelete } from '../../confirm';
import { ProjectSummaryHeader } from '../ui/PageLayout';
import { TablePagination } from '../qaqc/QcLayout';
import { FilePreviewModal } from './FilePreviewModal';
import { SearchSelect, PcmSelect } from '../SearchSelect';
import { buildPlantAreaOptions } from '../masterParameters';
import { ActionGroup, DeleteAction, EditAction } from '../ActionIcons';

const TYPE_META = {
    GA: {
        badge: 'General Arrangement',
        short: 'GA',
        addLabel: 'Tambah GA',
        emptyTitle: 'Belum ada GA Drawing di project ini',
        emptyText: 'Gunakan tombol Tambah GA untuk menambahkan General Arrangement Drawing pertama.',
    },
    PID: {
        badge: 'P&ID',
        short: 'P&ID',
        addLabel: 'Tambah P&ID',
        emptyTitle: 'Belum ada P&ID di project ini',
        emptyText: 'Gunakan tombol Tambah P&ID untuk menambahkan Piping & Instrumentation Diagram pertama.',
    },
};

const SVG_PROPS = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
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
    onBack,
    onReload,
}) {
    const meta = TYPE_META[drawingType] || TYPE_META.GA;
    const canWrite = can(user, 'drawing.write');
    const project = projects.find((p) => String(p.id) === String(activeProjectId));

    const [search, setSearch] = useState('');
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
            !q || [d.drawing_no, d.title, d.area, d.sheet, d.rev]
                .some((v) => String(v || '').toLowerCase().includes(q))
        ));
    }, [scopedDrawings, search]);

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
            {project && (
                <ProjectSummaryHeader
                    project={project}
                    badge={meta.badge}
                    onBack={onBack}
                    stats={[
                        { label: 'Drawing', value: scopedDrawings.length },
                    ]}
                />
            )}

            <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                <div className="pcm-register-search">
                    <div className="pcm-search w-100" style={{ maxWidth: '100%' }}>
                        <span className="pcm-search__icon">
                            <svg className="pcm-i pcm-i--sm" {...SVG_PROPS}>
                                <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                        </span>
                        <input
                            type="text"
                            className="form-control form-control-sm pcm-filter-input w-100"
                            placeholder={`Cari nomor ${meta.short}, area, judul...`}
                            aria-label={`Cari ${meta.short}`}
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                        />
                    </div>
                </div>

                {canWrite && (
                    <button
                        type="button"
                        className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-1.5"
                        style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a', color: '#ffffff' }}
                        onClick={openAdd}
                    >
                        <svg className="pcm-i pcm-i--sm" {...SVG_PROPS}>
                            <path d="M12 4v16m8-8H4" />
                        </svg>
                        <span>{meta.addLabel}</span>
                    </button>
                )}
            </div>

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th scope="col" className="text-center" style={{ width: canWrite ? '42%' : '50%' }}>
                                    <span className="pcm-th-title">Drawing Number</span>
                                </th>
                                <th scope="col" className="text-center" style={{ width: canWrite ? '16%' : '20%' }}>
                                    <span className="pcm-th-title">Sheet</span>
                                </th>
                                <th scope="col" className="text-center" style={{ width: canWrite ? '21%' : '30%' }}>
                                    <span className="pcm-th-title">File PDF</span>
                                </th>
                                {canWrite && (
                                    <th scope="col" className="text-center" style={{ width: '21%' }}>
                                        <span className="pcm-th-title">Aksi</span>
                                    </th>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {!visible.length ? (
                                <tr>
                                    <td colSpan={canWrite ? 4 : 3} className="py-5 text-center">
                                        <div className="pcm-state border-0 bg-transparent py-4">
                                            <span className="pcm-state__icon">
                                                <svg className="pcm-i pcm-i--lg" {...SVG_PROPS}>
                                                    <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                </svg>
                                            </span>
                                            <p className="pcm-state__title">{meta.emptyTitle}</p>
                                            <p className="pcm-state__text">{meta.emptyText}</p>
                                        </div>
                                    </td>
                                </tr>
                            ) : visible.map((d) => {
                                const sheetText = String(d.sheet || '').replace(/^\s*sheet\s*/i, '').trim();
                                const subParts = [d.title, `Rev ${d.rev ?? '0'}`, d.area].filter(Boolean);
                                return (
                                    <tr key={d.id}>
                                        <td className="text-center">
                                            <div className="fw-bold pcm-code" style={{ fontSize: '0.875rem', color: '#0f172a' }}>
                                                {d.drawing_no}
                                            </div>
                                            {subParts.length > 0 && (
                                                <div className="pcm-cell-sub">{subParts.join(' · ')}</div>
                                            )}
                                        </td>
                                        <td className="text-center">
                                            {sheetText ? (
                                                <span className="fw-semibold text-nowrap" style={{ color: '#0f172a' }}>{sheetText}</span>
                                            ) : (
                                                <span className="pcm-cell-sub">-</span>
                                            )}
                                        </td>
                                        <td className="text-center">
                                            {d.scan_path ? (
                                                <button
                                                    type="button"
                                                    className="btn btn-primary btn-sm px-3 py-0 d-inline-flex align-items-center gap-1"
                                                    style={{ height: '2rem', backgroundColor: '#1e3a8a', borderColor: '#1e3a8a', color: '#ffffff' }}
                                                    onClick={() => setPreviewDrawing(d)}
                                                    title="Lihat berkas drawing"
                                                >
                                                    <svg className="pcm-i pcm-i--sm" {...SVG_PROPS}>
                                                        <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                    </svg>
                                                    <span>Lihat File</span>
                                                </button>
                                            ) : (
                                                <span className="pcm-cell-sub">Tanpa file</span>
                                            )}
                                        </td>
                                        {canWrite && (
                                            <td className="text-center text-nowrap pcm-action-cell">
                                                <ActionGroup>
                                                    <EditAction onClick={() => openEdit(d)} title={`Ubah ${meta.short}`} />
                                                    <DeleteAction onClick={() => handleDelete(d)} title={`Hapus ${meta.short}`} />
                                                </ActionGroup>
                                            </td>
                                        )}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <TablePagination page={safe} totalItems={filtered.length} onPageChange={setPage} />
            </div>

            {showModal && (
                <div
                    className="modal show d-block pcm-modal"
                    tabIndex="-1"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pcm-ref-modal-title"
                    onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setShowModal(false); }}
                >
                    <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                        <form className="modal-content border-0" onSubmit={handleSave}>
                            <div className="modal-header py-3 px-4">
                                <div>
                                    <h2 className="h4 fw-bold text-dark mb-0" id="pcm-ref-modal-title">
                                        {editing ? `Edit ${meta.badge}` : `Tambah ${meta.badge}`}
                                    </h2>
                                </div>
                                <button type="button" className="btn-close" onClick={() => setShowModal(false)} aria-label="Tutup" disabled={busy} />
                            </div>
                            <div className="modal-body p-4">
                                {formError && <div className="alert alert-danger py-2 mb-3" role="alert">{formError}</div>}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">1. Identitas Drawing</div>
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-no">
                                                Nomor {meta.short} <span className="text-danger">*</span>
                                            </label>
                                            <input
                                                id="ref-no"
                                                className="form-control pcm-code"
                                                value={form.drawing_no}
                                                onChange={(e) => setForm((p) => ({ ...p, drawing_no: e.target.value }))}
                                                placeholder={`Masukkan nomor ${meta.short}`}
                                                required
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-title">Drawing Title</label>
                                            <input
                                                id="ref-title"
                                                className="form-control"
                                                value={form.title}
                                                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                                                placeholder="Isi Judul Drawing"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-area">Plant Area</label>
                                            <SearchSelect
                                                inputId="ref-area"
                                                options={areaOptions}
                                                value={form.area}
                                                onChange={(v) => setForm((p) => ({ ...p, area: v }))}
                                                placeholder="Pilih Area"
                                                allowCustom
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-sheet">Sheet</label>
                                            <input
                                                id="ref-sheet"
                                                className="form-control"
                                                value={form.sheet}
                                                onChange={(e) => setForm((p) => ({ ...p, sheet: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-rev">Revision</label>
                                            <input
                                                id="ref-rev"
                                                className="form-control"
                                                value={form.rev}
                                                onChange={(e) => setForm((p) => ({ ...p, rev: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-status">Status</label>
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
                                    </div>
                                </div>

                                <div className="pcm-form-section">
                                    <div className="pcm-form-section__title mb-2">2. Berkas &amp; Distribusi</div>
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-dist">Distribution Target</label>
                                            <input
                                                id="ref-dist"
                                                className="form-control"
                                                value={form.distributed_to}
                                                onChange={(e) => setForm((p) => ({ ...p, distributed_to: e.target.value }))}
                                                placeholder="Tim / departemen penerima"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="ref-date">Distribution Date</label>
                                            <input
                                                id="ref-date"
                                                type="date"
                                                className="form-control"
                                                value={form.distribution_date}
                                                onChange={(e) => setForm((p) => ({ ...p, distribution_date: e.target.value }))}
                                            />
                                        </div>
                                        <div className="col-12">
                                            <label className="form-label pcm-form-label" htmlFor="ref-file">Drawing File (PDF / Scan)</label>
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
                            </div>
                            <div className="modal-footer px-4 py-3">
                                <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={() => setShowModal(false)} disabled={busy}>
                                    Batal
                                </button>
                                <button type="submit" className="btn btn-primary btn-sm fw-bold" style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }} disabled={busy}>
                                    {busy ? 'Menyimpan...' : (editing ? 'Simpan Perubahan' : 'Simpan Drawing')}
                                </button>
                            </div>
                        </form>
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
