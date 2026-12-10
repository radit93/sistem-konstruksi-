import React, { useEffect, useMemo, useState } from 'react';
import { can } from '../auth';
import { ProjectGuard } from './ProjectGuard';
import {
    ErrorAlert, HAZARD_CATEGORIES, HAZARD_SEVERITIES, HAZARD_STATUS, HsePageHead, HsePrintStyles,
    LOG_KINDS, LOG_STATUS, LoadingState, PERMIT_TYPES, PERMIT_STATUS, PrintButton, PrintSheet, SHIFTS,
    fmtDate, fmtDateTime, fmtNumber, inDateRange, labelOf, loadHseOptions, localDateOf, monthRange,
} from './hse/HseShared';
import { HseReportSection } from './hse/HseReportSection';
import { HseLogSection } from './hse/HseLogSection';
import { HsePermitSection } from './hse/HsePermitSection';
import { HseHazardSection } from './hse/HseHazardSection';
import { HseTbmSection, HseManhourSection } from './hse/HseOperationsSections';

/* Satu menu sidebar = satu layar. Id menu HSE dipetakan ke bagian yang
   dirender; tidak ada lagi tab pil di dalam halaman. */
const SECTION_TABS = {
    hse_log: 'log',
    hse_permit: 'permit',
    hse_hazard: 'hazard',
    hse_tbm: 'tbm',
    hse_manhours: 'manhours',
    hse_report: 'report',
};

const SECTION_LABELS = {
    log: 'Log Harian',
    permit: 'Permit to Work',
    hazard: 'Hazard & Temuan',
    tbm: 'Toolbox Meeting',
    manhours: 'Safe Man-hours',
    report: 'Laporan Periode',
};

