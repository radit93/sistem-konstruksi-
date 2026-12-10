import React, { useMemo, useState } from 'react';
import {
    DateRangeFilter, EmptyState, HAZARD_STATUS, LOG_KINDS, LOG_STATUS,
    PERMIT_STATUS, PERMIT_TYPES, SectionToolbar, StatusBadge, Th, fmtDate, fmtNumber,
    isOverdue, labelOf, localDateOf, matchesSearch, today,
} from './HseShared';

/**
 * Laporan HSE per periode dalam tiga langkah: pilih periode, baca ringkasan
 * per modul, periksa rincian, lalu cetak PDF bertanda tangan. Baris diambil dari data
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

const daysBetween = (from, to) => {
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    return Math.round((end - start) / 86400000) + 1;
};

/** Judul langkah bernomor supaya urutan halaman terbaca dari atas ke bawah. */
function StepTitle({ number, title, hint }) {
    return (
        <div className="d-flex align-items-baseline gap-2 mb-2">
            <span
                className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
                style={{
                    width: 24, height: 24, borderRadius: '50%', fontSize: 13, fontWeight: 700,
                    background: 'var(--pcm-primary)', color: '#fff', transform: 'translateY(-1px)',
                }}
            >
                {number}
            </span>
            <div>
                <h2 className="pcm-card__title mb-0">{title}</h2>
                {hint && <span className="pcm-card__sub">{hint}</span>}
            </div>
        </div>
    );
}

