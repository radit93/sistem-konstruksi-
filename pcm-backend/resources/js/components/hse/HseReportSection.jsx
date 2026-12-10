import React, { useMemo, useState } from 'react';
import {
    DateRangeFilter, EmptyState, FilterField, HAZARD_STATUS, HseFilters, LOG_KINDS, LOG_STATUS,
    PERMIT_STATUS, PERMIT_TYPES, SectionToolbar, StatusBadge, Th, fmtDate, fmtNumber,
    isOverdue, labelOf, localDateOf, matchesSearch, today,
} from './HseShared';

/**
 * Laporan HSE per periode: pilih rentang tanggal, lihat rekap per modul dan
 * rincian datanya, lalu cetak PDF bertanda tangan. Baris diambil dari data
 * project aktif yang sudah dimuat (periodRows dari HseTab).
 */

const pad = (number) => String(number).padStart(2, '0');
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const PRESETS = [
    ['7 hari terakhir', () => {
        const start = new Date();
        start.setDate(start.getDate() - 6);
        return { from: dateKey(start), to: today() };
    }],
    ['Bulan ini', () => {
        const now = new Date();
        return { from: dateKey(new Date(now.getFullYear(), now.getMonth(), 1)), to: today() };
    }],
    ['Bulan lalu', () => {
        const now = new Date();
        return {
            from: dateKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
            to: dateKey(new Date(now.getFullYear(), now.getMonth(), 0)),
        };
    }],
];

const MODULES = [
    ['log', 'Log Harian'],
    ['permit', 'Permit (PTW)'],
    ['hazard', 'Hazard'],
    ['tbm', 'Toolbox Meeting'],
    ['manhours', 'Man-hours'],
];

const count = (rows, test) => rows.filter(test).length;

