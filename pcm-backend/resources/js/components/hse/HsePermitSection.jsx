import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import { confirmAction, confirmDelete } from '../../confirm';
import {
    AddButton, DateRangeFilter, EmptyState, ErrorAlert, Field, HseFilters, HseModal, HseTiles, LineSelect,
    LocationSelect, PhotoLink, PERMIT_STATUS, PERMIT_TYPES, PrintButton, RowActions,
    SectionToolbar, StatusBadge, StatusFilter, Th, fmtDateTime, fmtNumber, fromInputDateTime, inDateRange, labelOf,
    localDateOf, matchesSearch, submitHseForm, toInputDateTime, useHseFilters,
} from './HseShared';

const emptyForm = () => ({
    permit_type: '',
    work_location: '',
    line_no: '',
    work_scope: '',
    applicant_name: '',
    applicant_company: '',
    valid_from: '',
    valid_to: '',
    jsa_ref: '',
    notes: '',
});

/* Server mengubah APPROVED yang lewat masa berlaku menjadi EXPIRED; cek
   waktu di browser menutup jeda sampai data dimuat ulang. */
const isPermitExpired = (row) => {
    if (row.status === 'EXPIRED') return true;
    if (row.status !== 'APPROVED' || !row.valid_to) return false;
    const end = new Date(row.valid_to).getTime();
    return !Number.isNaN(end) && end < Date.now();
};

