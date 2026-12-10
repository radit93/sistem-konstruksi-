import React from 'react';
import {
    ErrorAlert, HseIcon, HseTiles, LoadingState, Th, fmtDate, fmtDateTime, fmtNumber, isOverdue,
} from './HseShared';

/**
 * Ringkasan HSE. Semua angka berasal dari /hse-summary yang menghitung baris
 * database; nilai null ditampilkan sebagai "-" (belum ada data), bukan nol
 * yang berpura-pura aman.
 */
export function HseSummarySection({
    summary,
    hazards = [],
    permits = [],
    loading = false,
    error = '',
    period = null,
    onPeriodChange,
    periodValid = false,
    onPrintPeriod,
    periodCounts = null,
}) {
    const periodCard = period && onPeriodChange && (
        <div className="pcm-card mb-4">
            <div className="pcm-card__head">
                <div style={{ maxWidth: 620 }}>
                    <h2 className="pcm-card__title">Laporan HSE per periode</h2>
                    <span className="pcm-card__sub">
                        Pilih rentang tanggal, lalu cetak PDF berisi ringkasan periode, tabel tiap modul,
                        dan kolom tanda tangan HSE serta Project Manager.
                    </span>
                </div>
            </div>
            <div className="pcm-card__body">
                <div className="d-flex flex-wrap align-items-end gap-2">
                    <div>
                        <label className="form-label pcm-form-label mb-1">Dari tanggal</label>
                        <input
                            type="date"
                            className="form-control form-control-sm"
                            value={period.from || ''}
                            onChange={(event) => onPeriodChange({ ...period, from: event.target.value })}
                        />
                    </div>
                    <div>
                        <label className="form-label pcm-form-label mb-1">Sampai tanggal</label>
                        <input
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
                    <div className="pcm-count d-block mt-2" style={{ whiteSpace: 'normal' }}>
                        Periode ini: <strong>{periodCounts.logs}</strong> log,{' '}
                        <strong>{periodCounts.permits}</strong> permit,{' '}
                        <strong>{periodCounts.hazards}</strong> hazard,{' '}
                        <strong>{periodCounts.tbm}</strong> TBM,{' '}
                        <strong>{periodCounts.manhours}</strong> baris man-hours.
                    </div>
                )}
            </div>
        </div>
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
                        Catat data lewat menu HSE di sidebar, lalu muat ulang halaman.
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
    const lti = summary.lti || {};

    const overdueRows = hazards.filter(isOverdue);
    const expiringRows = permits.filter((row) => {
        if (row.status !== 'APPROVED' || !row.valid_to) return false;
        const end = new Date(row.valid_to).getTime();
        if (Number.isNaN(end)) return false;
        const diff = end - Date.now();
        return diff >= 0 && diff <= 3 * 24 * 60 * 60 * 1000;
    });

    return (
        <div>
            {/* Safe man-hours dihitung sejak LTI terakhir (log insiden bertanda LTI). */}
            <HseTiles
                items={[
                    {
                        label: 'Safe man-hours',
                        value: fmtNumber(lti.since_last_lti ?? manhours.total, 2),
                        unit: 'jam',
                        tone: 'primary',
                        note: lti.last_lti_date
                            ? `Sejak LTI terakhir ${fmtDate(lti.last_lti_date)}, ${fmtNumber(lti.days_without_lti, 0)} hari tanpa LTI`
                            : `Belum ada LTI. ${fmtNumber(manhours.this_month, 2)} jam bulan ini, ${manhours.days_recorded || 0} hari tercatat`,
                    },
                    {
                        label: 'Toolbox meeting bulan ini',
                        value: fmtNumber(tbm.this_month, 0),
                        unit: 'kegiatan',
                        note: `${fmtNumber(tbm.total, 0)} total, ${fmtNumber(tbm.attendees_total, 0)} peserta tercatat`,
                    },
                    {
                        label: 'Hazard belum selesai',
                        value: fmtNumber(hazard.open, 0),
                        unit: 'temuan',
                        tone: hazard.overdue > 0 ? 'danger' : (hazard.open > 0 ? 'warning' : undefined),
                        note: `${fmtNumber(hazard.overdue, 0)} lewat tenggat, ${fmtNumber(hazard.closed, 0)} sudah ditutup`,
                    },
                    {
                        label: 'Permit aktif',
                        value: fmtNumber(permit.active, 0),
                        unit: 'izin',
                        tone: permit.expired > 0 ? 'warning' : undefined,
                        note: `${fmtNumber(permit.pending, 0)} menunggu, ${fmtNumber(permit.expired, 0)} kedaluwarsa`,
                    },
                ]}
            />

            <div className="row g-3 mb-4">
                <div className="col-lg-7">
                    <div className="pcm-card h-100">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title">Hazard lewat tenggat</h2>
                                <span className="pcm-card__sub">Dihitung dari status dan due date sebenarnya.</span>
                            </div>
                            <span className={`pcm-chip ${overdueRows.length > 0 ? 'pcm-chip--danger' : 'pcm-chip--neutral'}`}>
                                {overdueRows.length}
                            </span>
                        </div>
                        {overdueRows.length === 0 ? (
                            <div className="pcm-card__body pcm-cell-sub">
                                Tidak ada temuan yang melewati due date.
                            </div>
                        ) : (
                            <div className="table-responsive">
                                <table className="table align-middle pcm-table mb-0">
                                    <thead>
                                        <tr>
                                            <Th>Temuan</Th>
                                            <Th>PIC</Th>
                                            <Th>Due</Th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {overdueRows.slice(0, 8).map((row) => (
                                            <tr key={row.id}>
                                                <td>
                                                    <div className="pcm-cell-id">{row.hazard_no}</div>
                                                    <div className="pcm-cell-sub">{row.location || '-'}</div>
                                                </td>
                                                <td>{row.pic_name || row.pic_company || '-'}</td>
                                                <td className="text-nowrap">
                                                    <span className="pcm-chip pcm-chip--danger">{fmtDate(row.due_date)}</span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>

                <div className="col-lg-5">
                    <div className="pcm-card h-100">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title">Permit mendekati kedaluwarsa</h2>
                                <span className="pcm-card__sub">Permit disetujui yang berakhir dalam 3 hari.</span>
                            </div>
                            <span className={`pcm-chip ${expiringRows.length > 0 ? 'pcm-chip--warning' : 'pcm-chip--neutral'}`}>
                                {expiringRows.length}
                            </span>
                        </div>
                        <div className="pcm-card__body">
                            {expiringRows.length === 0 ? (
                                <p className="pcm-cell-sub mb-0">
                                    Tidak ada permit yang berakhir dalam 3 hari ke depan.
                                </p>
                            ) : (
                                <ul className="list-unstyled mb-0 small">
                                    {expiringRows.slice(0, 8).map((row) => (
                                        <li
                                            key={row.id}
                                            className="d-flex justify-content-between py-1"
                                            style={{ borderBottom: '1px solid var(--pcm-line-soft)' }}
                                        >
                                            <span className="pcm-cell-id">{row.permit_no}</span>
                                            <span className="pcm-cell-sub">{fmtDateTime(row.valid_to)}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <div className="pcm-kpi__foot">
                                TBM terakhir: <strong>{fmtDate(tbm.last_date)}</strong>
                                <br />
                                Hazard dilaporkan bulan ini: <strong>{fmtNumber(hazard.reported_this_month, 0)}</strong>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {periodCard}
        </div>
    );
}
