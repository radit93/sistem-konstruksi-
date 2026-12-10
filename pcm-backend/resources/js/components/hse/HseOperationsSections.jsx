import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { confirmDelete } from '../../confirm';
import { SearchSelect } from '../SearchSelect';
import { buildPlantAreaOptions } from '../masterParameters';
import {
    AddButton, DateRangeFilter, EmptyState, ErrorAlert, Field, FilterField, HseFilters, HseModal, HseTiles,
    LocationSelect, PhotoLink, PrintButton, RowActions, SHIFTS, SectionToolbar, Th, fmtDate, fmtNumber, inDateRange,
    labelOf, matchesSearch, submitHseForm, today, useHseFilters,
} from './HseShared';

/* -------------------------------------------------------------------------
 * Toolbox Meeting
 * ---------------------------------------------------------------------- */

const emptyTbm = () => ({
    tbm_date: today(),
    shift: 'PAGI',
    location: '',
    topic: '',
    leader_name: '',
    notes: '',
    attendeeLines: '',
});

const parseAttendees = (lines) => lines
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
        const [name, company] = line.split('|').map((part) => part.trim());
        return { name: name || '', company: company || '' };
    });

export function HseTbmSection({ rows = [], project, canEdit, onReload, onPrint }) {
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(emptyTbm());
    const [photo, setPhoto] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    /* Error form milik modal; jangan terbawa ke halaman setelah modal ditutup. */
    useEffect(() => {
        if (!showModal) setError('');
    }, [showModal]);

    const filters = useHseFilters();
    const [shift, setShift] = useState('');
    const resetFilters = () => {
        filters.reset();
        setShift('');
    };
    const filtersActive = filters.active || Boolean(shift);

    const visibleRows = rows.filter((row) => (
        (!filters.status || row.status === filters.status)
        && (!shift || row.shift === shift)
        && inDateRange(row.tbm_date, filters.from, filters.to)
        && matchesSearch(filters.search, [row.location, row.topic, row.leader_name, row.notes])
    ));

    const openCreate = () => {
        setEditing(null);
        setForm(emptyTbm());
        setPhoto(null);
        setError('');
        setShowModal(true);
    };

    const openEdit = (row) => {
        setEditing(row);
        setForm({
            tbm_date: row.tbm_date ? String(row.tbm_date).slice(0, 10) : today(),
            shift: row.shift || 'PAGI',
            location: row.location || '',
            topic: row.topic || '',
            leader_name: row.leader_name || '',
            notes: row.notes || '',
            attendeeLines: Array.isArray(row.attendee_list)
                ? row.attendee_list.map((person) => `${person.name || ''}${person.company ? ` | ${person.company}` : ''}`).join('\n')
                : '',
        });
        setPhoto(null);
        setError('');
        setShowModal(true);
    };

    const submit = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');

        const attendees = parseAttendees(form.attendeeLines);

        try {
            await submitHseForm(
                editing ? `/hse-tbm/${editing.id}` : '/hse-tbm',
                {
                    project_id: project?.id,
                    tbm_date: form.tbm_date,
                    shift: form.shift,
                    location: form.location,
                    topic: form.topic,
                    leader_name: form.leader_name,
                    notes: form.notes,
                    attendees_count: attendees.length,
                    attendee_list: JSON.stringify(attendees),
                },
                { photo_file: photo },
                editing ? 'PUT' : 'POST'
            );
            setShowModal(false);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan TBM.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (row) => {
        const ok = await confirmDelete(`Hapus TBM ${fmtDate(row.tbm_date)} - ${row.topic}?`);
        if (!ok) return;

        try {
            await api.del(`/hse-tbm/${row.id}`);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menghapus TBM.');
        }
    };

    const attendeesTotal = rows.reduce((sum, row) => sum + (Number(row.attendees_count) || 0), 0);
    const lastTbmDate = rows.reduce((last, row) => {
        const date = String(row.tbm_date || '').slice(0, 10);
        return date > last ? date : last;
    }, '');

    return (
        <div>
            <SectionToolbar
                title="Toolbox meeting (TBM)"
                description="Briefing keselamatan harian beserta jumlah dan daftar peserta."
                count={visibleRows.length}
            >
                <PrintButton onClick={onPrint} />
                {canEdit && <AddButton onClick={openCreate}>Catat TBM</AddButton>}
            </SectionToolbar>

            <HseTiles
                items={[
                    { label: 'Total TBM', value: fmtNumber(rows.length, 0), unit: 'kegiatan', tone: 'primary' },
                    { label: 'Peserta tercatat', value: fmtNumber(attendeesTotal, 0), unit: 'orang' },
                    { label: 'TBM terakhir', value: lastTbmDate ? fmtDate(lastTbmDate) : '-' },
                ]}
            />

            <HseFilters
                search={filters.search}
                onSearchChange={filters.setSearch}
                placeholder="Cari lokasi, topik, atau pemimpin TBM…"
                shown={visibleRows.length}
                total={rows.length}
                active={filtersActive}
                onReset={resetFilters}
            >
                <FilterField label="Shift" width={140}>
                    <select
                        className="form-select form-select-sm"
                        value={shift}
                        onChange={(event) => setShift(event.target.value)}
                    >
                        <option value="">Semua shift</option>
                        {SHIFTS.map(([key, text]) => (
                            <option key={key} value={key}>{text}</option>
                        ))}
                    </select>
                </FilterField>
                <DateRangeFilter
                    from={filters.from}
                    to={filters.to}
                    onFromChange={filters.setFrom}
                    onToChange={filters.setTo}
                />
            </HseFilters>

            <ErrorAlert message={showModal ? '' : error} />

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th>Tanggal &amp; shift</Th>
                                <Th style={{ minWidth: 240 }}>Topik &amp; lokasi</Th>
                                <Th>Peserta</Th>
                                <Th>Bukti</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Aksi</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={5}
                                    title={filtersActive ? 'Tidak ada TBM yang cocok' : 'Belum ada TBM'}
                                    message={filtersActive
                                        ? 'Tidak ada TBM yang cocok dengan filter. Ubah kata kunci atau reset filter.'
                                        : 'Belum ada TBM untuk project ini. Catat briefing keselamatan beserta pesertanya.'}
                                    actionLabel={filtersActive ? 'Tampilkan semua data' : (canEdit ? 'Buat catatan TBM pertama' : null)}
                                    onAction={filtersActive ? resetFilters : openCreate}
                                />
                            ) : visibleRows.map((row) => (
                                <tr key={row.id}>
                                    <td className="text-nowrap">
                                        <div className="pcm-cell-strong">{fmtDate(row.tbm_date)}</div>
                                        <div className="pcm-cell-sub">Shift {labelOf(SHIFTS, row.shift)}</div>
                                    </td>
                                    <td>
                                        <div className="pcm-table-cell-2line">{row.topic}</div>
                                        <div className="pcm-cell-sub">{row.location || '-'}</div>
                                    </td>
                                    <td className="text-nowrap">
                                        <div className="pcm-cell-strong">{fmtNumber(row.attendees_count, 0)} orang</div>
                                        <div className="pcm-cell-sub">Pemimpin: {row.leader_name || '-'}</div>
                                    </td>
                                    <td><PhotoLink resource="hse-tbm" row={row} field="photo_path" /></td>
                                    <td className="text-center text-nowrap">
                                        <RowActions>
                                            {canEdit && (
                                                <button key="edit" type="button" className="pcm-btn pcm-btn--sm" onClick={() => openEdit(row)}>
                                                    Ubah
                                                </button>
                                            )}
                                            {canEdit && (
                                                <button key="del" type="button" className="pcm-btn pcm-btn--sm pcm-btn--danger" onClick={() => remove(row)}>
                                                    Hapus
                                                </button>
                                            )}
                                        </RowActions>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {showModal && (
                <HseModal
                    title={editing ? 'Ubah TBM' : 'Catat toolbox meeting'}
                    subtitle="Peserta boleh pekerja subcon tanpa akun; tulis satu nama per baris."
                    size="modal-lg"
                    onClose={() => setShowModal(false)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowModal(false)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-tbm-form" className="btn btn-primary btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : 'Simpan TBM'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-tbm-form" onSubmit={submit} className="row g-3">
                        {error && <div className="col-12"><ErrorAlert message={error} /></div>}

                        <Field label="Tanggal" required>
                            <input
                                type="date"
                                className="form-control"
                                required
                                value={form.tbm_date}
                                onChange={(event) => setForm({ ...form, tbm_date: event.target.value })}
                            />
                        </Field>

                        <Field label="Shift">
                            <select
                                className="form-select"
                                value={form.shift}
                                onChange={(event) => setForm({ ...form, shift: event.target.value })}
                            >
                                {SHIFTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                        </Field>

                        <Field label="Lokasi">
                            <LocationSelect
                                value={form.location}
                                onChange={(value) => setForm({ ...form, location: value })}
                                existingValues={editing?.location ? [editing.location] : []}
                            />
                        </Field>

                        <Field label="Pemimpin TBM">
                            <input
                                className="form-control"
                                value={form.leader_name}
                                onChange={(event) => setForm({ ...form, leader_name: event.target.value })}
                            />
                        </Field>

                        <Field label="Topik" required className="col-12">
                            <textarea
                                className="form-control"
                                rows="2"
                                required
                                value={form.topic}
                                onChange={(event) => setForm({ ...form, topic: event.target.value })}
                            />
                        </Field>

                        <Field
                            label="Daftar peserta"
                            className="col-12"
                            hint="Format: Nama | Perusahaan. Satu peserta per baris. Jumlah peserta dihitung otomatis."
                        >
                            <textarea
                                className="form-control"
                                rows="5"
                                placeholder={'Budi | PT Subcon Jaya\nSlamet | PCM'}
                                value={form.attendeeLines}
                                onChange={(event) => setForm({ ...form, attendeeLines: event.target.value })}
                            />
                            <div className="form-text">
                                {parseAttendees(form.attendeeLines).length} peserta terbaca.
                            </div>
                        </Field>

                        <Field label="Catatan" className="col-12">
                            <textarea
                                className="form-control"
                                rows="2"
                                value={form.notes}
                                onChange={(event) => setForm({ ...form, notes: event.target.value })}
                            />
                        </Field>

                        <Field label="Foto kegiatan" className="col-12">
                            <input
                                type="file"
                                className="form-control"
                                accept="image/*"
                                onChange={(event) => setPhoto(event.target.files?.[0] || null)}
                            />
                            {editing?.photo_path && (
                                <div className="mt-1"><PhotoLink resource="hse-tbm" row={editing} field="photo_path" label="Lihat foto tersimpan" /></div>
                            )}
                        </Field>
                    </form>
                </HseModal>
            )}
        </div>
    );
}

/* -------------------------------------------------------------------------
 * Safe man-hours
 * ---------------------------------------------------------------------- */

const emptyManhour = () => ({
    work_date: today(),
    area: '',
    contractor: '',
    worker_count: '',
    work_hours: '8',
    notes: '',
});

export function HseManhourSection({ rows = [], project, canEdit, onReload, onPrint }) {
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(emptyManhour());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    /* Error form milik modal; jangan terbawa ke halaman setelah modal ditutup. */
    useEffect(() => {
        if (!showModal) setError('');
    }, [showModal]);
    const [parameters, setParameters] = useState([]);
    const [areaMasterLoaded, setAreaMasterLoaded] = useState(false);
    const [areaMasterError, setAreaMasterError] = useState('');

    const filters = useHseFilters();
    const visibleRows = rows.filter((row) => (
        inDateRange(row.work_date, filters.from, filters.to)
        && matchesSearch(filters.search, [row.area, row.contractor, row.notes])
    ));

    const preview = (Number(form.worker_count) || 0) * (Number(form.work_hours) || 0);

    /* Area memakai master Plant Area yang sama dengan Engineering (menu
       Administrasi → Parameters, kategori plant_area). Satu sumber data:
       pilihan di sini tidak akan berbeda tulisan dengan gambar Engineering. */
    useEffect(() => {
        let alive = true;
        api.get('/system-parameters')
            .then((data) => { if (alive) setParameters(Array.isArray(data) ? data : []); })
            .catch((err) => { if (alive) setAreaMasterError(err.message || 'Master Plant Area gagal dimuat.'); })
            .finally(() => { if (alive) setAreaMasterLoaded(true); });
        return () => { alive = false; };
    }, []);

    const areaOptions = useMemo(() => buildPlantAreaOptions(
        parameters,
        (rows || []).map((row) => (row.area || '').trim()).filter(Boolean)
    ), [parameters, rows]);

    const openCreate = () => {
        setEditing(null);
        setForm(emptyManhour());
        setError('');
        setShowModal(true);
    };

    const openEdit = (row) => {
        setEditing(row);
        setForm({
            work_date: row.work_date ? String(row.work_date).slice(0, 10) : today(),
            area: row.area || '',
            contractor: row.contractor || '',
            worker_count: row.worker_count ?? '',
            work_hours: row.work_hours ?? '8',
            notes: row.notes || '',
        });
        setError('');
        setShowModal(true);
    };

    const submit = async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');

        try {
            await submitHseForm(
                editing ? `/hse-manhours/${editing.id}` : '/hse-manhours',
                { ...form, project_id: project?.id },
                {},
                editing ? 'PUT' : 'POST'
            );
            setShowModal(false);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan man-hours.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (row) => {
        const ok = await confirmDelete(`Hapus man-hours ${fmtDate(row.work_date)} - ${row.area || '-'}?`);
        if (!ok) return;

        try {
            await api.del(`/hse-manhours/${row.id}`);
            if (onReload) onReload();
        } catch (err) {
            setError(err.message || 'Gagal menghapus man-hours.');
        }
    };

    const totalManhours = rows.reduce((sum, row) => sum + (Number(row.manhours) || 0), 0);
    const workDays = new Set(rows.map((row) => String(row.work_date || '').slice(0, 10)).filter(Boolean)).size;

    return (
        <div>
            <SectionToolbar
                title="Safe man-hours"
                description="Jumlah pekerja × jam kerja per hari. Angka ini yang dipakai KPI, bukan konstanta."
                count={visibleRows.length}
            >
                <PrintButton onClick={onPrint} />
                {canEdit && <AddButton onClick={openCreate}>Input man-hours</AddButton>}
            </SectionToolbar>

            <HseTiles
                items={[
                    { label: 'Total man-hours', value: fmtNumber(totalManhours, 2), unit: 'jam', tone: 'primary' },
                    { label: 'Hari tercatat', value: fmtNumber(workDays, 0), unit: 'hari' },
                    { label: 'Baris catatan', value: fmtNumber(rows.length, 0), unit: 'baris' },
                ]}
            />

            <HseFilters
                search={filters.search}
                onSearchChange={filters.setSearch}
                placeholder="Cari area, kontraktor, atau catatan…"
                shown={visibleRows.length}
                total={rows.length}
                active={filters.active}
                onReset={filters.reset}
            >
                <DateRangeFilter
                    from={filters.from}
                    to={filters.to}
                    onFromChange={filters.setFrom}
                    onToChange={filters.setTo}
                    labelFrom="Kerja dari"
                    labelTo="Kerja sampai"
                />
            </HseFilters>

            <ErrorAlert message={showModal ? '' : error} />

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th>Tanggal</Th>
                                <Th style={{ minWidth: 180 }}>Area &amp; kontraktor</Th>
                                <Th>Pekerja &amp; jam</Th>
                                <Th className="text-end">Man-hours</Th>
                                <Th style={{ minWidth: 160 }}>Catatan</Th>
                                <Th className="text-center" style={{ width: '1%' }}>Aksi</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={6}
                                    title={filters.active ? 'Tidak ada man-hours yang cocok' : 'Belum ada catatan man-hours'}
                                    message={filters.active
                                        ? 'Tidak ada man-hours yang cocok dengan filter. Ubah kata kunci atau reset filter.'
                                        : 'Belum ada catatan man-hours. KPI akan tetap 0 sampai ada data.'}
                                    actionLabel={filters.active ? 'Tampilkan semua data' : (canEdit ? 'Isi man-hours pertama' : null)}
                                    onAction={filters.active ? filters.reset : openCreate}
                                />
                            ) : visibleRows.map((row) => (
                                <tr key={row.id}>
                                    <td className="text-nowrap pcm-cell-strong">{fmtDate(row.work_date)}</td>
                                    <td>
                                        <div>{row.area || '-'}</div>
                                        <div className="pcm-cell-sub">{row.contractor || '-'}</div>
                                    </td>
                                    <td className="text-nowrap">
                                        <div>{fmtNumber(row.worker_count, 0)} pekerja</div>
                                        <div className="pcm-cell-sub">{fmtNumber(row.work_hours, 2)} jam / orang</div>
                                    </td>
                                    <td className="text-nowrap text-end pcm-cell-strong">{fmtNumber(row.manhours, 2)}</td>
                                    <td className="pcm-cell-sub">{row.notes || '-'}</td>
                                    <td className="text-center text-nowrap">
                                        <RowActions>
                                            {canEdit && (
                                                <button key="edit" type="button" className="pcm-btn pcm-btn--sm" onClick={() => openEdit(row)}>
                                                    Ubah
                                                </button>
                                            )}
                                            {canEdit && (
                                                <button key="del" type="button" className="pcm-btn pcm-btn--sm pcm-btn--danger" onClick={() => remove(row)}>
                                                    Hapus
                                                </button>
                                            )}
                                        </RowActions>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {showModal && (
                <HseModal
                    title={editing ? 'Ubah man-hours' : 'Input safe man-hours'}
                    subtitle="Total dihitung server: jumlah pekerja × jam kerja."
                    onClose={() => setShowModal(false)}
                    footer={(
                        <>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowModal(false)}>
                                Batal
                            </button>
                            <button type="submit" form="hse-manhour-form" className="btn btn-primary btn-sm" disabled={busy}>
                                {busy ? 'Menyimpan…' : 'Simpan'}
                            </button>
                        </>
                    )}
                >
                    <form id="hse-manhour-form" onSubmit={submit} className="row g-3">
                        {error && <div className="col-12"><ErrorAlert message={error} /></div>}

                        <Field label="Tanggal" required hint="Satu tanggal + area + kontraktor hanya boleh dicatat sekali.">
                            <input
                                type="date"
                                className="form-control"
                                required
                                value={form.work_date}
                                onChange={(event) => setForm({ ...form, work_date: event.target.value })}
                            />
                        </Field>

                        <Field
                            label="Area"
                            hint={areaMasterError ? areaMasterError : areaOptions.length === 0 && areaMasterLoaded
                                ? 'Master Plant Area belum diisi. Tambahkan di Administrasi → Master Parameter (kategori Plant Area).'
                                : 'Pilihan diambil dari master Plant Area (Administrasi → Master Parameter) yang juga dipakai Engineering.'}
                        >
                            <SearchSelect
                                value={form.area || ''}
                                onChange={(val) => setForm({ ...form, area: val })}
                                options={areaOptions}
                                placeholder={areaMasterLoaded ? 'Pilih area plant…' : 'Memuat area…'}
                                disabled={!areaMasterLoaded}
                                allowCustom={areaMasterLoaded && areaOptions.length === 0}
                                ariaLabel="Area"
                            />
                        </Field>

                        <Field label="Kontraktor / subcon">
                            <input
                                className="form-control"
                                value={form.contractor}
                                onChange={(event) => setForm({ ...form, contractor: event.target.value })}
                            />
                        </Field>

                        <Field label="Jumlah pekerja" required hint="1 sampai 5.000 orang per baris.">
                            <input
                                type="number"
                                min="1"
                                max="5000"
                                className="form-control"
                                required
                                value={form.worker_count}
                                onChange={(event) => setForm({ ...form, worker_count: event.target.value })}
                            />
                        </Field>

                        <Field label="Jam kerja per orang" required hint="Maksimal 24 jam per orang per hari.">
                            <input
                                type="number"
                                min="0.5"
                                max="24"
                                step="0.5"
                                className="form-control"
                                required
                                value={form.work_hours}
                                onChange={(event) => setForm({ ...form, work_hours: event.target.value })}
                            />
                        </Field>

                        <Field
                            label="Total man-hours"
                            hint={Number(form.worker_count) > 0
                                ? `${fmtNumber(form.worker_count, 0)} pekerja × ${fmtNumber(form.work_hours, 2)} jam = ${fmtNumber(preview, 2)} man-hours`
                                : 'Isi jumlah pekerja. Total muncul otomatis (pekerja × jam) dan dihitung ulang oleh server.'}
                        >
                            <input
                                className="form-control"
                                readOnly
                                value={fmtNumber(preview, 2)}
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
                    </form>
                </HseModal>
            )}
        </div>
    );
}