export function HsePermitSection({
    rows = [], project, user, canEdit, canRequest = false, canApprove, onReload, onPrint,
}) {
    /* D-4 (a): HSE mengelola semua permit; pemohon hanya permit miliknya. */
    const isOwner = (row) => user && String(row.created_by) === String(user.id);
    const canModify = (row) => canEdit || (canRequest && isOwner(row));
    /* Keputusan permit hanya oleh anggota HSE yang bukan pembuatnya (sama
       dengan HseService::permitDecisionBlock di backend). */
    const isHseMember = user?.department?.code === 'HSE';
    const canDecide = (row) => canApprove && isHseMember && !isOwner(row);
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(emptyForm());
    const [attachment, setAttachment] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    /* Error form milik modal; jangan terbawa ke halaman setelah modal ditutup. */
    useEffect(() => {
        if (!showModal) setError('');
    }, [showModal]);
    const [rejecting, setRejecting] = useState(null);
    const [rejectReason, setRejectReason] = useState('');

    const filters = useHseFilters();
    const visibleRows = rows.filter((row) => (
        (!filters.status || row.status === filters.status)
        && inDateRange(localDateOf(row.valid_from), filters.from, filters.to)
        && matchesSearch(filters.search, [
            row.permit_no, row.work_location, row.line_no, row.applicant_name,
            row.applicant_company, row.work_scope, row.jsa_ref,
            labelOf(PERMIT_TYPES, row.permit_type),
        ])
    ));

    const openCreate = () => {
        setEditing(null);
        /* Pemohon (D-4) mengajukan atas namanya sendiri; HSE mengisi manual. */
        setForm({ ...emptyForm(), applicant_name: canEdit ? '' : (user?.name || '') });
        setAttachment(null);
        setError('');
        setShowModal(true);
    };

    const openEdit = (row) => {
        setEditing(row);
        setForm({
            permit_type: row.permit_type || '',
            work_location: row.work_location || '',
            line_no: row.line_no || '',
            work_scope: row.work_scope || '',
            applicant_name: row.applicant_name || '',
            applicant_company: row.applicant_company || '',
            valid_from: toInputDateTime(row.valid_from),
            valid_to: toInputDateTime(row.valid_to),
            jsa_ref: row.jsa_ref || '',
            notes: row.notes || '',
        });
        setAttachment(null);
        setError('');
        setShowModal(true);
    };

    const submit = async (event) => {
        event.preventDefault();
        setError('');

        if (!String(form.work_location || '').trim()) {
            setError('Lokasi kerja wajib dipilih.');
            return;
        }

        if (form.valid_from && form.valid_to && new Date(form.valid_to) <= new Date(form.valid_from)) {
            setError('Masa berlaku selesai harus setelah waktu mulai.');
            return;
        }

        setBusy(true);
        try {
            await submitHseForm(
                editing ? `/hse-permits/${editing.id}` : '/hse-permits',
                {
                    ...form,
                    valid_from: fromInputDateTime(form.valid_from),
                    valid_to: fromInputDateTime(form.valid_to),
                    project_id: project?.id,
                },
                { attachment_file: attachment },
                editing ? 'PUT' : 'POST'
            );
            setShowModal(false);
            if (onReload) onReload(editing ? `Permit ${editing.permit_no} diperbarui.` : 'Permit diajukan, menunggu persetujuan HSE.');
        } catch (err) {
            setError(err.message || 'Gagal menyimpan permit.');
        } finally {
            setBusy(false);
        }
    };

    const changeStatus = async (row, status) => {
        if (busy) return;
        if (status === 'CLOSED') {
            const ok = await confirmAction(
                `Tutup permit ${row.permit_no}? Pastikan pekerjaan selesai dan area sudah aman. Permit yang ditutup tidak bisa diubah lagi.`,
                { confirmLabel: 'Ya, tutup permit', tone: 'success' }
            );
            if (!ok) return;
        }
        setBusy(true);
        setError('');
        try {
            await api.put(`/hse-permits/${row.id}`, { status });
            if (onReload) await onReload(status === 'CLOSED' ? `Permit ${row.permit_no} ditutup.` : `Status permit ${row.permit_no} diperbarui.`);
        } catch (err) {
            setError(err.message || 'Gagal mengubah status permit.');
        } finally {
            setBusy(false);
        }
    };

    const approve = async (row) => {
        if (busy) return;
        const ok = await confirmAction(
            `Setujui permit ${row.permit_no}? Pekerjaan boleh dimulai sesuai masa berlaku setelah disetujui.`,
            { confirmLabel: 'Ya, setujui' }
        );
        if (!ok) return;
        setBusy(true);
        setError('');
        try {
            await api.post(`/hse-permits/${row.id}/approve`, {});
            if (onReload) await onReload(`Permit ${row.permit_no} disetujui.`);
        } catch (err) {
            setError(err.message || 'Gagal menyetujui permit.');
        } finally {
            setBusy(false);
        }
    };

    const submitReject = async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
            await api.post(`/hse-permits/${rejecting.id}/reject`, { rejection_reason: rejectReason });
            const permitNo = rejecting.permit_no;
            setRejecting(null);
            setRejectReason('');
            if (onReload) onReload(`Permit ${permitNo} ditolak.`);
        } catch (err) {
            setError(err.message || 'Gagal menolak permit.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (row) => {
        const ok = await confirmDelete(`Hapus permit ${row.permit_no}?`);
        if (!ok) return;

        try {
            await api.del(`/hse-permits/${row.id}`);
            if (onReload) onReload(`Permit ${row.permit_no} dihapus.`);
        } catch (err) {
            setError(err.message || 'Gagal menghapus permit.');
        }
    };

    const pendingCount = rows.filter((row) => row.status === 'PENDING').length;
    const activeCount = rows.filter((row) => row.status === 'APPROVED' && !isPermitExpired(row)).length;
    const expiredCount = rows.filter(isPermitExpired).length;

    return (
        <div>
            <SectionToolbar
                title="Permit to Work (PTW)"
                description="Izin kerja berisiko: hot work, confined space, ketinggian, lifting, dan lainnya."
                count={visibleRows.length}
            >
                <PrintButton onClick={onPrint} />
                {(canEdit || canRequest) && <AddButton onClick={openCreate}>Ajukan permit</AddButton>}
            </SectionToolbar>

            <HseTiles
                items={[
                    { label: 'Total permit', value: fmtNumber(rows.length, 0), unit: 'izin', tone: 'primary' },
                    { label: 'Menunggu persetujuan', value: fmtNumber(pendingCount, 0), unit: 'izin', tone: pendingCount > 0 ? 'warning' : undefined },
                    { label: 'Aktif', value: fmtNumber(activeCount, 0), unit: 'izin' },
                    { label: 'Kedaluwarsa', value: fmtNumber(expiredCount, 0), unit: 'izin', tone: expiredCount > 0 ? 'warning' : undefined },
                ]}
            />

            <HseFilters
                search={filters.search}
                onSearchChange={filters.setSearch}
                placeholder="Cari no. permit, lokasi, line, atau pemohon…"
                shown={visibleRows.length}
                total={rows.length}
                active={filters.active}
                onReset={filters.reset}
            >
                <StatusFilter value={filters.status} onChange={filters.setStatus} options={PERMIT_STATUS} />
                <DateRangeFilter
                    from={filters.from}
                    to={filters.to}
                    onFromChange={filters.setFrom}
                    onToChange={filters.setTo}
                    labelFrom="Berlaku dari"
                    labelTo="Berlaku sampai"
                />
            </HseFilters>

            <ErrorAlert message={showModal ? '' : error} />

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th style={{ width: '1%' }}>No. Permit</Th>
                                <Th style={{ minWidth: 260 }}>Pekerjaan &amp; lokasi</Th>
                                <Th>Pemohon</Th>
                                <Th style={{ width: '1%' }}>Masa berlaku</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Status</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Aksi</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={6}
                                    title={filters.active ? 'Tidak ada permit yang cocok' : 'Belum ada permit'}
                                    message={filters.active
                                        ? 'Tidak ada permit yang cocok dengan filter. Ubah kata kunci atau reset filter.'
                                        : 'Belum ada permit untuk project ini. Pekerjaan berisiko wajib punya PTW yang disetujui HSE.'}
                                    actionLabel={filters.active ? 'Tampilkan semua data' : ((canEdit || canRequest) ? 'Buat pengajuan PTW' : null)}
                                    onAction={filters.active ? filters.reset : openCreate}
                                />
                            ) : visibleRows.map((row) => {
                                const expired = isPermitExpired(row);
                                return (
                                    <tr key={row.id}>
                                        <td className="text-nowrap">
                                            <div className="pcm-cell-id">{row.permit_no}</div>
                                            <div className="pcm-cell-sub">{labelOf(PERMIT_TYPES, row.permit_type)}</div>
                                        </td>
                                        <td>
                                            <div className="pcm-table-cell-2line">{row.work_scope || '-'}</div>
                                            <div className="pcm-cell-sub">
                                                {row.work_location || '-'}
                                                {row.line_no && <> · <span className="pcm-code">{row.line_no}</span></>}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="pcm-cell-strong">{row.applicant_name || '-'}</div>
                                            <div className="pcm-cell-sub">
                                                {row.applicant_company || '-'}
                                                {row.attachment_path && (
                                                    <> · <PhotoLink resource="hse-permits" row={row} field="attachment_path" label="Lampiran" /></>
                                                )}
                                            </div>
                                        </td>
                                        <td className="text-nowrap">
                                            <PermitPeriod from={row.valid_from} to={row.valid_to} expired={expired} />
                                        </td>
                                        <td className="text-center">
                                            <span title={row.rejection_reason || undefined}>
                                                <StatusBadge value={expired && row.status === 'APPROVED' ? 'EXPIRED' : row.status} list={PERMIT_STATUS} />
                                            </span>
                                        </td>
                                        <td className="text-center text-nowrap">
                                            <RowActions>
                                                {canDecide(row) && row.status === 'PENDING' && (
                                                    <button key="approve" type="button" className="pcm-btn pcm-btn--sm pcm-btn--primary" disabled={busy} onClick={() => approve(row)}>
                                                        Setujui
                                                    </button>
                                                )}
                                                {canDecide(row) && row.status === 'PENDING' && (
                                                    <button
                                                        key="reject"
                                                        type="button"
                                                        className="pcm-btn pcm-btn--sm pcm-btn--danger"
                                                        onClick={() => { setRejecting(row); setRejectReason(''); }}
                                                    >
                                                        Tolak
                                                    </button>
                                                )}
                                                {/* Pemohon hanya mengubah permit yang belum disetujui;
                                                    HSE boleh mengubah selama belum ditutup. */}
                                                {canModify(row) && (canEdit ? row.status !== 'CLOSED' : ['PENDING', 'REJECTED'].includes(row.status)) && (
                                                    <button key="edit" type="button" className="pcm-btn pcm-btn--sm pcm-btn--edit" onClick={() => openEdit(row)}>
                                                        {row.status === 'REJECTED' ? 'Perbaiki & ajukan' : 'Edit'}
                                                    </button>
                                                )}
                                                {canModify(row) && ['APPROVED', 'EXPIRED'].includes(row.status) && (
                                                    <button
                                                        key="close"
                                                        type="button"
                                                        className="pcm-btn pcm-btn--sm pcm-btn--done"
                                                        disabled={busy}
                                                        title="Pekerjaan selesai, tutup permit"
                                                        onClick={() => changeStatus(row, 'CLOSED')}
                                                    >
                                                        Done
                                                    </button>
                                                )}
                                                {canModify(row) && ['PENDING', 'REJECTED'].includes(row.status) && (
                                                    <button key="del" type="button" className="pcm-btn pcm-btn--sm pcm-btn--danger" onClick={() => remove(row)}>
                                                        Hapus
                                                    </button>
                                                )}
                                            </RowActions>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {showModal && (
                <HseModal
                    title={editing ? `Ubah permit ${editing.permit_no}` : 'Ajukan permit baru'}
                    subtitle="Permit harus disetujui HSE sebelum pekerjaan berisiko dimulai."
                    size="modal-lg"
                    onClose={() => setShowModal(false)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowModal(false)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-permit-form" className="btn btn-primary btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : 'Simpan permit'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-permit-form" onSubmit={submit} className="row g-3">
                        {error && <div className="col-12"><ErrorAlert message={error} /></div>}

                        <Field label="Jenis pekerjaan" required>
                            <select
                                className="form-select"
                                required
                                value={form.permit_type}
                                onChange={(event) => setForm({ ...form, permit_type: event.target.value })}
                            >
                                <option value="">Pilih jenis pekerjaan…</option>
                                {PERMIT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                        </Field>

                        <Field label="Lokasi kerja" required>
                            <LocationSelect
                                value={form.work_location}
                                onChange={(value) => setForm({ ...form, work_location: value })}
                                existingValues={editing?.work_location ? [editing.work_location] : []}
                                ariaLabel="Lokasi kerja"
                            />
                        </Field>

                        <Field label="Line / ISO number">
                            <LineSelect
                                projectId={project?.id}
                                value={form.line_no}
                                onChange={(value) => setForm({ ...form, line_no: value })}
                            />
                        </Field>

                        <Field label="Referensi JSA / HIRA">
                            <input
                                className="form-control"
                                value={form.jsa_ref}
                                onChange={(event) => setForm({ ...form, jsa_ref: event.target.value })}
                            />
                        </Field>

                        <Field label="Lingkup pekerjaan" required className="col-12">
                            <textarea
                                className="form-control"
                                rows="2"
                                required
                                value={form.work_scope}
                                onChange={(event) => setForm({ ...form, work_scope: event.target.value })}
                            />
                        </Field>

                        <Field label="Nama pemohon" required>
                            <input
                                className="form-control"
                                required
                                value={form.applicant_name}
                                onChange={(event) => setForm({ ...form, applicant_name: event.target.value })}
                            />
                        </Field>

                        <Field label="Perusahaan / subcon pemohon">
                            <input
                                className="form-control"
                                value={form.applicant_company}
                                onChange={(event) => setForm({ ...form, applicant_company: event.target.value })}
                            />
                        </Field>

                        <Field label="Berlaku mulai" required>
                            <input
                                type="datetime-local"
                                className="form-control"
                                required
                                value={form.valid_from}
                                onChange={(event) => setForm({ ...form, valid_from: event.target.value })}
                            />
                        </Field>

                        <Field label="Berlaku sampai" required>
                            <input
                                type="datetime-local"
                                className="form-control"
                                required
                                value={form.valid_to}
                                onChange={(event) => setForm({ ...form, valid_to: event.target.value })}
                            />
                        </Field>

                        <Field label="Catatan" className="col-12">
                            <textarea
                                className="form-control"
                                rows="2"
                                value={form.notes}
                                onChange={(event) => setForm({ ...form, notes: event.target.value })}
                            />
                        </Field>

                        <Field label="Lampiran JSA / checklist" className="col-12" hint="PDF atau foto dokumen izin.">
                            <input
                                type="file"
                                className="form-control"
                                accept="image/*,application/pdf"
                                onChange={(event) => setAttachment(event.target.files?.[0] || null)}
                            />
                            {editing?.attachment_path && (
                                <div className="mt-1"><PhotoLink resource="hse-permits" row={editing} field="attachment_path" label="Lihat lampiran tersimpan" /></div>
                            )}
                        </Field>
                    </form>
                </HseModal>
            )}

            {rejecting && (
                <HseModal
                    title={`Tolak permit ${rejecting.permit_no}`}
                    subtitle="Alasan penolakan wajib diisi agar pemohon bisa memperbaiki."
                    onClose={() => setRejecting(null)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setRejecting(null)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-reject-form" className="btn btn-danger btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : 'Tolak permit'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-reject-form" onSubmit={submitReject}>
                        <label className="form-label pcm-form-label">Alasan penolakan</label>
                        <textarea
                            className="form-control"
                            rows="3"
                            required
                            value={rejectReason}
                            onChange={(event) => setRejectReason(event.target.value)}
                        />
                    </form>
                </HseModal>
            )}
        </div>
    );
}

/* Masa berlaku ringkas: satu tanggal bila mulai dan selesai di hari yang sama. */
function PermitPeriod({ from, to, expired }) {
    const start = fmtDateTime(from);
    const end = fmtDateTime(to);
    const [startDate, startTime] = start.split(', ');
    const [endDate, endTime] = end.split(', ');
    const sameDay = startDate === endDate && startTime && endTime;
    const endStyle = expired ? { color: 'var(--pcm-danger)', fontWeight: 700 } : undefined;

    return sameDay ? (
        <>
            <div>{startDate}</div>
            <div className="pcm-cell-sub" style={endStyle}>{startTime} – {endTime}</div>
        </>
    ) : (
        <>
            <div>{start}</div>
            <div className="pcm-cell-sub" style={endStyle}>s.d. {end}</div>
        </>
    );
}