export function HseReportSection({ periodRows, period, onPeriodChange, periodValid, onPrint }) {
    const [moduleFilter, setModuleFilter] = useState('');
    const [search, setSearch] = useState('');

    const empty = { logs: [], permits: [], hazards: [], tbm: [], manhours: [] };
    const rows = periodValid && periodRows ? periodRows : empty;

    /* Ringkasan: satu kartu per modul, urutan sama dengan PDF. */
    const tiles = useMemo(() => {
        const totalHours = rows.manhours.reduce((sum, row) => sum + (Number(row.manhours) || 0), 0);
        const workDays = new Set(rows.manhours.map((row) => String(row.work_date).slice(0, 10))).size;
        const attendees = rows.tbm.reduce((sum, row) => sum + (Number(row.attendees_count) || 0), 0);
        const hazardOpen = count(rows.hazards, (r) => r.status !== 'CLOSED');
        const hazardOverdue = count(rows.hazards, isOverdue);
        const lti = count(rows.logs, (r) => r.is_lti);

        return [
            {
                key: 'log', label: 'Log harian', value: rows.logs.length, unit: 'catatan',
                note: `${count(rows.logs, (r) => r.kind === 'incident')} insiden · ${lti} LTI`,
                alert: lti > 0,
            },
            {
                key: 'permit', label: 'Permit (PTW)', value: rows.permits.length, unit: 'izin',
                note: `${count(rows.permits, (r) => ['APPROVED', 'CLOSED'].includes(r.status))} disetujui · ${count(rows.permits, (r) => r.status === 'PENDING')} menunggu`,
            },
            {
                key: 'hazard', label: 'Hazard', value: rows.hazards.length, unit: 'temuan',
                note: hazardOverdue > 0
                    ? `${hazardOpen} belum · ${hazardOverdue} lewat tenggat`
                    : `${count(rows.hazards, (r) => r.status === 'CLOSED')} selesai · ${hazardOpen} belum`,
                alert: hazardOverdue > 0,
            },
            {
                key: 'tbm', label: 'Toolbox meeting', value: rows.tbm.length, unit: 'kegiatan',
                note: `${fmtNumber(attendees, 0)} peserta`,
            },
            {
                key: 'manhours', label: 'Safe man-hours', value: fmtNumber(totalHours, 0), unit: 'jam',
                note: `${workDays} hari kerja tercatat`,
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
                title: r.work_scope || labelOf(PERMIT_TYPES, r.permit_type),
                sub: [labelOf(PERMIT_TYPES, r.permit_type), r.work_location, r.applicant_name].filter(Boolean).join(' · '),
                status: <StatusBadge value={r.status} list={PERMIT_STATUS} />,
            })),
            ...rows.hazards.map((r) => ({
                id: `hazard-${r.id}`, module: 'hazard', no: r.hazard_no, date: r.found_date,
                title: r.description, sub: [r.location, r.pic_name ? `PIC ${r.pic_name}` : 'PIC belum ditunjuk'].filter(Boolean).join(' · '),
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

    const moduleCounts = useMemo(() => detailRows.reduce((acc, row) => {
        acc[row.module] = (acc[row.module] || 0) + 1;
        return acc;
    }, {}), [detailRows]);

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
    const showModuleColumn = !moduleFilter;

    const tabs = [['', 'Semua', detailRows.length], ...MODULES.map(([key, label]) => [key, label, moduleCounts[key] || 0])];

    return (
        <div>
            <SectionToolbar
                title="Laporan HSE per periode"
                description="Pilih periode, periksa ringkasan dan rinciannya, lalu cetak PDF bertanda tangan."
            >
                <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={onPrint}
                    disabled={!periodValid}
                    title={periodValid ? 'Cetak laporan untuk periode ini' : 'Pilih periode yang benar dulu'}
                >
                    Cetak PDF periode ini
                </button>
            </SectionToolbar>

            {/* 1. Periode */}
            <div className="pcm-card mb-3">
                <div className="pcm-card__body">
                    <StepTitle number={1} title="Pilih periode" />
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
                        <div className="pcm-tabbar p-0" role="group" aria-label="Pilihan periode cepat">
                            {PRESETS.map(([label, range]) => (
                                <button
                                    key={label}
                                    type="button"
                                    aria-pressed={activePreset?.[0] === label}
                                    className={`pcm-tabbar__item${activePreset?.[0] === label ? ' is-active' : ''}`}
                                    style={{ height: 36 }}
                                    onClick={() => onPeriodChange(range())}
                                >
                                    {label}
                                </button>
                            ))}
                            {!activePreset && (
                                <span className="pcm-tabbar__item is-active" style={{ height: 36, cursor: 'default' }}>Kustom</span>
                            )}
                        </div>
                        <div className="d-flex align-items-center gap-2" style={{ minWidth: 0, maxWidth: '100%' }}>
                            <DateRangeFilter
                                from={period?.from || ''}
                                to={period?.to || ''}
                                onFromChange={(value) => onPeriodChange({ ...period, from: value })}
                                onToChange={(value) => onPeriodChange({ ...period, to: value })}
                                labelFrom="Dari tanggal"
                                labelTo="Sampai tanggal"
                            />
                        </div>
                    </div>
                    <div
                        className="small mt-2"
                        style={{ color: periodValid ? 'var(--pcm-muted)' : 'var(--pcm-danger)' }}
                        role={periodValid ? undefined : 'alert'}
                    >
                        {periodValid
                            ? <>Laporan mencakup <strong>{fmtDate(period.from)}</strong> s.d. <strong>{fmtDate(period.to)}</strong> ({daysBetween(period.from, period.to)} hari).</>
                            : 'Isi tanggal awal dan akhir. Tanggal awal tidak boleh lebih akhir dari tanggal akhir.'}
                    </div>
                </div>
            </div>

            {/* 2. Ringkasan */}
            <div className="mb-3">
                <StepTitle number={2} title="Ringkasan periode" hint="Klik kartu untuk melihat rincian modul tersebut." />
                <div className="row row-cols-2 row-cols-md-3 row-cols-xl-5 g-3">
                    {tiles.map((tile) => (
                        <div key={tile.key} className="col">
                            <button
                                type="button"
                                className="pcm-tile w-100 h-100 text-start d-flex flex-column justify-content-start"
                                style={{
                                    cursor: 'pointer',
                                    outline: moduleFilter === tile.key ? '2px solid var(--pcm-primary)' : undefined,
                                    outlineOffset: -1,
                                }}
                                aria-pressed={moduleFilter === tile.key}
                                onClick={() => setModuleFilter(moduleFilter === tile.key ? '' : tile.key)}
                            >
                                <span className="pcm-tile__label">{tile.label}</span>
                                <strong className="pcm-tile__value">
                                    {tile.value}
                                    <span className="pcm-tile__unit">{tile.unit}</span>
                                </strong>
                                <span
                                    className="pcm-kpi__foot mt-auto"
                                    style={tile.alert ? { color: 'var(--pcm-danger)', fontWeight: 600 } : undefined}
                                >
                                    {tile.note}
                                </span>
                            </button>
                        </div>
                    ))}
                </div>
            </div>

            {/* 3. Rincian */}
            <div className="pcm-card">
                <div className="pcm-card__body pb-2">
                    <StepTitle number={3} title="Rincian data" hint="Urut dari tanggal terbaru. Isi PDF mengikuti periode, bukan filter di bawah." />
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <div className="pcm-tabbar p-0" role="tablist" aria-label="Modul">
                            {tabs.map(([key, label, total]) => (
                                <button
                                    key={key || 'all'}
                                    type="button"
                                    role="tab"
                                    aria-selected={moduleFilter === key}
                                    className={`pcm-tabbar__item${moduleFilter === key ? ' is-active' : ''}`}
                                    style={{ height: 34, padding: '0 12px', fontSize: 13 }}
                                    onClick={() => setModuleFilter(key)}
                                >
                                    {label}
                                    <span className="ms-2" style={{ opacity: 0.75, fontWeight: 600 }}>{total}</span>
                                </button>
                            ))}
                        </div>
                        <input
                            type="search"
                            className="form-control form-control-sm pcm-filter-input"
                            style={{ flex: '0 1 280px' }}
                            placeholder="Cari no. dokumen, uraian, lokasi…"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            aria-label="Cari rincian"
                        />
                    </div>
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <Th style={{ width: 110 }}>Tanggal</Th>
                                <Th style={{ width: 170 }}>No. dokumen</Th>
                                {showModuleColumn && <Th style={{ width: 150 }}>Modul</Th>}
                                <Th style={{ minWidth: 260 }}>Uraian</Th>
                                <Th className="text-center" style={{ width: 150 }}>Status</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {!periodValid || visibleRows.length === 0 ? (
                                <EmptyState
                                    colSpan={showModuleColumn ? 5 : 4}
                                    title={!periodValid ? 'Periode belum valid' : (filterActive ? 'Tidak ada data yang cocok' : 'Belum ada data di periode ini')}
                                    message={!periodValid
                                        ? 'Pilih rentang tanggal yang benar di langkah 1.'
                                        : (filterActive
                                            ? 'Ubah kata kunci atau pilih tab "Semua".'
                                            : 'Tidak ada log, permit, hazard, TBM, atau man-hours pada rentang tanggal ini. Coba periode lain.')}
                                    actionLabel={periodValid && filterActive ? 'Tampilkan semua data' : null}
                                    onAction={resetFilters}
                                />
                            ) : visibleRows.map((row) => (
                                <tr key={row.id}>
                                    <td className="text-nowrap pcm-cell-strong">{fmtDate(row.date)}</td>
                                    <td className="text-nowrap">{row.no || <span className="pcm-cell-sub">-</span>}</td>
                                    {showModuleColumn && (
                                        <td className="text-nowrap">{labelOf(MODULES, row.module)}</td>
                                    )}
                                    <td>
                                        <div className="pcm-table-cell-2line">{row.title || '-'}</div>
                                        <div className="pcm-cell-sub">{row.sub || '-'}</div>
                                    </td>
                                    <td className="text-center text-nowrap">{row.status}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
