import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { confirmDelete } from '../../confirm';
import {
    AddButton, DateRangeFilter, EmptyState, ErrorAlert, Field, FilterField, HAZARD_CATEGORIES, HAZARD_SEVERITIES,
    HAZARD_STATUS, HseFilters, HseModal, HseTiles, LocationSelect, PhotoLink, PrintButton, RowActions, SectionToolbar,
    StatusBadge, StatusFilter, Th, fmtDate, fmtNumber, inDateRange, isOverdue, labelOf, matchesSearch, submitHseForm,
    today, useHseFilters,
} from './HseShared';

const emptyForm = () => ({
    found_date: today(),
    location: '',
    category: 'UNSAFE_CONDITION',
    severity: 'MEDIUM',
    description: '',
    due_date: '',
    pic_mode: 'external',
    pic_user_id: '',
    pic_name: '',
    pic_company: '',
    reporter_mode: 'self',
    reporter_name: '',
    reporter_company: '',
    is_anonymous: false,
    corrective_action: '',
    status: 'OPEN',
    verification_note: '',
});

/* Tingkat risiko sungguhan: rendah netral, sedang warning, tinggi dan
   kritis danger. */
const SEVERITY_TONE = {
    LOW: 'pcm-chip--neutral',
    MEDIUM: 'pcm-chip--warning',
    HIGH: 'pcm-chip--danger',
    CRITICAL: 'pcm-chip--danger',
};