export function HseTab({
    currentSection = 'hse_permit',
    projects = [],
    hseLogs = [],
    hsePermits = [],
    hseHazards = [],
    hseTbm = [],
    hseManhours = [],
    user,
    onReload,
    activeProjectId,
    onSetActiveProject,
    /* Opsional: status muat dari loader global (app.jsx). */
    loading = false,
    error = '',
}) {
    const canViewHse = can(user, 'hse.view') || can(user, 'hse.write');
    const canEdit = can(user, 'hse.write');
    const canApprove = can(user, 'hse.approve');
    const canReport = can(user, 'hse.hazard.report') || canEdit;
    /* D-4 (a): pelaksana mengajukan permit, HSE menyetujui. */
    const canRequestPermit = can(user, 'hse.permit.request') || canEdit;

    /* Role non-HSE hanya membuka layar hazard dan, bila boleh mengajukan
       PTW, layar permit. Section lain hanya untuk hse.view. */
    const requested = SECTION_TABS[currentSection];
    const tab = canViewHse
        ? (requested || 'permit')
        : (requested === 'permit' && canRequestPermit ? 'permit' : 'hazard');

    /* Daftar pilihan (jenis permit, kategori hazard, dll.) dari master. */
    const [, setOptionsVersion] = useState(0);
    useEffect(() => {
        let alive = true;
        loadHseOptions().then((ok) => { if (alive && ok) setOptionsVersion((v) => v + 1); });
        return () => { alive = false; };
    }, []);

    const [printMode, setPrintMode] = useState(null);
    const [period, setPeriod] = useState(() => monthRange());

    const activeProject = useMemo(
        () => (projects || []).find((project) => String(project.id) === String(activeProjectId)) || null,
        [projects, activeProjectId]
    );

    const byProject = (rows) => (rows || []).filter(
        (row) => String(row.project_id) === String(activeProjectId)
    );

    const logs = useMemo(() => byProject(hseLogs), [hseLogs, activeProjectId]);
    const permits = useMemo(() => byProject(hsePermits), [hsePermits, activeProjectId]);
    const hazards = useMemo(() => byProject(hseHazards), [hseHazards, activeProjectId]);
    const tbm = useMemo(() => byProject(hseTbm), [hseTbm, activeProjectId]);
    const manhours = useMemo(() => byProject(hseManhours), [hseManhours, activeProjectId]);

    /* Baris yang masuk ke laporan periode. Setiap modul punya tanggal acuan
       sendiri: log_date, valid_from, found_date, tbm_date, work_date. */
    const periodRows = useMemo(() => {
        const inRange = (value) => inDateRange(value, period?.from, period?.to);
        return {
            logs: logs.filter((row) => inRange(row.log_date)),
            permits: permits.filter((row) => inRange(localDateOf(row.valid_from))),
            hazards: hazards.filter((row) => inRange(row.found_date)),
            tbm: tbm.filter((row) => inRange(row.tbm_date)),
            manhours: manhours.filter((row) => inRange(row.work_date)),
        };
    }, [logs, permits, hazards, tbm, manhours, period]);

    const periodValid = Boolean(period?.from && period?.to && period.from <= period.to);

    const periodSummary = useMemo(() => {
        const rows = periodRows;
        const totalManhours = rows.manhours.reduce((sum, row) => sum + (Number(row.manhours) || 0), 0);
        const workDays = new Set(rows.manhours.map((row) => String(row.work_date).slice(0, 10))).size;
        const attendees = rows.tbm.reduce((sum, row) => sum + (Number(row.attendees_count) || 0), 0);
        const hazardsDone = rows.hazards.filter((row) => row.status === 'CLOSED').length;
        const hazardsLeft = rows.hazards.length - hazardsDone;
        const permitsApproved = rows.permits.filter((row) => row.status === 'APPROVED' || row.status === 'CLOSED').length;
        const permitsPending = rows.permits.filter((row) => row.status === 'PENDING').length;

        return [
            {
                label: 'Safe man-hours',
                value: `${fmtNumber(totalManhours, 2)} jam`,
                note: `${workDays} hari tercatat`,
            },
            {
                label: 'Toolbox meeting',
                value: `${fmtNumber(rows.tbm.length, 0)} kegiatan`,
                note: `${fmtNumber(attendees, 0)} peserta`,
            },
            {
                label: 'Hazard dilaporkan',
                value: `${fmtNumber(rows.hazards.length, 0)} temuan`,
                note: `${fmtNumber(hazardsDone, 0)} selesai · ${fmtNumber(hazardsLeft, 0)} belum`,
            },
            {
                label: 'Permit to work',
                value: `${fmtNumber(rows.permits.length, 0)} izin`,
                note: `${fmtNumber(permitsApproved, 0)} disetujui · ${fmtNumber(permitsPending, 0)} menunggu`,
            },
        ];
    }, [periodRows]);

    useEffect(() => {
        if (!printMode) return undefined;
        const timer = window.setTimeout(() => window.print(), 80);
        return () => window.clearTimeout(timer);
    }, [printMode]);

    useEffect(() => {
        const reset = () => setPrintMode(null);
        window.addEventListener('afterprint', reset);
        return () => window.removeEventListener('afterprint', reset);
    }, []);

    const printSections = useMemo(() => {
        if (!printMode) return [];

        const source = printMode === 'period'
            ? periodRows
            : { logs, permits, hazards, tbm, manhours };

        const sameDayPeriod = (from, to) => {
            const start = fmtDateTime(from);
            const end = fmtDateTime(to);
            const [startDate, startTime] = start.split(', ');
            const [endDate, endTime] = end.split(', ');
            return startDate === endDate && startTime && endTime ? `${startDate}, ${startTime} – ${endTime}` : `${start} s.d. ${end}`;
        };

        /* widths: proporsi per kolom untuk A4 portrait (total 96, kolom No di luar hitungan). */
        const definitions = {
            log: {
                title: 'Log Harian HSE',
                code: 'LOG',
                description: 'Catatan briefing, inspeksi, induksi, dan kejadian lapangan.',
                columns: ['No. Log', 'Tanggal', 'Jenis', 'Lokasi', 'Uraian', 'Tindakan', 'PIC', 'Due', 'Status'],
                widths: [12, 10, 9, 9, 17, 14, 8, 10, 7],
                nowrap: [1, 7],
                rows: source.logs.map((row) => [
                    row.log_no, fmtDate(row.log_date),
                    `${labelOf(LOG_KINDS, row.kind)}${row.is_lti ? ' (LTI)' : ''}`,
                    row.location, row.description, row.action_taken, row.pic,
                    fmtDate(row.due_date), labelOf(LOG_STATUS, row.status),
                ]),
            },
            permit: {
                title: 'Permit to Work (PTW)',
                code: 'PTW',
                description: 'Izin kerja berisiko dan status persetujuan HSE.',
                columns: ['No. Permit', 'Jenis', 'Lingkup pekerjaan', 'Lokasi', 'Line', 'Pemohon', 'Masa berlaku', 'Status'],
                widths: [12, 10, 17, 9, 9, 10, 15, 14],
                rows: source.permits.map((row) => [
                    row.permit_no, labelOf(PERMIT_TYPES, row.permit_type), row.work_scope, row.work_location,
                    row.line_no, [row.applicant_name, row.applicant_company].filter(Boolean).join(' · '),
                    sameDayPeriod(row.valid_from, row.valid_to),
                    labelOf(PERMIT_STATUS, row.status),
                ]),
            },
            hazard: {
                title: 'Hazard & Temuan Lapangan',
                code: 'HZD',
                description: 'Temuan unsafe act/condition, PIC perbaikan, dan status verifikasi.',
                columns: ['No. Temuan', 'Tanggal', 'Lokasi', 'Kategori', 'Severity', 'Uraian', 'PIC', 'Due', 'Perbaikan', 'Status'],
                widths: [11, 10, 9, 9, 9, 12, 8, 10, 10, 8],
                nowrap: [1, 7],
                rows: source.hazards.map((row) => [
                    row.hazard_no, fmtDate(row.found_date), row.location,
                    labelOf(HAZARD_CATEGORIES, row.category), labelOf(HAZARD_SEVERITIES, row.severity),
                    row.description, row.pic_name || row.pic_company, fmtDate(row.due_date),
                    row.corrective_action, labelOf(HAZARD_STATUS, row.status),
                ]),
            },
            tbm: {
                title: 'Toolbox Meeting',
                code: 'TBM',
                description: 'Briefing keselamatan sebelum kerja dan jumlah peserta.',
                columns: ['Tanggal', 'Shift', 'Lokasi', 'Topik', 'Peserta', 'Pemimpin'],
                widths: [10, 7, 16, 35, 8, 20],
                nowrap: [0],
                numeric: [4],
                rows: source.tbm.map((row) => [
                    fmtDate(row.tbm_date), labelOf(SHIFTS, row.shift), row.location,
                    row.topic, fmtNumber(row.attendees_count, 0), row.leader_name,
                ]),
            },
            manhours: {
                title: 'Safe Man-hours',
                code: 'MH',
                description: 'Jam kerja aman per hari dan area.',
                columns: ['Tanggal', 'Area', 'Kontraktor', 'Pekerja', 'Jam kerja', 'Man-hours', 'Catatan'],
                widths: [10, 16, 16, 9, 10, 11, 24],
                nowrap: [0],
                numeric: [3, 4, 5],
                rows: source.manhours.map((row) => [
                    fmtDate(row.work_date), row.area, row.contractor,
                    fmtNumber(row.worker_count, 0), fmtNumber(row.work_hours, 2),
                    fmtNumber(row.manhours, 2), row.notes,
                ]),
            },
        };

        if (printMode === 'all' || printMode === 'period') {
            return ['log', 'permit', 'hazard', 'tbm', 'manhours'].map((key) => definitions[key]);
        }

        return definitions[printMode] ? [definitions[printMode]] : [];
    }, [printMode, logs, permits, hazards, tbm, manhours, periodRows]);

    if (!activeProjectId) {
        return <ProjectGuard projects={projects} onSelectProject={onSetActiveProject} />;
    }

    if (!canViewHse && !canReport && !canRequestPermit) {
        return (
            <div className="container-fluid px-4 py-4">
                <div className="pcm-state">
                    <span className="pcm-state__icon"><svg className="pcm-i pcm-i--lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg></span>
                    <p className="pcm-state__title">Akun ini tidak memiliki akses HSE</p>
                    <p className="pcm-state__text">
                        Hubungi Super Admin untuk izin <code>hse.view</code> atau <code>hse.hazard.report</code>.
                    </p>
                </div>
            </div>
        );
    }

    const printButton = (mode) => () => setPrintMode(mode);

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            <HsePrintStyles />

            {printMode && (
                <PrintSheet
                    project={activeProject}
                    sections={printSections}
                    user={user}
                    period={printMode === 'period' ? period : null}
                    summary={printMode === 'period' ? periodSummary : null}
                />
            )}

            <div className="d-print-none">
                {/* Header band navy: judul modul dan konteks project (acuan Engineering). */}
                <HsePageHead
                    section={SECTION_LABELS[tab] || 'HSE'}
                    project={activeProject}
                    actions={canViewHse && tab !== 'report' ? (
                        <PrintButton light onClick={printButton('all')} label="Cetak semua modul" />
                    ) : null}
                />

                {!canViewHse && (
                    <div className="pcm-card mb-4">
                        <div className="pcm-card__body py-2 pcm-cell-sub">
                            Modul HSE lengkap hanya untuk departemen HSE. Anda dapat melihat semua temuan dalam project ini,
                            melaporkan hazard baru, dan mengisi tindakan perbaikan bila ditunjuk sebagai PIC.
                        </div>
                    </div>
                )}

                <ErrorAlert message={error} />
                {loading && <LoadingState />}

                {tab === 'report' && canViewHse && (
                    <HseReportSection
                        periodRows={periodRows}
                        period={period}
                        onPeriodChange={setPeriod}
                        periodValid={periodValid}
                        onPrint={printButton('period')}
                    />
                )}

                {tab === 'log' && canViewHse && (
                    <HseLogSection
                        rows={logs}
                        project={activeProject}
                        user={user}
                        canEdit={canEdit}
                        onReload={onReload}
                        onPrint={printButton('log')}
                    />
                )}

                {tab === 'permit' && (canViewHse || canRequestPermit) && (
                    <HsePermitSection
                        rows={permits}
                        project={activeProject}
                        user={user}
                        canEdit={canEdit}
                        canRequest={canRequestPermit}
                        canApprove={canApprove}
                        onReload={onReload}
                        onPrint={printButton('permit')}
                    />
                )}

                {tab === 'hazard' && (
                    <HseHazardSection
                        rows={hazards}
                        project={activeProject}
                        user={user}
                        canManage={canEdit}
                        canApprove={canApprove}
                        canReport={canReport}
                        onReload={onReload}
                        onPrint={printButton('hazard')}
                    />
                )}

                {tab === 'tbm' && canViewHse && (
                    <HseTbmSection
                        rows={tbm}
                        project={activeProject}
                        user={user}
                        canEdit={canEdit}
                        onReload={onReload}
                        onPrint={printButton('tbm')}
                    />
                )}

                {tab === 'manhours' && canViewHse && (
                    <HseManhourSection
                        rows={manhours}
                        project={activeProject}
                        user={user}
                        canEdit={canEdit}
                        onReload={onReload}
                        onPrint={printButton('manhours')}
                    />
                )}
            </div>
        </div>
    );
}
