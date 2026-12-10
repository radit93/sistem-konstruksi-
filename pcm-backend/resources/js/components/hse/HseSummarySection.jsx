import React from 'react';
import {
    ErrorAlert, HseIcon, LoadingState, fmtDate, fmtDateTime, fmtNumber, isOverdue, today,
} from './HseShared';

/**
 * Ringkasan HSE = layar kerja harian petugas HSE:
 * 1. status keselamatan (safe man-hours sejak LTI),
 * 2. daftar hal yang perlu ditindak hari ini, langsung menuju layarnya,
 * 3. pintasan ke tiap modul dengan satu angka kunci,
 * 4. cetak laporan periode.
 * Semua angka berasal dari /hse-summary dan baris yang sudah dimuat.
 */

const TONE = {
    danger: { color: 'var(--pcm-danger)', background: 'var(--pcm-danger-soft)', border: 'var(--pcm-danger-line)' },
    warning: { color: 'var(--pcm-warning)', background: 'var(--pcm-warning-soft)', border: 'var(--pcm-warning-line)' },
    success: { color: 'var(--pcm-success)', background: 'var(--pcm-success-soft)', border: 'var(--pcm-success-line)' },
    neutral: { color: 'var(--pcm-muted)', background: 'var(--pcm-canvas)', border: 'var(--pcm-line)' },
};

const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

const pad = (number) => String(number).padStart(2, '0');
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/* Rentang cepat untuk laporan periode. */
const PERIOD_PRESETS = [
    {
        label: '7 hari terakhir',
        range: () => {
            const start = new Date();
            start.setDate(start.getDate() - 6);
            return { from: dateKey(start), to: today() };
        },
    },
    {
        label: 'Bulan ini',
        range: () => {
            const now = new Date();
            return { from: dateKey(new Date(now.getFullYear(), now.getMonth(), 1)), to: today() };
        },
    },
    {
        label: 'Bulan lalu',
        range: () => {
            const now = new Date();
            return {
                from: dateKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
                to: dateKey(new Date(now.getFullYear(), now.getMonth(), 0)),
            };
        },
    },
];

function IconBadge({ icon, tone = 'neutral' }) {
    const t = TONE[tone] || TONE.neutral;
    return (
        <span
            className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
            style={{
                width: 40, height: 40, borderRadius: 'var(--pcm-radius-control)',
                color: t.color, background: t.background, border: `1px solid ${t.border}`,
            }}
        >
            <HseIcon name={icon} />
        </span>
    );
}

function MiniStat({ label, value, unit }) {
    return (
        <div className="flex-fill" style={{ minWidth: 110 }}>
            <div className="pcm-tile__label">{label}</div>
            <div style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.125rem', color: 'var(--pcm-ink)' }}>
                {value}
                {unit && <span className="pcm-tile__unit">{unit}</span>}
            </div>
        </div>
    );
}

function SafetyCard({ summary }) {
    const manhours = summary.manhours || {};
    const lti = summary.lti || {};
    const hasLti = Boolean(lti.last_lti_date);
    const safeHours = lti.since_last_lti ?? manhours.total ?? 0;

    return (
        <div className="pcm-card h-100">
            <div className="pcm-card__head">
                <div>
                    <h2 className="pcm-card__title">Status keselamatan</h2>
                    <span className="pcm-card__sub">Safe man-hours dihitung ulang dari nol setiap ada LTI.</span>
                </div>
                <span className={`pcm-chip ${hasLti ? 'pcm-chip--warning' : 'pcm-chip--success'}`}>
                    {hasLti ? `LTI terakhir ${fmtDate(lti.last_lti_date)}` : 'Tanpa LTI'}
                </span>
            </div>
            <div className="pcm-card__body">
                <div className="d-flex align-items-center gap-3 mb-3">
                    <IconBadge icon="shield" tone={hasLti ? 'warning' : 'success'} />
                    <div>
                        <div
                            style={{
                                fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '2.25rem',
                                lineHeight: 1.1, color: 'var(--pcm-ink)',
                            }}
                        >
                            {fmtNumber(safeHours, 0)}
                            <span className="pcm-tile__unit">jam aman</span>
                        </div>
                        <div className="pcm-cell-sub">
                            {hasLti
                                ? `Sejak LTI terakhir, ${fmtNumber(lti.days_without_lti, 0)} hari tanpa LTI.`
                                : 'Belum pernah ada LTI di project ini.'}
                        </div>
                    </div>
                </div>
                <div
                    className="d-flex flex-wrap gap-3 pt-3"
                    style={{ borderTop: '1px solid var(--pcm-line-soft)' }}
                >
                    <MiniStat label="Bulan ini" value={fmtNumber(manhours.this_month, 0)} unit="jam" />
                    <MiniStat label="Hari kerja tercatat" value={fmtNumber(manhours.days_recorded, 0)} unit="hari" />
                    <MiniStat label="Total LTI" value={fmtNumber(lti.lti_total, 0)} unit="kejadian" />
                </div>
            </div>
        </div>
    );
}