export function HseHazardSection({
    rows = [], project, user, canManage, canApprove, canReport, onReload, onPrint,
}) {
    const [showModal, setShowModal] = useState(false);
    const [mode, setMode] = useState('create');
    const [selected, setSelected] = useState(null);
    const [form, setForm] = useState(emptyForm());
    const [photoBefore, setPhotoBefore] = useState(null);
    const [photoAfter, setPhotoAfter] = useState(null);
    const [picOptions, setPicOptions] = useState([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    /* Error form milik modal; jangan terbawa ke halaman setelah modal ditutup. */
    useEffect(() => {
        if (!showModal) setError('');
    }, [showModal]);
    const [verifying, setVerifying] = useState(null);
    const [verifyAction, setVerifyAction] = useState('CLOSED');
    const [verifyNote, setVerifyNote] = useState('');

    const filters = useHseFilters();
    const [severity, setSeverity] = useState('');
    const resetFilters = () => {
        filters.reset();
        setSeverity('');
    };
    const filtersActive = filters.active || Boolean(severity);

    const visibleRows = rows.filter((row) => (
        (!filters.status || row.status === filters.status)
        && (!severity || row.severity === severity)
        && inDateRange(row.found_date, filters.from, filters.to)
        && matchesSearch(filters.search, [
            row.hazard_no, row.location, row.description, row.pic_name, row.pic_company,
            row.reporter_name, row.reporter_company, row.corrective_action,
            labelOf(HAZARD_CATEGORIES, row.category),
        ])
    ));

    useEffect(() => {
        if (!canManage) return undefined;
        let alive = true;

        /* PIC dibatasi ke anggota project (bila project punya daftar anggota). */
        const query = project?.id ? `?project_id=${project.id}` : '';
        api.get(`/hse-pic-options${query}`)
            .then((list) => { if (alive) setPicOptions(Array.isArray(list) ? list : []); })
            .catch(() => { if (alive) setPicOptions([]); });

        return () => { alive = false; };
    }, [canManage, project?.id]);

    const usersById = useMemo(() => {
        const map = {};
        picOptions.forEach((option) => { map[String(option.id)] = option; });
        return map;
    }, [picOptions]);

    const openCreate = () => {
        setMode('create');
        setSelected(null);
        setForm(emptyForm());
        setPhotoBefore(null);
        setPhotoAfter(null);
        setError('');
        setShowModal(true);
    };

    const openEdit = (row) => {
        setMode('edit');
        setSelected(row);
        setForm({
            ...emptyForm(),
            found_date: row.found_date ? String(row.found_date).slice(0, 10) : today(),
            location: row.location || '',
            category: row.category || 'UNSAFE_CONDITION',
            severity: row.severity || 'MEDIUM',
            description: row.description || '',
            due_date: row.due_date ? String(row.due_date).slice(0, 10) : '',
            pic_mode: row.pic_user_id ? 'internal' : 'external',
            pic_user_id: row.pic_user_id ? String(row.pic_user_id) : '',
            pic_name: row.pic_name || '',
            pic_company: row.pic_company || '',
            reporter_mode: 'self',
            reporter_name: row.reporter_name || '',
            reporter_company: row.reporter_company || '',
            is_anonymous: Boolean(row.is_anonymous),
            corrective_action: row.corrective_action || '',
            status: row.status || 'OPEN',
            verification_note: row.verification_note || '',
        });
        setPhotoBefore(null);
        setPhotoAfter(null);
        setError('');
        setShowModal(true);
    };

    const openRespond = (row) => {
        setMode('respond');
        setSelected(row);
        setForm({
            ...emptyForm(),
            corrective_action: row.corrective_action || '',
            status: row.status === 'OPEN' || row.status === 'REOPENED' ? 'IN_PROGRESS' : row.status,
        });
        setPhotoBefore(null);
        setPhotoAfter(null);
        setError('');
        setShowModal(true);
    };

    const payloadForSave = () => {
        const payload = { project_id: project?.id };

        if (mode === 'respond') {
            payload.corrective_action = form.corrective_action;
            payload.status = form.status;
            return payload;
        }

        Object.assign(payload, {
            found_date: form.found_date,
            location: form.location,
            category: form.category,
            severity: form.severity,
            description: form.description,
            due_date: form.due_date,
            pic_user_id: form.pic_mode === 'internal' ? form.pic_user_id : '',
            pic_name: form.pic_name,
            pic_company: form.pic_company,
        });

        if (mode === 'create') {
            payload.reporter_name = form.reporter_mode === 'other' ? form.reporter_name : '';
            payload.reporter_company = form.reporter_mode === 'other' ? form.reporter_company : '';
            payload.is_anonymous = form.is_anonymous;
        }

        if (mode === 'edit') {
            payload.corrective_action = form.corrective_action;
            payload.status = form.status;
            payload.verification_note = form.verification_note;
        }

        return payload;
    };

    const submit = async (event) => {
        event.preventDefault();
        setError('');

        if (mode !== 'respond' && !String(form.location || '').trim()) {
            setError('Lokasi temuan wajib diisi.');
            return;
        }

        if (mode !== 'respond' && form.due_date && form.found_date && form.due_date < form.found_date) {
            setError('Due date perbaikan tidak boleh sebelum tanggal temuan.');
            return;
        }

        /* PIC wajib bila HSE yang mengisi; pelapor lain boleh mengosongkan
           dan HSE yang menunjuk PIC kemudian. */
        if (mode !== 'respond' && canManage && form.pic_mode === 'external' && !form.pic_name.trim() && !form.pic_company.trim()) {
            setError('Isi nama PIC atau pilih PIC internal.');
            return;
        }

        setBusy(true);
        try {
            await submitHseForm(
                mode === 'create' ? '/hse-hazards' : `/hse-hazards/${selected.id}`,
                payloadForSave(),
                { photo_before_file: photoBefore, photo_after_file: photoAfter },
                mode === 'create' ? 'POST' : 'PUT'
            );
            setShowModal(false);
            if (onReload) {
                onReload(mode === 'create'
                    ? 'Temuan hazard dilaporkan.'
                    : (mode === 'respond' ? 'Tanggapan PIC disimpan.' : `Temuan ${selected?.hazard_no || ''} diperbarui.`));
            }
        } catch (err) {
            setError(err.message || 'Gagal menyimpan temuan hazard.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (row) => {
        const ok = await confirmDelete(`Hapus temuan ${row.hazard_no}?`);
        if (!ok) return;

        try {
            await api.del(`/hse-hazards/${row.id}`);
            if (onReload) onReload(`Temuan ${row.hazard_no} dihapus.`);
        } catch (err) {
            setError(err.message || 'Gagal menghapus temuan.');
        }
    };

    const submitVerify = async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
            await api.put(`/hse-hazards/${verifying.id}`, {
                status: verifyAction,
                verification_note: verifyNote,
            });
            const done = verifyAction === 'CLOSED' ? 'ditutup' : 'dibuka kembali';
            const hazardNo = verifying.hazard_no;
            setVerifying(null);
            setVerifyNote('');
            if (onReload) onReload(`Temuan ${hazardNo} ${done}.`);
        } catch (err) {
            setError(err.message || 'Gagal memverifikasi temuan.');
        } finally {
            setBusy(false);
        }
    };

    const isPic = (row) => row.pic_user_id
        && String(row.pic_user_id) === String(user?.id)
        && can(user, 'hse.hazard.respond');

    const unfinishedCount = rows.filter((row) => row.status !== 'CLOSED').length;
    const overdueCount = rows.filter(isOverdue).length;
    const closedCount = rows.filter((row) => row.status === 'CLOSED').length;

    return (
        <div>
            <SectionToolbar
                title="Hazard & temuan lapangan"
                description="Siapa pun yang punya akun boleh melapor; PIC memperbaiki; HSE memverifikasi."
                count={visibleRows.length}
            >
                <PrintButton onClick={onPrint} />
                {canReport && <AddButton onClick={openCreate}>Lapor hazard</AddButton>}
            </SectionToolbar>

            <HseTiles
                items={[
                    { label: 'Total temuan', value: fmtNumber(rows.length, 0), unit: 'temuan', tone: 'primary' },
                    { label: 'Belum selesai', value: fmtNumber(unfinishedCount, 0), unit: 'temuan', tone: unfinishedCount > 0 ? 'warning' : undefined },
                    { label: 'Lewat tenggat', value: fmtNumber(overdueCount, 0), unit: 'temuan', tone: overdueCount > 0 ? 'danger' : undefined },
                    { label: 'Ditutup', value: fmtNumber(closedCount, 0), unit: 'temuan' },
                ]}
            />

            <HseFilters
                search={filters.search}
                onSearchChange={filters.setSearch}
                placeholder="Cari no. temuan, lokasi, uraian, PIC, atau pelapor…"
                shown={visibleRows.length}
                total={rows.length}
                active={filtersActive}
                onReset={resetFilters}
            >
                <StatusFilter value={filters.status} onChange={filters.setStatus} options={HAZARD_STATUS} />
                <FilterField label="Severity" width={140}>
                    <select
                        className="form-select form-select-sm"
                        value={severity}
                        onChange={(event) => setSeverity(event.target.value)}
                    >
                        <option value="">Semua severity</option>
                        {HAZARD_SEVERITIES.map(([key, text]) => (
                            <option key={key} value={key}>{text}</option>
                        ))}
                    </select>
                </FilterField>
                <DateRangeFilter
                    from={filters.from}
                    to={filters.to}
                    onFromChange={filters.setFrom}
                    onToChange={filters.setTo}
                    labelFrom="Ditemukan dari"
                    labelTo="Ditemukan sampai"
                />
            </HseFilters>

            <ErrorAlert message={showModal ? '' : error} />

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th style={{ width: '1%' }}>No. Temuan</Th>
                                <Th style={{ minWidth: 240 }}>Temuan</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Severity</Th>
                                <Th>PIC</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Status</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Tenggat</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Aksi</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={7}
                                    title={filtersActive ? 'Tidak ada temuan yang cocok' : 'Belum ada temuan hazard'}
                                    message={filtersActive
                                        ? 'Tidak ada temuan yang cocok dengan filter. Ubah kata kunci atau reset filter.'
                                        : 'Belum ada temuan hazard. Laporkan unsafe act/condition pertama untuk project ini.'}
                                    actionLabel={filtersActive ? 'Tampilkan semua data' : (canReport ? 'Laporkan temuan pertama' : null)}
                                    onAction={filtersActive ? resetFilters : openCreate}
                                />
                            ) : visibleRows.map((row) => {
                                const pic = row.pic_user_id ? usersById[String(row.pic_user_id)] : null;
                                const overdue = isOverdue(row);
                                const reporter = [row.reporter_name, row.reporter_company].filter(Boolean).join(' · ');
                                const hasEvidence = row.photo_before || row.photo_after;
                                return (
                                    <tr key={row.id}>
                                        <td className="text-nowrap">
                                            <div className="pcm-cell-id">{row.hazard_no}</div>
                                            <div className="pcm-cell-sub">{fmtDate(row.found_date)}</div>
                                        </td>
                                        <td>
                                            <div className="pcm-table-cell-2line" title={row.description || ''}>{row.description || '-'}</div>
                                            <div className="pcm-cell-sub">
                                                {row.location || '-'} · {labelOf(HAZARD_CATEGORIES, row.category)}
                                            </div>
                                            <div className="pcm-cell-sub d-flex flex-wrap align-items-center gap-2">
                                                <span>Pelapor: {reporter || 'anonim'}</span>
                                                {hasEvidence && (
                                                    <>
                                                        <PhotoLink resource="hse-hazards" row={row} field="photo_before" label="Foto before" />
                                                        {row.photo_after && <PhotoLink resource="hse-hazards" row={row} field="photo_after" label="Foto after" />}
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                        <td className="text-center">
                                            <span className={`pcm-chip ${SEVERITY_TONE[row.severity] || 'pcm-chip--neutral'}`}>
                                                {labelOf(HAZARD_SEVERITIES, row.severity)}
                                            </span>
                                        </td>
                                        <td>
                                            <div className="pcm-cell-strong text-nowrap">{row.pic_name || pic?.name || '-'}</div>
                                            <div className="pcm-cell-sub">{row.pic_company || pic?.department?.code || '-'}</div>
                                        </td>
                                        <td className="text-center">
                                            <StatusBadge value={row.status} list={HAZARD_STATUS} />
                                        </td>
                                        <td className="text-center text-nowrap">
                                            <DueCell date={row.due_date} overdue={overdue} />
                                        </td>
                                        <td className="text-center text-nowrap">
                                            <RowActions>
                                                {/* HSE memakai Edit (sudah memuat tindakan & status); Tanggapi
                                                    untuk PIC dari departemen lain. */}
                                                {isPic(row) && !canManage && row.status !== 'CLOSED' && (
                                                    <button key="respond" type="button" className="pcm-btn pcm-btn--sm" onClick={() => openRespond(row)}>
                                                        Tanggapi
                                                    </button>
                                                )}
                                                {canManage && (
                                                    <button key="edit" type="button" className="pcm-btn pcm-btn--sm pcm-btn--edit" onClick={() => openEdit(row)}>
                                                        Edit
                                                    </button>
                                                )}
                                                {canApprove && (row.status === 'RESOLVED' || row.status === 'CLOSED') && (
                                                    <button
                                                        key="verify"
                                                        type="button"
                                                        className="pcm-btn pcm-btn--sm pcm-btn--primary"
                                                        onClick={() => {
                                                            setVerifying(row);
                                                            setVerifyAction(row.status === 'CLOSED' ? 'REOPENED' : 'CLOSED');
                                                            setVerifyNote(row.verification_note || '');
                                                        }}
                                                    >
                                                        Verifikasi
                                                    </button>
                                                )}
                                                {/* Temuan tertutup adalah catatan audit: buka kembali
                                                    lewat Verifikasi bila perlu dikoreksi. */}
                                                {canManage && row.status !== 'CLOSED' && (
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
                    title={
                        mode === 'create' ? 'Laporkan hazard'
                            : mode === 'respond' ? `Tanggapi ${selected?.hazard_no}`
                                : `Ubah temuan ${selected?.hazard_no}`
                    }
                    subtitle={
                        mode === 'respond'
                            ? 'Isi tindakan perbaikan yang benar-benar dilakukan, lalu unggah bukti after.'
                            : 'Temuan yang jujur lebih berguna daripada laporan yang selalu aman.'
                    }
                    size="modal-lg"
                    onClose={() => setShowModal(false)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowModal(false)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-hazard-form" className="btn btn-primary btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : mode === 'respond' ? 'Simpan tindakan' : 'Simpan temuan'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-hazard-form" onSubmit={submit} className="row g-3">
                        {error && <div className="col-12"><ErrorAlert message={error} /></div>}

                        {mode !== 'respond' && (
                            <>
                                <Field label="Tanggal ditemukan" required>
                                    <input
                                        type="date"
                                        className="form-control"
                                        required
                                        value={form.found_date}
                                        onChange={(event) => setForm({ ...form, found_date: event.target.value })}
                                    />
                                </Field>

                                <Field label="Lokasi" required>
                                    {/* Area dari master Plant Area; lokasi lebih rinci (line,
                                        spool) tetap boleh diketik. */}
                                    <LocationSelect
                                        value={form.location}
                                        onChange={(value) => setForm({ ...form, location: value })}
                                        existingValues={selected?.location ? [selected.location] : []}
                                        allowCustom
                                    />
                                </Field>

                                <Field label="Kategori" required>
                                    <select
                                        className="form-select"
                                        value={form.category}
                                        onChange={(event) => setForm({ ...form, category: event.target.value })}
                                    >
                                        {HAZARD_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                    </select>
                                </Field>

                                <Field label="Severity" required>
                                    <select
                                        className="form-select"
                                        value={form.severity}
                                        onChange={(event) => setForm({ ...form, severity: event.target.value })}
                                    >
                                        {HAZARD_SEVERITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                    </select>
                                </Field>

                                <Field label="Uraian temuan" required className="col-12">
                                    <textarea
                                        className="form-control"
                                        rows="3"
                                        required
                                        placeholder="Apa yang tidak sesuai, di mana, dan risikonya."
                                        value={form.description}
                                        onChange={(event) => setForm({ ...form, description: event.target.value })}
                                    />
                                </Field>

                                <Field label="Due date perbaikan">
                                    <input
                                        type="date"
                                        className="form-control"
                                        min={form.found_date || undefined}
                                        value={form.due_date}
                                        onChange={(event) => setForm({ ...form, due_date: event.target.value })}
                                    />
                                </Field>

                                {mode === 'create' && (
                                    <Field label="Bukti foto before">
                                        <input
                                            type="file"
                                            className="form-control"
                                            accept="image/*"
                                            onChange={(event) => setPhotoBefore(event.target.files?.[0] || null)}
                                        />
                                    </Field>
                                )}

                                <div className="col-12">
                                    <span className="pcm-form-section__title mt-1">
                                        PIC (penanggung jawab perbaikan)
                                        {canManage
                                            ? <span className="text-danger ms-1">*</span>
                                            : <span className="fw-normal text-muted ms-1" style={{ textTransform: 'none' }}>opsional, ditunjuk HSE bila kosong</span>}
                                    </span>
                                    {/* Daftar user hanya dimuat untuk HSE; pelapor lain mengisi PIC dengan nama [H-5]. */}
                                    {canManage && (
                                    <div className="d-flex flex-wrap gap-3 mb-2">
                                        <label className="form-check-label small">
                                            <input
                                                type="radio"
                                                className="form-check-input me-1"
                                                checked={form.pic_mode === 'internal'}
                                                onChange={() => setForm({ ...form, pic_mode: 'internal' })}
                                            />
                                            User internal
                                        </label>
                                        <label className="form-check-label small">
                                            <input
                                                type="radio"
                                                className="form-check-input me-1"
                                                checked={form.pic_mode === 'external'}
                                                onChange={() => setForm({ ...form, pic_mode: 'external' })}
                                            />
                                            Nama &amp; perusahaan (termasuk subcon)
                                        </label>
                                    </div>
                                    )}
                                    {canManage && form.pic_mode === 'internal' ? (
                                        <div className="row g-2">
                                            <div className="col-md-6">
                                                <select
                                                    className="form-select"
                                                    value={form.pic_user_id}
                                                    onChange={(event) => setForm({ ...form, pic_user_id: event.target.value })}
                                                >
                                                    <option value="">Pilih user…</option>
                                                    {picOptions.map((option) => (
                                                        <option key={option.id} value={option.id}>
                                                            {option.name} · {option.email || option.department?.code || option.role}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="col-md-6">
                                                <input
                                                    className="form-control"
                                                    placeholder="Nama tampilan PIC (opsional)"
                                                    value={form.pic_name}
                                                    onChange={(event) => setForm({ ...form, pic_name: event.target.value })}
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="row g-2">
                                            <div className="col-md-6">
                                                <input
                                                    className="form-control"
                                                    placeholder="Nama PIC"
                                                    value={form.pic_name}
                                                    onChange={(event) => setForm({ ...form, pic_name: event.target.value })}
                                                />
                                            </div>
                                            <div className="col-md-6">
                                                <input
                                                    className="form-control"
                                                    placeholder="Perusahaan / subcon"
                                                    value={form.pic_company}
                                                    onChange={(event) => setForm({ ...form, pic_company: event.target.value })}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {mode === 'create' && (
                                    <div className="col-12">
                                        <span className="pcm-form-section__title mt-1">Pelapor</span>
                                        {canManage && (
                                        <div className="d-flex flex-wrap gap-3 mb-2">
                                            <label className="form-check-label small">
                                                <input
                                                    type="radio"
                                                    className="form-check-input me-1"
                                                    checked={form.reporter_mode === 'self'}
                                                    onChange={() => setForm({ ...form, reporter_mode: 'self' })}
                                                />
                                                Saya sendiri
                                            </label>
                                            <label className="form-check-label small">
                                                <input
                                                    type="radio"
                                                    className="form-check-input me-1"
                                                    checked={form.reporter_mode === 'other'}
                                                    onChange={() => setForm({ ...form, reporter_mode: 'other' })}
                                                />
                                                Atas nama pekerja / subcon tanpa akun
                                            </label>
                                        </div>
                                        )}
                                        {!canManage && (
                                            <div className="pcm-cell-sub mb-2">Tercatat atas nama {user?.name}.</div>
                                        )}
                                        {canManage && form.reporter_mode === 'other' && (
                                            <div className="row g-2">
                                                <div className="col-md-6">
                                                    <input
                                                        className="form-control"
                                                        placeholder="Nama pelapor"
                                                        value={form.reporter_name}
                                                        onChange={(event) => setForm({ ...form, reporter_name: event.target.value })}
                                                    />
                                                </div>
                                                <div className="col-md-6">
                                                    <input
                                                        className="form-control"
                                                        placeholder="Perusahaan / subcon"
                                                        value={form.reporter_company}
                                                        onChange={(event) => setForm({ ...form, reporter_company: event.target.value })}
                                                    />
                                                </div>
                                            </div>
                                        )}
                                        <label className="form-check-label small mt-2 d-block">
                                            <input
                                                type="checkbox"
                                                className="form-check-input me-1"
                                                checked={form.is_anonymous}
                                                onChange={(event) => setForm({ ...form, is_anonymous: event.target.checked })}
                                            />
                                            Sembunyikan identitas pelapor dari selain HSE
                                        </label>
                                    </div>
                                )}
                            </>
                        )}

                        {(mode === 'edit' || mode === 'respond') && (
                            <>
                                <Field label="Tindakan perbaikan" required className="col-12">
                                    <textarea
                                        className="form-control"
                                        rows="3"
                                        required
                                        value={form.corrective_action}
                                        onChange={(event) => setForm({ ...form, corrective_action: event.target.value })}
                                    />
                                </Field>

                                <Field label="Status">
                                    <select
                                        className="form-select"
                                        value={form.status}
                                        onChange={(event) => setForm({ ...form, status: event.target.value })}
                                    >
                                        {mode === 'respond' ? (
                                            <>
                                                <option value="IN_PROGRESS">In progress</option>
                                                <option value="RESOLVED">Resolved - bukti perbaikan sudah diunggah</option>
                                            </>
                                        ) : HAZARD_STATUS
                                            /* Closed dan Reopened hanya lewat tombol Verifikasi. */
                                            .filter(([value]) => !['CLOSED', 'REOPENED'].includes(value) || value === selected?.status)
                                            .map(([value, label]) => (
                                                <option key={value} value={value}>{label}</option>
                                            ))}
                                    </select>
                                </Field>

                                <Field label="Bukti foto after">
                                    <input
                                        type="file"
                                        className="form-control"
                                        accept="image/*"
                                        onChange={(event) => setPhotoAfter(event.target.files?.[0] || null)}
                                    />
                                    {selected?.photo_after && (
                                        <div className="mt-1"><PhotoLink resource="hse-hazards" row={selected} field="photo_after" label="Lihat foto after" /></div>
                                    )}
                                </Field>

                                {mode === 'edit' && (
                                    <Field label="Catatan verifikasi HSE" className="col-12">
                                        <textarea
                                            className="form-control"
                                            rows="2"
                                            value={form.verification_note}
                                            onChange={(event) => setForm({ ...form, verification_note: event.target.value })}
                                        />
                                    </Field>
                                )}

                                {selected?.photo_before && mode === 'edit' && (
                                    <div className="col-12 small">
                                        Foto before: <PhotoLink resource="hse-hazards" row={selected} field="photo_before" label="Lihat" />
                                    </div>
                                )}
                            </>
                        )}
                    </form>
                </HseModal>
            )}

            {verifying && (
                <HseModal
                    title={`Verifikasi ${verifying.hazard_no}`}
                    subtitle="Tutup hanya jika perbaikan terbukti; buka kembali bila bukti belum memadai."
                    onClose={() => setVerifying(null)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setVerifying(null)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-verify-form" className="btn btn-primary btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : 'Simpan verifikasi'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-verify-form" onSubmit={submitVerify} className="row g-3">
                        <div className="col-12">
                            <label className="form-label pcm-form-label">Keputusan</label>
                            <select
                                className="form-select"
                                value={verifyAction}
                                onChange={(event) => setVerifyAction(event.target.value)}
                            >
                                <option value="CLOSED">Tutup - perbaikan diterima</option>
                                <option value="REOPENED">Buka kembali - perbaikan belum diterima</option>
                            </select>
                        </div>
                        <div className="col-12">
                            <label className="form-label pcm-form-label">Catatan verifikasi</label>
                            <textarea
                                className="form-control"
                                rows="3"
                                value={verifyNote}
                                onChange={(event) => setVerifyNote(event.target.value)}
                            />
                        </div>
                    </form>
                </HseModal>
            )}
        </div>
    );
}

/* Tenggat perbaikan: tanggal, dan berapa hari terlambat bila lewat. */
function DueCell({ date, overdue }) {
    if (!date) return <span className="pcm-cell-sub">-</span>;
    const days = overdue
        ? Math.max(1, Math.round((new Date(today()) - new Date(String(date).slice(0, 10))) / 86400000))
        : 0;

    return (
        <>
            <div style={overdue ? { color: 'var(--pcm-danger)', fontWeight: 700 } : undefined}>{fmtDate(date)}</div>
            {overdue && <div className="pcm-cell-sub" style={{ color: 'var(--pcm-danger)' }}>lewat {days} hari</div>}
        </>
    );
}