export function HseReportSection({ periodRows, period, onPeriodChange, periodValid, onPrint }) {
    const [moduleFilter, setModuleFilter] = useState('');
    const [search, setSearch] = useState('');

    const rows = periodRows || { logs: [], permits: [], hazards: [], tbm: [], manhours: [] };

    /* Rekap: satu baris per modul. */
    const recap = useMemo(() => {
        const totalHours = rows.manhours.reduce((sum, row) => sum + (Number(row.manhours) || 0), 0);
        const workDays = new Set(rows.manhours.map((row) => String(row.work_date).slice(0, 10))).size;
        const attendees = rows.tbm.reduce((sum, row) => sum + (Number(row.attendees_count) || 0), 0);

        return [
            {
                key: 'log', label: 'Log Harian', total: rows.logs.length, unit: 'catatan',
                detail: [
                    ['Open', count(rows.logs, (r) => r.status === 'open'), 'warning'],
                    ['Insiden', count(rows.logs, (r) => r.kind === 'incident'), 'neutral'],
                    ['LTI', count(rows.logs, (r) => r.is_lti), 'danger'],
                ],
            },
            {
                key: 'permit', label: 'Permit (PTW)', total: rows.permits.length, unit: 'izin',
                detail: [
                    ['Disetujui/ditutup', count(rows.permits, (r) => ['APPROVED', 'CLOSED'].includes(r.status)), 'success'],
                    ['Menunggu', count(rows.permits, (r) => r.status === 'PENDING'), 'warning'],
                    ['Ditolak', count(rows.permits, (r) => r.status === 'REJECTED'), 'danger'],
                    ['Kedaluwarsa', count(rows.permits, (r) => r.status === 'EXPIRED'), 'warning'],
                ],
            },
            {
                key: 'hazard', label: 'Hazard', total: rows.hazards.length, unit: 'temuan',
                detail: [
                    ['Ditutup', count(rows.hazards, (r) => r.status === 'CLOSED'), 'success'],
                    ['Belum selesai', count(rows.hazards, (r) => r.status !== 'CLOSED'), 'warning'],
                    ['Lewat tenggat', count(rows.hazards, isOverdue), 'danger'],
                ],
            },
            {
                key: 'tbm', label: 'Toolbox Meeting', total: rows.tbm.length, unit: 'kegiatan',
                detail: [['Peserta', attendees, 'neutral']],
            },
            {
                key: 'manhours', label: 'Man-hours', total: rows.manhours.length, unit: 'baris',
                detail: [
                    ['Total jam', fmtNumber(totalHours, 2), 'neutral'],
                    ['Hari kerja', workDays, 'neutral'],
                ],
            },
        ];
    }, [rows]);

    /* Rincian: semua baris periode dalam satu register, urut tanggal terbaru. */
    const detailRows = useMemo(() => {
        const list = [
            ...rows.logs.map((r) => ({
                id: `log-${r.id}`, module: 'log', no: r.log_no, date: r.log_date,
                title: r.description, sub: [labelOf(LOG_KINDS, r.kind), r.location].filter(Boolean).join(' · '),
                status: <StatusBadge value={r.status} list={LOG_STATUS} />,
            })),
            ...rows.permits.map((r) => ({
                id: `permit-${r.id}`, module: 'permit', no: r.permit_no, date: localDateOf(r.valid_from),
                title: labelOf(PERMIT_TYPES, r.permit_type), sub: [r.work_location, r.applicant_name].filter(Boolean).join(' · '),
                status: <StatusBadge value={r.status} list={PERMIT_STATUS} />,
            })),
            ...rows.hazards.map((r) => ({
                id: `hazard-${r.id}`, module: 'hazard', no: r.hazard_no, date: r.found_date,
                title: r.description, sub: [r.location, r.pic_name && `PIC ${r.pic_name}`].filter(Boolean).join(' · '),
                status: <StatusBadge value={r.status} list={HAZARD_STATUS} />,
            })),
            ...rows.tbm.map((r) => ({
                id: `tbm-${r.id}`, module: 'tbm', no: null, date: r.tbm_date,
                title: r.topic, sub: [r.location, r.leader_name, `${fmtNumber(r.attendees_count, 0)} peserta`].filter(Boolean).join(' · '),
                status: <span className="pcm-chip pcm-chip--neutral">Tercatat</span>,
            })),
            ...rows.manhours.map((r) => ({
                id: `manhours-${r.id}`, module: 'manhours', no: null, date: r.work_date,
                title: `${fmtNumber(r.manhours, 2)} jam kerja`,
                sub: [r.area, r.contractor, `${fmtNumber(r.worker_count, 0)} pekerja x ${fmtNumber(r.work_hours, 1)} jam`].filter(Boolean).join(' · '),
                status: <span className="pcm-chip pcm-chip--neutral">Tercatat</span>,
            })),
        ];
        return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }, [rows]);

    const visibleRows = detailRows.filter((row) => (
        (!moduleFilter || row.module === moduleFilter)
        && matchesSearch(search, [row.no, row.title, row.sub])
    ));

    const filterActive = Boolean(moduleFilter || search.trim());
    const resetFilters = () => { setModuleFilter(''); setSearch(''); };
    const activePreset = PRESETS.find(([, range]) => {
        const value = range();
        return value.from === period?.from && value.to === period?.to;
    });

    return (
        <div>
            <SectionToolbar
                title="Laporan HSE per periode"
                description="Rekap dan rincian data HSE dalam rentang tanggal. Cetak PDF berisi tabel tiap modul dan kolom tanda tangan HSE serta Project Manager."
                count={periodValid ? detailRows.length : 0}
            >
                <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={onPrint}
                    disabled={!periodValid}
                >
                    Cetak laporan periode
                </button>
            </SectionToolbar>

            {/* Pilihan periode */}
            <div className="pcm-card mb-3">
                <div className="pcm-card__body d-flex flex-wrap align-items-end gap-3">
                    <div className="d-flex flex-wrap gap-2">
                        {PRESETS.map(([label, range]) => (
                            <button
                                key={label}
                                type="button"
                                className={`btn btn-sm ${activePreset?.[0] === label ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => onPeriodChange(range())}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <DateRangeFilter
                        from={period?.from || ''}
                        to={period?.to || ''}
                        onFromChange={(value) => onPeriodChange({ ...period, from: value })}
                        onToChange={(value) => onPeriodChange({ ...period, to: value })}
                        labelFrom="Periode dari"
                        labelTo="Sampai"
                        showLabel
                    />
                </div>
                {!periodValid && (
                    <div className="pcm-card__body pt-0 small" style={{ color: 'var(--pcm-danger)' }}>
                        Isi tanggal awal dan akhir. Tanggal awal tidak boleh lebih akhir dari tanggal akhir.
                    </div>
                )}
            </div>

            {/* Rekap per modul */}
            <div className="pcm-card mb-3">
                <div className="pcm-card__head">
                    <div>
                        <h2 className="pcm-card__title">Rekap per modul</h2>
                        <span className="pcm-card__sub">
                            {periodValid ? `Periode ${fmtDate(period.from)} s.d. ${fmtDate(period.to)}` : 'Periode belum valid'}
                        </span>
                    </div>
                </div>
                <div className="table-responsive">
                    <table className="table align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th>Modul</Th>
                                <Th className="text-end">Jumlah</Th>
                                <Th>Rincian</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {recap.map((item) => (
                                <tr key={item.key}>
                                    <td className="pcm-cell-strong text-nowrap">{item.label}</td>
                                    <td className="text-end text-nowrap">
                                        <span className="pcm-cell-strong">{fmtNumber(periodValid ? item.total : 0, 0)}</span>
                                        <span className="pcm-cell-sub ms-1">{item.unit}</span>
                                    </td>
                                    <td>
                                        <div className="d-flex flex-wrap gap-2">
                                            {item.detail.map(([label, value, tone]) => (
                                                <span
                                                    key={label}
                                                    className={`pcm-chip pcm-chip--${Number(value) > 0 || typeof value === 'string' ? tone : 'neutral'}`}
                                                >
                                                    {label}: <strong className="ms-1">{periodValid ? value : 0}</strong>
                                                </span>
                                            ))}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Rincian data */}
            <HseFilters
                search={search}
                onSearchChange={setSearch}
                placeholder="Cari no. dokumen, uraian, lokasi, atau PIC…"
                shown={periodValid ? visibleRows.length : 0}
                total={periodValid ? detailRows.length : 0}
                active={filterActive}
                onReset={resetFilters}
            >
                <FilterField label="Modul" width={180}>
                    <select
                        className="form-select"
                        value={moduleFilter}
                        onChange={(event) => setModuleFilter(event.target.value)}
                        aria-label="Filter modul"
                    >
                        <option value="">Semua modul</option>
                        {MODULES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </FilterField>
            </HseFilters>

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th>Tanggal &amp; no.</Th>
                                <Th>Modul</Th>
                                <Th style={{ minWidth: 280 }}>Uraian</Th>
                                <Th>Status</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {!periodValid || visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={4}
                                    title={!periodValid ? 'Periode belum valid' : (filterActive ? 'Tidak ada data yang cocok' : 'Belum ada data di periode ini')}
                                    message={!periodValid
                                        ? 'Pilih rentang tanggal yang benar untuk menampilkan rincian.'
                                        : (filterActive
                                            ? 'Ubah kata kunci atau filter modul.'
                                            : 'Tidak ada log, permit, hazard, TBM, atau man-hours pada rentang tanggal ini. Coba rentang lain.')}
                                    actionLabel={periodValid && filterActive ? 'Tampilkan semua data' : null}
                                    onAction={resetFilters}
                                />
                            ) : visibleRows.map((row) => (
                                <tr key={row.id}>
                                    <td className="text-nowrap">
                                        <div className="pcm-cell-strong">{fmtDate(row.date)}</div>
                                        <div className="pcm-cell-sub">{row.no || '-'}</div>
                                    </td>
                                    <td className="text-nowrap">
                                        <span className="pcm-chip pcm-chip--neutral">{labelOf(MODULES, row.module)}</span>
                                    </td>
                                    <td>
                                        <div className="pcm-table-cell-2line">{row.title || '-'}</div>
                                        <div className="pcm-cell-sub">{row.sub || '-'}</div>
                                    </td>
                                    <td className="text-nowrap">{row.status}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