function ActionCard({ actions, onNavigate }) {
    const open = actions.filter((item) => item.active);

    return (
        <div className="pcm-card h-100">
            <div className="pcm-card__head">
                <div>
                    <h2 className="pcm-card__title">Perlu tindakan</h2>
                    <span className="pcm-card__sub">Klik untuk membuka layar yang perlu ditindaklanjuti.</span>
                </div>
                <span className={`pcm-chip ${open.length ? 'pcm-chip--warning' : 'pcm-chip--success'}`}>
                    {open.length ? `${open.length} hal` : 'Semua beres'}
                </span>
            </div>

            {open.length === 0 ? (
                <div className="pcm-card__body d-flex align-items-center gap-3">
                    <IconBadge icon="check" tone="success" />
                    <div>
                        <div className="fw-bold" style={{ color: 'var(--pcm-ink)' }}>Tidak ada yang tertunda</div>
                        <div className="pcm-cell-sub">
                            Tidak ada permit menunggu, hazard lewat tenggat, atau catatan harian yang terlewat.
                        </div>
                    </div>
                </div>
            ) : (
                <div className="pcm-card__body--flush">
                    {open.map((item, index) => (
                        <button
                            key={item.key}
                            type="button"
                            className="w-100 text-start d-flex align-items-center gap-3 border-0 bg-transparent"
                            style={{
                                padding: '.75rem 1.125rem',
                                borderTop: index ? '1px solid var(--pcm-line-soft)' : 'none',
                                cursor: onNavigate ? 'pointer' : 'default',
                            }}
                            onClick={() => onNavigate && onNavigate(item.tab)}
                        >
                            <IconBadge icon={item.icon} tone={item.tone} />
                            <span className="flex-grow-1">
                                <span className="d-block fw-bold" style={{ color: 'var(--pcm-ink)' }}>{item.title}</span>
                                <span className="d-block pcm-cell-sub">{item.hint}</span>
                            </span>
                            {item.count !== undefined && (
                                <span
                                    style={{
                                        fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.25rem',
                                        color: TONE[item.tone]?.color || 'var(--pcm-ink)',
                                    }}
                                >
                                    {fmtNumber(item.count, 0)}
                                </span>
                            )}
                            {onNavigate && <span style={{ color: 'var(--pcm-muted)' }}><HseIcon name="chevron" size="sm" /></span>}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

function ModuleCard({ module, onNavigate }) {
    const clickable = Boolean(onNavigate && module.tab);
    return (
        <button
            type="button"
            className="pcm-tile w-100 h-100 text-start"
            style={{ cursor: clickable ? 'pointer' : 'default' }}
            onClick={() => clickable && onNavigate(module.tab)}
            disabled={!clickable}
        >
            <span className="d-flex align-items-center justify-content-between mb-1">
                <span className="pcm-tile__label">{module.label}</span>
                <span style={{ color: 'var(--pcm-muted)' }}><HseIcon name={module.icon} size="sm" /></span>
            </span>
            <strong className="pcm-tile__value">
                {module.value}
                <span className="pcm-tile__unit">{module.unit}</span>
            </strong>
            <span className="pcm-kpi__foot">{module.note}</span>
        </button>
    );
}

function DetailLists({ overdueRows, expiringRows, onNavigate }) {
    if (!overdueRows.length && !expiringRows.length) return null;

    const list = (title, sub, tone, rows, render, tab) => (
        <div className="pcm-card h-100">
            <div className="pcm-card__head">
                <div>
                    <h2 className="pcm-card__title">{title}</h2>
                    <span className="pcm-card__sub">{sub}</span>
                </div>
                {onNavigate && (
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onNavigate(tab)}>
                        Lihat semua
                    </button>
                )}
            </div>
            <ul className="list-unstyled mb-0">
                {rows.slice(0, 5).map((row, index) => (
                    <li
                        key={row.id}
                        className="d-flex align-items-center justify-content-between gap-2"
                        style={{ padding: '.625rem 1.125rem', borderTop: index ? '1px solid var(--pcm-line-soft)' : 'none' }}
                    >
                        {render(row, tone)}
                    </li>
                ))}
            </ul>
            {rows.length > 5 && (
                <div className="pcm-cell-sub" style={{ padding: '.5rem 1.125rem', borderTop: '1px solid var(--pcm-line-soft)' }}>
                    dan {rows.length - 5} lainnya
                </div>
            )}
        </div>
    );

    return (
        <div className="row g-3 mb-4">
            {overdueRows.length > 0 && (
                <div className={expiringRows.length ? 'col-lg-6' : 'col-12'}>
                    {list(
                        'Hazard lewat tenggat',
                        'Belum selesai padahal due date sudah lewat.',
                        'danger',
                        overdueRows,
                        (row) => (
                            <>
                                <span>
                                    <span className="pcm-cell-id d-block">{row.hazard_no}</span>
                                    <span className="pcm-cell-sub">{row.location || '-'} · PIC {row.pic_name || row.pic_company || '-'}</span>
                                </span>
                                <span className="pcm-chip pcm-chip--danger text-nowrap">Due {fmtDate(row.due_date)}</span>
                            </>
                        ),
                        'hse_hazard'
                    )}
                </div>
            )}
            {expiringRows.length > 0 && (
                <div className={overdueRows.length ? 'col-lg-6' : 'col-12'}>
                    {list(
                        'Permit segera berakhir',
                        'Permit disetujui yang habis dalam 3 hari.',
                        'warning',
                        expiringRows,
                        (row) => (
                            <>
                                <span>
                                    <span className="pcm-cell-id d-block">{row.permit_no}</span>
                                    <span className="pcm-cell-sub">{row.work_location || '-'} · {row.applicant_name || '-'}</span>
                                </span>
                                <span className="pcm-chip pcm-chip--warning text-nowrap">s.d. {fmtDateTime(row.valid_to)}</span>
                            </>
                        ),
                        'hse_permit'
                    )}
                </div>
            )}
        </div>
    );
}

function PeriodReportCard({ period, onPeriodChange, periodValid, onPrintPeriod, periodCounts }) {
    if (!period || !onPeriodChange) return null;

    const activePreset = PERIOD_PRESETS.find((preset) => {
        const range = preset.range();
        return range.from === period.from && range.to === period.to;
    });

    return (
        <div className="pcm-card mb-4">
            <div className="pcm-card__head">
                <div>
                    <h2 className="pcm-card__title">Cetak laporan HSE per periode</h2>
                    <span className="pcm-card__sub">
                        PDF berisi ringkasan periode, tabel tiap modul, dan kolom tanda tangan HSE serta Project Manager.
                    </span>
                </div>
                <IconBadge icon="document" />
            </div>
            <div className="pcm-card__body">
                <div className="d-flex flex-wrap gap-2 mb-3">
                    {PERIOD_PRESETS.map((preset) => (
                        <button
                            key={preset.label}
                            type="button"
                            className={`btn btn-sm ${activePreset?.label === preset.label ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => onPeriodChange(preset.range())}
                        >
                            {preset.label}
                        </button>
                    ))}
                </div>
                <div className="d-flex flex-wrap align-items-end gap-2">
                    <div>
                        <label className="form-label pcm-form-label mb-1" htmlFor="hse-period-from">Dari tanggal</label>
                        <input
                            id="hse-period-from"
                            type="date"
                            className="form-control form-control-sm"
                            value={period.from || ''}
                            onChange={(event) => onPeriodChange({ ...period, from: event.target.value })}
                        />
                    </div>
                    <div>
                        <label className="form-label pcm-form-label mb-1" htmlFor="hse-period-to">Sampai tanggal</label>
                        <input
                            id="hse-period-to"
                            type="date"
                            className="form-control form-control-sm"
                            value={period.to || ''}
                            onChange={(event) => onPeriodChange({ ...period, to: event.target.value })}
                        />
                    </div>
                    <button
                        type="button"
                        className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                        onClick={onPrintPeriod}
                        disabled={!periodValid}
                    >
                        <HseIcon name="printer" size="sm" />
                        <span>Cetak laporan periode</span>
                    </button>
                </div>
                {!periodValid && (
                    <div className="small mt-2" style={{ color: 'var(--pcm-danger)' }}>
                        Tanggal awal harus diisi dan tidak boleh lebih akhir dari tanggal akhir.
                    </div>
                )}
                {periodValid && periodCounts && (
                    <div className="d-flex flex-wrap gap-2 mt-3">
                        {[
                            ['Log', periodCounts.logs],
                            ['Permit', periodCounts.permits],
                            ['Hazard', periodCounts.hazards],
                            ['TBM', periodCounts.tbm],
                            ['Man-hours', periodCounts.manhours],
                        ].map(([label, count]) => (
                            <span key={label} className="pcm-chip pcm-chip--neutral">
                                {label}: <strong className="ms-1">{fmtNumber(count, 0)}</strong>
                            </span>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export function HseSummarySection({
    summary,
    hazards = [],
    permits = [],
    tbmRows = [],
    manhourRows = [],
    logs = [],
    canEdit = false,
    canApprove = false,
    loading = false,
    error = '',
    period = null,
    onPeriodChange,
    periodValid = false,
    onPrintPeriod,
    periodCounts = null,
    onNavigate,
}) {
    const periodCard = (
        <PeriodReportCard
            period={period}
            onPeriodChange={onPeriodChange}
            periodValid={periodValid}
            onPrintPeriod={onPrintPeriod}
            periodCounts={periodCounts}
        />
    );

    if (loading && !summary) {
        return (
            <div>
                <LoadingState text="Menghitung ringkasan HSE project ini dari server." />
                {periodCard}
            </div>
        );
    }

    if (!summary) {
        return (
            <div>
                <ErrorAlert message={error} />
                <div className="pcm-state mb-4">
                    <span className="pcm-state__icon"><HseIcon name="shield" size="lg" /></span>
                    <p className="pcm-state__title">Ringkasan belum tersedia</p>
                    <p className="pcm-state__text">
                        Angka ringkasan muncul setelah ada log, permit, TBM, atau man-hours yang tercatat untuk project ini.
                    </p>
                    <button type="button" className="btn btn-outline-primary btn-sm mt-3" onClick={() => window.location.reload()}>
                        Muat ulang halaman
                    </button>
                </div>
                {periodCard}
            </div>
        );
    }

    const manhours = summary.manhours || {};
    const tbm = summary.tbm || {};
    const hazard = summary.hazards || {};
    const permit = summary.permits || {};
    const todayKey = today();

    const overdueRows = hazards.filter(isOverdue);
    const waitingVerification = hazards.filter((row) => row.status === 'RESOLVED').length;
    const expiringRows = permits.filter((row) => {
        if (row.status !== 'APPROVED' || !row.valid_to) return false;
        const diff = new Date(row.valid_to).getTime() - Date.now();
        return !Number.isNaN(diff) && diff >= 0 && diff <= THREE_DAYS;
    });
    const tbmToday = tbmRows.some((row) => String(row.tbm_date || '').slice(0, 10) === todayKey);
    const manhoursToday = manhourRows.some((row) => String(row.work_date || '').slice(0, 10) === todayKey);
    const openLogs = logs.filter((row) => row.status === 'open').length;

    /* Urutan = prioritas: keselamatan dulu, lalu administrasi harian. */
    const actions = [
        {
            key: 'hazard-overdue', active: hazard.overdue > 0, count: hazard.overdue, tone: 'danger', icon: 'alert',
            title: 'Hazard lewat tenggat', hint: 'Hubungi PIC dan pastikan perbaikan selesai.', tab: 'hse_hazard',
        },
        {
            key: 'permit-pending', active: canApprove && permit.pending > 0, count: permit.pending, tone: 'warning', icon: 'clipboard',
            title: 'Permit menunggu persetujuan', hint: 'Setujui atau tolak sebelum pekerjaan dimulai.', tab: 'hse_permit',
        },
        {
            key: 'hazard-verify', active: canApprove && waitingVerification > 0, count: waitingVerification, tone: 'warning', icon: 'check',
            title: 'Hazard menunggu verifikasi', hint: 'PIC sudah menandai selesai. Cek bukti lalu tutup atau buka kembali.', tab: 'hse_hazard',
        },
        {
            key: 'permit-expired', active: permit.expired > 0, count: permit.expired, tone: 'warning', icon: 'clock',
            title: 'Permit kedaluwarsa belum ditutup', hint: 'Tutup permit atau minta pemohon mengajukan perpanjangan.', tab: 'hse_permit',
        },
        {
            key: 'permit-expiring', active: expiringRows.length > 0, count: expiringRows.length, tone: 'warning', icon: 'clock',
            title: 'Permit berakhir dalam 3 hari', hint: 'Ingatkan pemohon bila pekerjaan belum selesai.', tab: 'hse_permit',
        },
        {
            key: 'tbm-today', active: canEdit && !tbmToday, tone: 'neutral', icon: 'users',
            title: 'Toolbox meeting hari ini belum dicatat', hint: tbm.last_date ? `TBM terakhir ${fmtDate(tbm.last_date)}.` : 'Belum ada TBM tercatat di project ini.', tab: 'hse_tbm',
        },
        {
            key: 'manhours-today', active: canEdit && !manhoursToday, tone: 'neutral', icon: 'calendar',
            title: 'Man-hours hari ini belum diisi', hint: 'Isi jumlah pekerja dan jam kerja per area.', tab: 'hse_manhours',
        },
    ];

    const modules = [
        {
            label: 'Hazard', icon: 'alert', tab: 'hse_hazard',
            value: fmtNumber(hazard.open, 0), unit: 'terbuka',
            note: `${fmtNumber(hazard.reported_this_month, 0)} dilaporkan bulan ini, ${fmtNumber(hazard.closed, 0)} ditutup`,
        },
        {
            label: 'Permit', icon: 'clipboard', tab: 'hse_permit',
            value: fmtNumber(permit.active, 0), unit: 'aktif',
            note: `${fmtNumber(permit.pending, 0)} menunggu, ${fmtNumber(permit.total, 0)} total`,
        },
        {
            label: 'TBM', icon: 'users', tab: 'hse_tbm',
            value: fmtNumber(tbm.this_month, 0), unit: 'bulan ini',
            note: `${fmtNumber(tbm.attendees_total, 0)} peserta tercatat`,
        },
        {
            label: 'Man-hours', icon: 'calendar', tab: 'hse_manhours',
            value: fmtNumber(manhours.total, 0), unit: 'jam total',
            note: `${fmtNumber(manhours.days_recorded, 0)} hari kerja tercatat`,
        },
        {
            label: 'Log harian', icon: 'document', tab: 'hse_log',
            value: fmtNumber(logs.length, 0), unit: 'catatan',
            note: `${fmtNumber(openLogs, 0)} masih open`,
        },
    ];

    return (
        <div>
            <ErrorAlert message={error} />

            <div className="row g-3 mb-4">
                <div className="col-xl-5">
                    <SafetyCard summary={summary} />
                </div>
                <div className="col-xl-7">
                    <ActionCard actions={actions} onNavigate={onNavigate} />
                </div>
            </div>

            <DetailLists overdueRows={overdueRows} expiringRows={expiringRows} onNavigate={onNavigate} />

            <div className="d-flex align-items-baseline justify-content-between mb-2">
                <h2 className="pcm-card__title">Modul HSE</h2>
                <span className="pcm-cell-sub">Klik kartu untuk membuka modul.</span>
            </div>
            <div className="row g-3 mb-4">
                {modules.map((module) => (
                    <div key={module.tab} className="col-6 col-md-4 col-xl">
                        <ModuleCard module={module} onNavigate={onNavigate} />
                    </div>
                ))}
            </div>

            {periodCard}
        </div>
    );
}
