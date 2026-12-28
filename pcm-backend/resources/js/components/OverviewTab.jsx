/* Hallmark · macrostructure: Workbench · theme: Acorn-Blue · tone: utilitarian
 * module: Global Dashboard · tokens: public/css/main.css (--pcm-*)
 * direction: DESIGN.md · dials: ENERGY 1 · RHYTHM 1 · MOTION 1
 * disciplines: honest-copy · locked-tokens · mobile-responsive · keyboard-a11y
 *
 * Every number on this screen is computed from API data. A value with no
 * source renders as a dash, never as a guessed figure (DESIGN.md section 10).
 */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { api, notify } from '../api';
import { PcmSelect } from './SearchSelect';
import { formatDateId } from '../dates';

/* -------------------------------------------------------------------------
 * Icon set. Heroicons outline paths, one stroke weight, one 24x24 grid, drawn
 * inline. No emoji, no icon font, no second library (R-04). The previous
 * version used `bi bi-*` classes, but Bootstrap Icons is not loaded anywhere
 * in this app, so those icons never rendered at all.
 * ---------------------------------------------------------------------- */
const SVG_PROPS = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false'
};

const iconClass = (size) => (
    size === 'lg' ? 'pcm-i pcm-i--lg' : size === 'sm' ? 'pcm-i pcm-i--sm' : 'pcm-i'
);

const IconContract = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M3 7h18v10H3z" />
        <path d="M12 14a2 2 0 100-4 2 2 0 000 4z" />
    </svg>
);

const IconJoint = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M9 8H6a4 4 0 000 8h3" />
        <path d="M15 8h3a4 4 0 010 8h-3" />
        <path d="M8 12h8" />
    </svg>
);

const IconWeld = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M13 3L5 14h6l-1 7 8-11h-6l1-7z" />
    </svg>
);

const IconVolume = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M4 20h7M4 20v-7M20 4h-7M20 4v7" />
        <path d="M4 20l6-6M20 4l-6 6" />
    </svg>
);

const IconQuality = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M12 3l7 3v6c0 3.5-2.5 6.5-7 9-4.5-2.5-7-5.5-7-9V6l7-3z" />
        <path d="M9 12l2 2 4-4" />
    </svg>
);

const IconSafety = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M3 13h4l1.5 3h7L17 13h4" />
        <path d="M5 3h14l2 10v6a1 1 0 01-1 1H4a1 1 0 01-1-1v-6L5 3z" />
    </svg>
);

const IconSearch = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M21 21l-4.35-4.35" />
        <path d="M19 11a8 8 0 11-16 0 8 8 0 0116 0z" />
    </svg>
);

const IconFolder = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M3 7a2 2 0 012-2h3.5l2 2H19a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
    </svg>
);

const IconCube = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
        <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </svg>
);

const IconGantry = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M4 21V8l8-5 8 5v13" />
        <path d="M9 21v-6h6v6" />
    </svg>
);

const IconFlask = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M9 3h6" />
        <path d="M10 3v6l-5.5 9A1.5 1.5 0 005.8 20h12.4a1.5 1.5 0 001.3-2.2L14 9V3" />
    </svg>
);

const IconChart = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M4 20h16" />
        <path d="M7 16v-6M12 16V5M17 16v-8" />
    </svg>
);

const IconAlert = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M12 9v4M12 17h.01" />
        <path d="M10.3 3.9l-8 14A2 2 0 004 21h16a2 2 0 001.7-3l-8-14a2 2 0 00-3.4 0z" />
    </svg>
);

const IconDoc = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M7 3h7l5 5v13a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z" />
        <path d="M14 3v5h5" />
    </svg>
);

const IconReload = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M4 4v5h5M20 20v-5h-5" />
        <path d="M20 9a8 8 0 00-14.9-3M4 15a8 8 0 0014.9 3" />
    </svg>
);

/* -------------------------------------------------------------------------
 * Joint lifecycle. The register walks one ordered pipeline, so the funnel
 * counts every joint that reached a stage OR passed beyond it. That keeps the
 * funnel monotonic and shows where the work actually stops, which eight
 * isolated per-status counts could not.
 * ---------------------------------------------------------------------- */
const FLOW = [
    { key: 'RECEIVED', label: 'Material Diterima' },
    { key: 'ISSUED', label: 'Dikeluarkan ke Shop' },
    { key: 'FITUP_OK', label: 'Fit-Up OK' },
    { key: 'WELDED', label: 'Selesai Las' },
    { key: 'VISUAL_OK', label: 'Visual OK' },
    { key: 'NDT_OK', label: 'NDT OK' },
    { key: 'TESTED', label: 'Hydrotest OK' },
    { key: 'REINSTATED', label: 'Reinstated' }
];

const stageIndex = (status) => FLOW.findIndex((s) => s.key === status);

const fmt = (value, digits = 1) => (
    Number(value || 0).toLocaleString('id-ID', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    })
);

const Dash = ({ title = 'Belum ada data' }) => <span className="pcm-dash" title={title}>-</span>;

const IconLock = ({ size }) => (
    <svg className={iconClass(size)} {...SVG_PROPS}>
        <path d="M6 11h12v10H6z" />
        <path d="M8 11V7a4 4 0 018 0v4" />
    </svg>
);

const TEST_PACKAGE_STATUS = {
    DRAFT: { label: 'Draft', tone: 'neutral' },
    PLANNED: { label: 'Direncanakan', tone: 'neutral' },
    READY_FOR_TEST: { label: 'Siap Uji', tone: 'warning' },
    TEST_IN_PROGRESS: { label: 'Sedang Diuji', tone: 'warning' },
    PASSED: { label: 'Lulus', tone: 'success' },
    FAILED: { label: 'Gagal', tone: 'danger' },
    REINSTATED: { label: 'Reinstated', tone: 'success' },
    CLOSED: { label: 'Ditutup', tone: 'success' }
};

const MOVEMENT_KIND = {
    IN: 'Masuk',
    OUT: 'Keluar',
    ISSUED: 'Dikeluarkan',
    ADJUSTMENT: 'Penyesuaian',
    REVERSAL: 'Pembalikan'
};

const PREVIEW_ROWS = 5;

/* Tombol aksi di kepala kartu. Satu gaya untuk semua kartu; tidak dirender
   kalau role tidak punya akses ke modul tujuannya. */
const CardAction = ({ show, onClick, children }) => (show ? (
    <button type="button" className="btn btn-primary btn-sm fw-bold text-nowrap" onClick={onClick}>
        {children} &rarr;
    </button>
) : null);

const ShowMore = ({ total, expanded, noun, onToggle }) => (total > PREVIEW_ROWS ? (
    <div className="pcm-overview__more">
        <span className="pcm-cell-sub">
            Menampilkan {expanded ? total : PREVIEW_ROWS} dari {total} {noun}
        </span>
        <button type="button" className="btn btn-secondary btn-sm fw-bold" onClick={onToggle}>
            {expanded ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${total})`}
        </button>
    </div>
) : null);

export function OverviewTab({
    overview,
    projects = [],
    activeProjectId = '',
    onSetActiveProject,
    user,
    scopeLabel,
    loading,
    error,
    onSelectTab,
}) {
    const [selectedDrawing, setSelectedDrawing] = useState(null);
    const [searchIso, setSearchIso] = useState('');
    const [filterArea, setFilterArea] = useState('ALL');
    const [showAllDrawings, setShowAllDrawings] = useState(false);
    const [showAllScopes, setShowAllScopes] = useState(false);
    const closeRef = useRef(null);

    // The drawing modal closes three ways: control, Escape, backdrop (section 9).
    useEffect(() => {
        if (!selectedDrawing) {
            return undefined;
        }
        closeRef.current?.focus();
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                setSelectedDrawing(null);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [selectedDrawing]);

    /* Semua angka di layar ini berasal dari /overview. Server mengirim
       ringkasan yang sama untuk setiap role, jadi dashboard tidak lagi
       bergantung pada register modul yang hanya boleh dibuka role tertentu. */
    const groups = overview?.joint_groups || [];
    const scopeList = overview?.scopes || [];
    const drawingList = overview?.drawings || [];
    const tpRecent = overview?.test_packages_recent || [];
    const tpTotal = overview?.test_packages_total || 0;
    const tpReady = overview?.test_ready?.READY_FOR_TEST || 0;
    const movesRecent = overview?.stock_moves_recent || [];
    const movesTotal = overview?.stock_moves_total || 0;
    const inspectionTotal = overview?.inspections_total || 0;
    const ndtTotal = overview?.ndt_total || 0;
    const ndtRejectPct = ndtTotal > 0 ? (overview?.ndt_reject_pct ?? 0) : null;
    /* KPI HSE lintas modul dari /overview (rumus sama dengan modul HSE). */
    const hse = overview?.hse || {};
    const hseHazards = hse.hazards || {};
    const hsePermits = hse.permits || {};
    const hseTbm = hse.tbm || {};
    const hseManhours = hse.manhours || {};
    const hseLti = hse.lti || {};
    const hseOverdueList = hse.overdue_list || [];
    const hseExpiringList = hse.expiring_list || [];
    const hseHasData = (hseHazards.total || 0) + (hsePermits.total || 0) + (hseTbm.total || 0) + (hseManhours.days_recorded || 0) > 0;

    const sumWhere = (predicate, field = 'total') => groups
        .filter(predicate)
        .reduce((sum, g) => sum + (Number(g[field]) || 0), 0);

    const isShop = (g) => g.shop_field === 'shop';
    const isField = (g) => g.shop_field === 'field';

    const totalJoints = sumWhere(() => true);
    // Joints that reached a stage or went past it.
    const reachedStage = (g) => stageIndex(g.reached_status || g.status);
    const reachedAt = (index, scope = () => true) => sumWhere((g) => scope(g) && reachedStage(g) >= index);
    const stageCount = (key) => sumWhere((g) => g.status === key);
    const repairCount = stageCount('REPAIR');

    const shopCount = sumWhere(isShop);
    const fieldCount = sumWhere(isField);
    // Menu dipisah: Fabrication Fill menangani fill weld, Field Erection
    // menangani assembly dan bolted connection.
    const fillWeldCount = sumWhere((g) => isField(g) && g.erection_type === 'FILL_WELD');
    const erectionCount = sumWhere((g) => isField(g) && ['ASSEMBLY', 'BOLTED'].includes(g.erection_type));

    const weldedReached = reachedAt(3);
    const visualReached = reachedAt(4);

    const flowSteps = FLOW.map((step, index) => {
        const count = reachedAt(index);
        return {
            key: step.key,
            label: step.label,
            count,
            reached: count > 0,
            share: totalJoints > 0 ? (count / totalJoints) * 100 : 0,
            exact: stageCount(step.key)
        };
    });

    const furthest = flowSteps.reduce((last, step) => (step.count > 0 ? step : last), null);

    // Diameter-inch volume, summed on the server per joint group.
    const totalDiaInch = sumWhere(() => true, 'dia_inch');
    const weldedDiaInch = sumWhere((g) => reachedStage(g) >= 3, 'dia_inch');

    // Contract baseline, read from the scope register.
    const diScopes = scopeList.filter((s) => (s.unit || '').toUpperCase() === 'DI');
    const boqContractDI = diScopes.reduce((sum, s) => sum + (parseFloat(s.contract_qty) || 0), 0);
    const boqCumulativeDI = diScopes.reduce((sum, s) => sum + (parseFloat(s.cumulative_qty) || 0), 0);
    const boqPct = boqContractDI > 0 ? (boqCumulativeDI / boqContractDI) * 100 : null;

    // Contract weight model. Every milestone input is derived from the register.
    const ratio = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);
    const milestones = [
        { name: 'Material Receiving & Spool Prep', weight: 5, value: ratio(reachedAt(0), totalJoints) },
        { name: 'Shop Spool Fit-Up', weight: 15, value: ratio(reachedAt(2, isShop), shopCount) },
        { name: 'Shop Spool Welding', weight: 20, value: ratio(reachedAt(3, isShop), shopCount) },
        { name: 'Field Spool Erection', weight: 25, value: ratio(reachedAt(2, isField), fieldCount) },
        { name: 'Field Joint Welding', weight: 15, value: ratio(reachedAt(3, isField), fieldCount) },
        { name: 'QA/QC Inspection & NDT', weight: 10, value: ratio(reachedAt(4), totalJoints) },
        { name: 'Hydrostatic Pressure Testing', weight: 7, value: ratio(reachedAt(6), totalJoints) },
        { name: 'Reinstatement & Punch List', weight: 3, value: ratio(reachedAt(7), totalJoints) }
    ].map((row) => ({ ...row, earned: (row.value * row.weight) / 100 }));

    const weightedProgress = milestones.reduce((sum, m) => sum + m.earned, 0);

    const projectList = projects || [];
    // Dashboard ini menghitung seluruh project; job number hanya ditampilkan
    // bila memang hanya ada satu project, supaya judul tidak menyesatkan.
    const activePid = activeProjectId ? Number(activeProjectId) : null;
    const primaryProject = activePid
        ? projectList.find((p) => Number(p.id) === activePid) || null
        : (projectList.length === 1 ? projectList[0] : null);

    const jobNo = primaryProject?.job_no || null;
    const clientName = primaryProject?.client || null;

    const availableAreas = useMemo(() => {
        const set = new Set();
        drawingList.forEach((d) => { if (d.area) set.add(d.area); });
        return Array.from(set);
    }, [drawingList]);

    const filteredDrawings = useMemo(() => drawingList.filter((d) => {
        const needle = searchIso.toLowerCase();
        const matchesSearch =
            (d.drawing_no || '').toLowerCase().includes(needle) ||
            (d.line_no || '').toLowerCase().includes(needle) ||
            (d.title || '').toLowerCase().includes(needle) ||
            (d.material_spec || '').toLowerCase().includes(needle);
        const matchesArea = filterArea === 'ALL' || d.area === filterArea;
        return matchesSearch && matchesArea;
    }), [drawingList, searchIso, filterArea]);

    // Data ringkasan sama untuk semua role; yang berbeda hanya modul mana
    // yang boleh dibuka. Kartu modul tanpa akses tetap tampil, tapi terkunci.
    const modulePerms = {
        engineering: 'drawing.view',
        material: 'stock.view',
        construction: 'joint.view',
        construction_fill: 'joint.view',
        erection: 'joint.view',
        qaqc: 'inspection.view',
        testpackage: 'testpackage.view',
        hse_hazard: 'hse.hazard.report',
        pm_charts: 'scope.view'
    };
    const canOpen = (tab) =>
        Boolean(user?.is_superadmin) || (user?.permissions || []).includes(modulePerms[tab]);

    const quickNav = [
        { tab: 'engineering', icon: <IconFolder size="sm" />, title: 'Engineering Drawing', count: `${drawingList.length} iso` },
        { tab: 'material', icon: <IconCube size="sm" />, title: 'Material Control', count: `${movesTotal} mutasi` },
        { tab: 'construction', icon: <IconWeld size="sm" />, title: 'Fabrication Shop', count: `${shopCount} joint` },
        { tab: 'construction_fill', icon: <IconWeld size="sm" />, title: 'Fabrication Fill', count: `${fillWeldCount} joint` },
        { tab: 'erection', icon: <IconGantry size="sm" />, title: 'Field Erection', count: `${erectionCount} joint` },
        { tab: 'qaqc', icon: <IconSearch size="sm" />, title: 'QA-QC Inspection', count: `${inspectionTotal} laporan` },
        { tab: 'testpackage', icon: <IconFlask size="sm" />, title: 'Test Package', count: `${tpTotal} paket` },
        { tab: 'hse_hazard', icon: <IconSafety size="sm" />, title: 'HSE', count: `${hseHazards.open || 0} hazard terbuka` },
        { tab: 'pm_charts', icon: <IconChart size="sm" />, title: 'Progress Control', count: `${scopeList.length} scope` }
    ];

    const seesAllDepartments = Boolean(user?.is_superadmin) || user?.role === 'project_manager';
    const departmentNote = seesAllDepartments ? (scopeLabel || 'Semua departemen') : 'Semua departemen';

    const isEmpty = totalJoints === 0 && scopeList.length === 0 && drawingList.length === 0;
    const firstLoad = !overview && loading;

    const scopeRows = showAllScopes ? scopeList : scopeList.slice(0, PREVIEW_ROWS);
    const drawingRows = showAllDrawings ? filteredDrawings : filteredDrawings.slice(0, PREVIEW_ROWS);

    const openDrawingFile = (drawing) => api
        .download(`/drawings/${drawing.id}/file`, drawing.drawing_no || `drawing-${drawing.id}`)
        .catch((err) => notify(err.message || 'Berkas isometrik gagal dibuka.'));

    return (
        <div className="pcm-dashboard pcm-overview pb-4">

            {error && (
                <div className="alert alert-danger d-flex align-items-start gap-2" role="alert">
                    <IconAlert />
                    <div>
                        <strong className="d-block">Data Global Dashboard tidak dapat dimuat</strong>
                        <span>{error}</span>
                    </div>
                </div>
            )}

            {/* ---------- Header band: the single focal point of the screen ---------- */}
            <header className="pcm-page-head mb-4">
                <div className="pcm-page-head__text">
                    <span className="pcm-eyebrow">
                        {jobNo ? `Job No. ${jobNo}` : 'Seluruh Proyek'}
                        {clientName ? ` · ${clientName}` : ''}
                    </span>
                    <h1 className="pcm-page-head__title">Global Project Control Dashboard</h1>
                    <div className="pcm-page-head__aside mt-2">
                        <span className="pcm-note">ASME B31.3 Process Piping</span>
                        <span className="pcm-note">{departmentNote}</span>
                        {projectList.length > 0 && onSetActiveProject ? (
                            <PcmSelect
                                aria-label="Pilih proyek di Overview"
                                value={activeProjectId ? String(activeProjectId) : ''}
                                onChange={(e) => onSetActiveProject(e.target.value)}
                                style={{ minWidth: '13rem' }}
                            >
                                <option value="">Semua proyek ({projectList.length})</option>
                                {projectList.map((p) => (
                                    <option key={p.id} value={String(p.id)}>
                                        {p.job_no ? `[${p.job_no}] ` : ''}{p.name}
                                    </option>
                                ))}
                            </PcmSelect>
                        ) : (
                            projectList.length > 1 && (
                                <span className="pcm-note">{projectList.length} proyek terdaftar</span>
                            )
                        )}
                    </div>
                </div>
                <div className="pcm-page-head__aside">
                    <div className="pcm-stat">
                        <span className="pcm-stat__label">Progres bobot</span>
                        <span className="pcm-stat__value">
                            {totalJoints > 0 ? `${fmt(weightedProgress)}%` : <Dash />}
                        </span>
                    </div>
                    <div className="pcm-stat">
                        <span className="pcm-stat__label">Tahap terjauh</span>
                        <span className="pcm-stat__value">{furthest ? furthest.label : <Dash />}</span>
                    </div>
                    <div className="pcm-stat">
                        <span className="pcm-stat__label">Joint terdaftar</span>
                        <span className="pcm-stat__value">{totalJoints > 0 ? totalJoints : <Dash />}</span>
                    </div>
                </div>
            </header>

            {firstLoad ? (
                <div className="pcm-state mb-4" role="status">
                    <span className="spinner-border spinner-border-sm" aria-hidden="true"></span>
                    <p className="pcm-state__text mt-2 mb-0">Memuat ringkasan proyek...</p>
                </div>
            ) : isEmpty ? (
                <div className="pcm-state mb-4">
                    <span className="pcm-state__icon"><IconChart size="lg" /></span>
                    <h2 className="pcm-state__title">Belum ada data proyek</h2>
                    <p className="pcm-state__text">
                        Dashboard ini membaca register joint, scope BOQ, dan drawing. Mulai dari
                        menu Engineering untuk mengunggah isometrik pertama.
                    </p>
                    {canOpen('engineering') && (
                        <button
                            type="button"
                            className="btn btn-primary btn-sm mt-3"
                            onClick={() => onSelectTab('engineering')}
                        >
                            Buka Engineering
                        </button>
                    )}
                </div>
            ) : (
                <>
                    {/* ---------- KPI tiles: 3 per baris supaya label tidak terlipat ---------- */}
                    <div className="row g-3 mb-4">
                        {[
                            {
                                key: 'boq',
                                label: 'Kontrak BOQ',
                                icon: <IconContract size="sm" />,
                                value: boqContractDI > 0 ? fmt(boqContractDI, 2) : null,
                                unit: 'DI',
                                foot: scopeList.length > 0 ? <><strong>{scopeList.length}</strong> scope kontrak</> : 'belum ada scope'
                            },
                            {
                                key: 'joint',
                                label: 'Total Joint',
                                icon: <IconJoint size="sm" />,
                                value: totalJoints > 0 ? totalJoints : null,
                                unit: 'joint',
                                foot: totalJoints > 0 ? `Shop ${shopCount} · Field ${fieldCount}` : 'belum ada joint'
                            },
                            {
                                key: 'weld',
                                label: 'Selesai Las',
                                icon: <IconWeld size="sm" />,
                                value: totalJoints > 0 ? weldedReached : null,
                                unit: 'joint',
                                foot: totalJoints > 0 ? `${fmt(ratio(weldedReached, totalJoints))}% dari total joint` : 'belum ada joint'
                            },
                            {
                                key: 'di',
                                label: 'Volume DI Selesai Las',
                                icon: <IconVolume size="sm" />,
                                value: totalDiaInch > 0 ? fmt(weldedDiaInch, 2) : null,
                                unit: 'DI',
                                foot: totalDiaInch > 0 ? `dari ${fmt(totalDiaInch, 2)} DI terdaftar` : 'belum ada ukuran joint'
                            },
                            {
                                key: 'visual',
                                label: 'Lolos Visual',
                                icon: <IconQuality size="sm" />,
                                value: totalJoints > 0 ? visualReached : null,
                                unit: 'joint',
                                foot: ndtTotal > 0
                                    ? <>NDT reject <strong>{fmt(ndtRejectPct)}%</strong> dari {ndtTotal} inspeksi</>
                                    : 'belum ada inspeksi NDT'
                            },
                            {
                                key: 'hse',
                                label: 'Safe Man-hours',
                                icon: <IconSafety size="sm" />,
                                value: hseManhours.days_recorded > 0 ? fmt(hseLti.since_last_lti ?? hseManhours.total, 0) : null,
                                unit: 'jam',
                                foot: hseLti.last_lti_date
                                    ? <>sejak LTI <strong>{formatDateId(hseLti.last_lti_date)}</strong></>
                                    : (hseManhours.days_recorded > 0 ? 'tanpa LTI' : 'belum ada man-hours')
                            }
                        ].map((tile) => (
                            <div key={tile.key} className="col-12 col-sm-6 col-lg-4">
                                <div className="pcm-tile h-100">
                                    <div className="pcm-kpi__head">
                                        <span className="pcm-tile__label">{tile.label}</span>
                                        <span className="pcm-kpi__icon">{tile.icon}</span>
                                    </div>
                                    <span className="pcm-tile__value">
                                        {tile.value !== null ? tile.value : <Dash />}
                                        {tile.value !== null && <span className="pcm-tile__unit">{tile.unit}</span>}
                                    </span>
                                    <span className="pcm-kpi__foot">{tile.foot}</span>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* ---------- Joint lifecycle funnel ---------- */}
                    <section className="pcm-card mb-4" aria-labelledby="flow-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="flow-title">Posisi Pipeline Joint</h2>
                                <small className="pcm-card__sub">
                                    {totalJoints} joint di register{repairCount > 0 ? ` (${repairCount} repair)` : ''}. Angka adalah joint yang sudah mencapai tahap ini atau lebih jauh.
                                </small>
                            </div>
                        </div>
                        <div className="pcm-card__body">
                            {totalJoints === 0 ? (
                                <p className="pcm-card__sub mb-0">Belum ada joint di register.</p>
                            ) : (
                                <ol className="pcm-flow">
                                    {flowSteps.map((step, index) => (
                                        <li
                                            key={step.key}
                                            className={`pcm-flow__step${step.reached ? ' pcm-flow__step--done' : ''}`}
                                        >
                                            <span className="pcm-flow__top">
                                                <span className="pcm-flow__n">{index + 1}</span>
                                                <span className="pcm-flow__share">{fmt(step.share, 0)}%</span>
                                            </span>
                                            <span className="pcm-flow__count">
                                                {step.count}
                                                <small>joint</small>
                                            </span>
                                            <span className="pcm-flow__label">{step.label}</span>
                                            {step.exact > 0 && (
                                                <span className="pcm-flow__sub">{step.exact} tepat di tahap ini</span>
                                            )}
                                            <span className="pcm-flow__bar" aria-hidden="true">
                                                <span style={{ width: `${Math.min(100, step.share)}%` }}></span>
                                            </span>
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </div>
                    </section>

                    {/* ---------- Navigasi modul: grid lebar penuh ---------- */}
                    <section className="pcm-card mb-4" aria-labelledby="nav-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="nav-title">Navigasi Modul</h2>
                                <small className="pcm-card__sub">Modul bertanda kunci tidak termasuk akses role Anda.</small>
                            </div>
                        </div>
                        <div className="pcm-card__body">
                            <div className="row g-2">
                                {quickNav.map((item) => {
                                    const open = canOpen(item.tab);
                                    return (
                                        <div key={item.tab} className="col-12 col-md-6 col-xl-4">
                                            <button
                                                type="button"
                                                className={`pcm-quick${open ? '' : ' pcm-quick--locked'}`}
                                                onClick={open ? () => onSelectTab(item.tab) : undefined}
                                                disabled={!open}
                                                title={open ? `Buka ${item.title}` : 'Tidak termasuk akses role Anda'}
                                            >
                                                <span className="pcm-quick__icon">{open ? item.icon : <IconLock size="sm" />}</span>
                                                <span className="pcm-quick__text">
                                                    <span className="pcm-quick__title">{item.title}</span>
                                                </span>
                                                <span className="pcm-quick__count">{item.count}</span>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </section>

                    {/* ---------- Bobot progres fisik ---------- */}
                    <section className="pcm-card mb-4" aria-labelledby="weight-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="weight-title">Bobot Progres Fisik</h2>
                                <small className="pcm-card__sub">
                                    Bobot kontrak, dihitung dari register joint. Total terbobot <strong>{fmt(weightedProgress)}%</strong>.
                                </small>
                            </div>
                        </div>
                        <div className="pcm-card__body pcm-card__body--flush">
                            <div className="table-responsive">
                                <table className="table pcm-table align-middle mb-0">
                                    <thead>
                                        <tr>
                                            <th className="ps-3">Milestone</th>
                                            <th className="text-end">Bobot</th>
                                            <th style={{ minWidth: '12rem' }}>Pencapaian</th>
                                            <th className="text-end pe-3">Terbobot</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {milestones.map((item) => (
                                            <tr key={item.name}>
                                                <td className="ps-3 pcm-cell-strong">{item.name}</td>
                                                <td className="text-end pcm-cell-sub">{item.weight}%</td>
                                                <td>
                                                    <div className="d-flex align-items-center gap-2">
                                                        <div className="pcm-bar flex-grow-1">
                                                            <span style={{ width: `${Math.min(100, item.value)}%` }}></span>
                                                        </div>
                                                        <span className="pcm-cell-sub text-end" style={{ minWidth: '3rem' }}>
                                                            {fmt(item.value)}%
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="text-end pe-3 pcm-cell-strong">{fmt(item.earned)}%</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td className="ps-3 pcm-cell-strong">Total</td>
                                            <td className="text-end pcm-cell-sub">100%</td>
                                            <td></td>
                                            <td className="text-end pe-3 pcm-cell-strong">{fmt(weightedProgress)}%</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>
                    </section>

                    {/* ---------- Test package & mutasi material ---------- */}
                    <div className="row g-4 mb-4">
                        <div className="col-12 col-lg-6">
                            <section className="pcm-card h-100 mb-0" aria-labelledby="tp-title">
                                <div className="pcm-card__head">
                                    <div>
                                        <h2 className="pcm-card__title" id="tp-title">Status Hydrotest &amp; Uji Tekan</h2>
                                        <small className="pcm-card__sub">{tpTotal} paket terdaftar, {tpReady} siap uji</small>
                                    </div>
                                    <CardAction show={canOpen('testpackage')} onClick={() => onSelectTab('testpackage')}>
                                        Buka Test Package
                                    </CardAction>
                                </div>
                                <div className="pcm-card__body">
                                    {tpRecent.length === 0 ? (
                                        <p className="pcm-card__sub mb-0 py-3 text-center">Belum ada test package terdaftar.</p>
                                    ) : (
                                        <div className="d-flex flex-column gap-2">
                                            {tpRecent.map((tp) => {
                                                const status = TEST_PACKAGE_STATUS[String(tp.status || '').toUpperCase()] || { label: tp.status || '-', tone: 'neutral' };
                                                return (
                                                    <div key={tp.id} className="pcm-row">
                                                        <div className="pcm-row__top">
                                                            <span className="pcm-row__id">{tp.pkg_no || <Dash />}</span>
                                                            <span className={`pcm-chip pcm-chip--${status.tone}`}>{status.label}</span>
                                                        </div>
                                                        <div className="pcm-row__meta">
                                                            <span>{tp.system_name || 'Sistem belum diisi'}</span>
                                                            <span>
                                                                {tp.test_pressure_bar ? `${fmt(tp.test_pressure_bar, 2)} bar` : 'Tekanan belum diisi'}
                                                                {' · '}
                                                                {tp.schedule_date ? formatDateId(tp.schedule_date) : 'Belum dijadwalkan'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            </section>
                        </div>

                        <div className="col-12 col-lg-6">
                            <section className="pcm-card h-100 mb-0" aria-labelledby="sm-title">
                                <div className="pcm-card__head">
                                    <div>
                                        <h2 className="pcm-card__title" id="sm-title">Mutasi Material Terkini</h2>
                                        <small className="pcm-card__sub">{movesTotal} mutasi gudang &amp; yard</small>
                                    </div>
                                    <CardAction show={canOpen('material')} onClick={() => onSelectTab('material')}>
                                        Buka Material
                                    </CardAction>
                                </div>
                                <div className="pcm-card__body">
                                    {movesRecent.length === 0 ? (
                                        <p className="pcm-card__sub mb-0 py-3 text-center">Belum ada transaksi mutasi material.</p>
                                    ) : (
                                        <div className="d-flex flex-column gap-2">
                                            {movesRecent.map((sm) => (
                                                <div key={sm.id} className="pcm-row">
                                                    <div className="pcm-row__top">
                                                        <span className="pcm-cell-strong pcm-cell-clip">{sm.description || 'Item tanpa nama'}</span>
                                                        <span className="pcm-cell-strong pcm-code text-nowrap">
                                                            {`${sm.qty > 0 ? '+' : ''}${fmt(sm.qty, 2)} ${sm.unit || ''}`.trim()}
                                                        </span>
                                                    </div>
                                                    <div className="pcm-row__meta">
                                                        <span>
                                                            {MOVEMENT_KIND[sm.kind] || sm.kind || '-'}
                                                            {sm.heat_no ? ` · Heat ${sm.heat_no}` : ''}
                                                        </span>
                                                        <span>
                                                            {sm.location ? `${sm.location} · ` : ''}
                                                            {sm.move_date ? formatDateId(sm.move_date) : '-'}
                                                        </span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </section>
                        </div>
                    </div>

                    {/* ---------- Monitoring BOQ kontrak ---------- */}
                    {/* ---------- HSE: terlihat semua departemen ---------- */}
                    <section className="pcm-card mb-4" aria-labelledby="hse-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="hse-title">Keselamatan Kerja (HSE)</h2>
                                <small className="pcm-card__sub">
                                    {hseLti.last_lti_date
                                        ? `LTI terakhir ${formatDateId(hseLti.last_lti_date)}, ${fmt(hseLti.days_without_lti, 0)} hari tanpa LTI`
                                        : 'Belum ada LTI tercatat'}
                                </small>
                            </div>
                            <CardAction show={canOpen('hse_hazard')} onClick={() => onSelectTab('hse_hazard')}>
                                Buka HSE
                            </CardAction>
                        </div>
                        <div className="pcm-card__body">
                            {!hseHasData ? (
                                <p className="pcm-card__sub mb-0 py-3 text-center">Belum ada data HSE (permit, hazard, TBM, atau man-hours) untuk cakupan ini.</p>
                            ) : (
                                <>
                                    <div className="row g-3 mb-3">
                                        {[
                                            {
                                                key: 'hz', label: 'Hazard Terbuka', value: hseHazards.open || 0, unit: 'temuan',
                                                foot: <><strong>{hseHazards.overdue || 0}</strong> lewat tenggat · {hseHazards.waiting_verification || 0} menunggu verifikasi</>,
                                            },
                                            {
                                                key: 'pm', label: 'Permit Aktif', value: hsePermits.active || 0, unit: 'izin',
                                                foot: <><strong>{hsePermits.pending || 0}</strong> menunggu · {hsePermits.expired || 0} kedaluwarsa</>,
                                            },
                                            {
                                                key: 'tbm', label: 'Toolbox Meeting', value: hseTbm.this_month || 0, unit: 'bulan ini',
                                                foot: hseTbm.last_date ? <>terakhir <strong>{formatDateId(hseTbm.last_date)}</strong></> : 'belum ada TBM',
                                            },
                                            {
                                                key: 'mh', label: 'Man-hours Bulan Ini', value: fmt(hseManhours.this_month || 0, 0), unit: 'jam',
                                                foot: <>{fmt(hseManhours.total || 0, 0)} jam total · {hseManhours.days_recorded || 0} hari</>,
                                            },
                                        ].map((tile) => (
                                            <div key={tile.key} className="col-12 col-sm-6 col-lg-3">
                                                <div className="pcm-tile h-100">
                                                    <span className="pcm-tile__label">{tile.label}</span>
                                                    <span className="pcm-tile__value">
                                                        {tile.value}
                                                        <span className="pcm-tile__unit">{tile.unit}</span>
                                                    </span>
                                                    <span className="pcm-kpi__foot">{tile.foot}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="row g-3">
                                        <div className="col-12 col-lg-6">
                                            <h3 className="pcm-card__title mb-2" style={{ fontSize: '.8125rem' }}>Hazard lewat tenggat</h3>
                                            {hseOverdueList.length === 0 ? (
                                                <p className="pcm-card__sub mb-0">Tidak ada hazard yang melewati due date.</p>
                                            ) : (
                                                <div className="d-flex flex-column gap-2">
                                                    {hseOverdueList.map((row) => (
                                                        <div key={row.id} className="pcm-row">
                                                            <div className="pcm-row__top">
                                                                <span className="pcm-row__id">{row.hazard_no}</span>
                                                                <span className="pcm-chip pcm-chip--danger">Due {formatDateId(row.due_date)}</span>
                                                            </div>
                                                            <div className="pcm-row__meta">
                                                                <span>{row.location || 'Lokasi belum diisi'}</span>
                                                                <span>PIC {row.pic_name || row.pic_company || '-'}</span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                        <div className="col-12 col-lg-6">
                                            <h3 className="pcm-card__title mb-2" style={{ fontSize: '.8125rem' }}>Permit berakhir dalam 3 hari</h3>
                                            {hseExpiringList.length === 0 ? (
                                                <p className="pcm-card__sub mb-0">Tidak ada permit aktif yang segera berakhir.</p>
                                            ) : (
                                                <div className="d-flex flex-column gap-2">
                                                    {hseExpiringList.map((row) => (
                                                        <div key={row.id} className="pcm-row">
                                                            <div className="pcm-row__top">
                                                                <span className="pcm-row__id">{row.permit_no}</span>
                                                                <span className="pcm-chip pcm-chip--warning">
                                                                    s.d. {formatDateId(row.valid_to)} {String(new Date(row.valid_to).getHours()).padStart(2, '0')}:{String(new Date(row.valid_to).getMinutes()).padStart(2, '0')}
                                                                </span>
                                                            </div>
                                                            <div className="pcm-row__meta">
                                                                <span>{row.work_location || 'Lokasi belum diisi'}</span>
                                                                <span>{row.applicant_name || '-'}</span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                    </section>

                    <section className="pcm-card mb-4" aria-labelledby="boq-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="boq-title">Monitoring BOQ Kontrak Pipa</h2>
                                <small className="pcm-card__sub">
                                    {boqCumulativeDI > 0
                                        ? `Realisasi ${fmt(boqPct)}% dari ${fmt(boqContractDI, 2)} DI kontrak`
                                        : 'Realisasi kumulatif terhadap baseline kontrak'}
                                </small>
                            </div>
                            <CardAction show={canOpen('pm_scurve')} onClick={() => onSelectTab('pm_scurve')}>
                                Buka Kurva S
                            </CardAction>
                        </div>
                        <div className="table-responsive">
                            <table className="table pcm-table align-middle mb-0">
                                <thead>
                                    <tr>
                                        <th className="ps-3" style={{ width: '3rem' }}>No</th>
                                        <th>Item Scope Pekerjaan</th>
                                        <th className="text-center" style={{ width: '6.5rem' }}>Satuan</th>
                                        <th className="text-end" style={{ width: '8rem' }}>Target</th>
                                        <th className="text-end" style={{ width: '8rem' }}>Realisasi</th>
                                        <th style={{ minWidth: '12rem' }}>Persentase</th>
                                        <th className="pe-3 text-end" style={{ width: '8rem' }}>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {scopeList.length === 0 ? (
                                        <tr>
                                            <td colSpan="7" className="text-center py-4 pcm-cell-sub">
                                                Belum ada scope BOQ terdaftar.
                                            </td>
                                        </tr>
                                    ) : (
                                        scopeRows.map((scope, index) => {
                                            const contractQty = parseFloat(scope.contract_qty) || 0;
                                            const cumulativeQty = parseFloat(scope.cumulative_qty) || 0;
                                            const pct = contractQty > 0 ? Math.min(100, (cumulativeQty / contractQty) * 100) : 0;
                                            const tone = pct >= 100 ? 'pcm-chip--success' : pct > 0 ? 'pcm-chip--primary' : 'pcm-chip--neutral';
                                            const label = pct >= 100 ? 'Selesai' : pct > 0 ? 'Berjalan' : 'Belum mulai';
                                            return (
                                                <tr key={scope.id || index}>
                                                    <td className="ps-3 pcm-cell-sub">{index + 1}</td>
                                                    <td className="pcm-cell-strong">{scope.scope}</td>
                                                    <td className="text-center pcm-code text-nowrap">{scope.unit || <Dash />}</td>
                                                    <td className="text-end pcm-cell-sub">{fmt(contractQty, 2)}</td>
                                                    <td className="text-end pcm-cell-strong">{fmt(cumulativeQty, 2)}</td>
                                                    <td>
                                                        <div className="d-flex align-items-center gap-2">
                                                            <div className="pcm-bar flex-grow-1">
                                                                <span style={{ width: `${pct}%` }}></span>
                                                            </div>
                                                            <span className="pcm-cell-sub text-end" style={{ minWidth: '3.2rem' }}>
                                                                {fmt(pct)}%
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="pe-3 text-end">
                                                        <span className={`pcm-chip ${tone}`}>{label}</span>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                        <ShowMore
                            total={scopeList.length}
                            expanded={showAllScopes}
                            noun="item scope"
                            onToggle={() => setShowAllScopes((prev) => !prev)}
                        />
                    </section>

                    {/* ---------- Register drawing isometrik ---------- */}
                    <section className="pcm-card mb-4" aria-labelledby="registry-title">
                        <div className="pcm-card__head">
                            <div>
                                <h2 className="pcm-card__title" id="registry-title">Drawing Isometrik</h2>
                                <small className="pcm-card__sub">{drawingList.length} drawing terdaftar</small>
                            </div>
                            <CardAction show={canOpen('engineering')} onClick={() => onSelectTab('engineering')}>
                                Buka Engineering
                            </CardAction>
                        </div>
                        <div className="pcm-overview__filters">
                            <input
                                type="search"
                                className="form-control form-control-sm"
                                placeholder="Cari nomor drawing, line, judul, atau spec"
                                value={searchIso}
                                onChange={(e) => setSearchIso(e.target.value)}
                                aria-label="Cari drawing isometrik"
                            />
                            {availableAreas.length > 0 && (
                                <PcmSelect
                                    style={{ width: '12rem' }}
                                    value={filterArea}
                                    onChange={(e) => setFilterArea(e.target.value)}
                                    aria-label="Filter area"
                                >
                                    <option value="ALL">Semua area</option>
                                    {availableAreas.map((area) => (
                                        <option key={area} value={area}>{area}</option>
                                    ))}
                                </PcmSelect>
                            )}
                        </div>
                        <div className="table-responsive">
                            <table className="table pcm-table align-middle mb-0" style={{ minWidth: '46rem' }}>
                                <thead>
                                    <tr>
                                        <th className="ps-3">Drawing</th>
                                        <th>Line &amp; Area</th>
                                        <th>Material Spec</th>
                                        <th className="text-center" style={{ width: '6rem' }}>Rev</th>
                                        <th className="text-end" style={{ width: '7rem' }}>Total DI</th>
                                        <th className="pe-3 text-end" style={{ width: '7rem' }}>Aksi</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredDrawings.length === 0 ? (
                                        <tr>
                                            <td colSpan="6" className="text-center py-4 pcm-cell-sub">
                                                {drawingList.length === 0
                                                    ? 'Belum ada drawing isometrik terdaftar.'
                                                    : 'Tidak ada drawing yang cocok dengan pencarian.'}
                                            </td>
                                        </tr>
                                    ) : (
                                        drawingRows.map((d) => (
                                            <tr key={d.id}>
                                                <td className="ps-3">
                                                    <span className="pcm-cell-id">{d.drawing_no}</span>
                                                    {d.title && <span className="pcm-cell-sub d-block pcm-cell-clip">{d.title}</span>}
                                                </td>
                                                <td>
                                                    {d.line_no ? <span className="pcm-cell-strong pcm-code d-block">{d.line_no}</span> : <Dash />}
                                                    {d.area && <span className="pcm-cell-sub d-block">{d.area}</span>}
                                                </td>
                                                <td>
                                                    {d.material_spec ? <span className="pcm-cell-strong d-block">{d.material_spec}</span> : <Dash />}
                                                    {d.size_range && <span className="pcm-cell-sub d-block pcm-code">{d.size_range}</span>}
                                                </td>
                                                <td className="text-center">
                                                    <span className="pcm-chip pcm-chip--neutral pcm-code">REV {d.rev || 0}</span>
                                                </td>
                                                <td className="text-end pcm-cell-strong pcm-code">
                                                    {d.total_dia_inch ? fmt(d.total_dia_inch, 2) : <Dash />}
                                                </td>
                                                <td className="pe-3 text-end">
                                                    <button
                                                        type="button"
                                                        className="btn btn-primary btn-sm fw-bold"
                                                        onClick={() => setSelectedDrawing(d)}
                                                    >
                                                        Detail
                                                    </button>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                        <ShowMore
                            total={filteredDrawings.length}
                            expanded={showAllDrawings}
                            noun="drawing"
                            onToggle={() => setShowAllDrawings((prev) => !prev)}
                        />
                    </section>
                </>
            )}

            {/* ---------- Drawing detail modal ---------- */}
            {selectedDrawing && (
                <div
                    className="modal fade show d-block pcm-modal"
                    tabIndex="-1"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="drawing-modal-title"
                    onClick={() => setSelectedDrawing(null)}
                >
                    <div
                        className="modal-dialog modal-dialog-centered modal-lg"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="modal-content">
                            <div className="modal-header">
                                <div>
                                    <h2 className="modal-title" id="drawing-modal-title">
                                        Detail Isometrik
                                    </h2>
                                    <span className="pcm-modal__sub pcm-code">
                                        {selectedDrawing.drawing_no}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    aria-label="Tutup"
                                    ref={closeRef}
                                    onClick={() => setSelectedDrawing(null)}
                                ></button>
                            </div>
                            <div className="modal-body">
                                <div className="row g-3">
                                    {[
                                        { label: 'Judul Gambar', value: selectedDrawing.title, col: 6 },
                                        { label: 'Revision / Sheet', value: `REV ${selectedDrawing.rev || 0} · ${selectedDrawing.sheet || '-'}`, col: 3, code: true },
                                        { label: 'Area', value: selectedDrawing.area, col: 3 },
                                        { label: 'Line Number', value: selectedDrawing.line_no, sub: selectedDrawing.line_service, col: 6, code: true },
                                        { label: 'Material Specification', value: selectedDrawing.material_spec, col: 3 },
                                        { label: 'Size Range', value: selectedDrawing.size_range, col: 3 },
                                        { label: 'Total Diameter-Inch', value: selectedDrawing.total_dia_inch ? `${fmt(selectedDrawing.total_dia_inch, 2)} DI` : null, col: 6, code: true },
                                        { label: 'Total Joint', value: selectedDrawing.total_joints ? `${selectedDrawing.total_joints} joint` : null, col: 6, code: true }
                                    ].map((spec) => (
                                        <div key={spec.label} className={`col-12 col-md-${spec.col}`}>
                                            <div className="pcm-spec">
                                                <span className="pcm-spec__label">{spec.label}</span>
                                                <span className={`pcm-spec__value${spec.code ? ' pcm-code' : ''}`}>{spec.value || <Dash />}</span>
                                                {spec.sub && <span className="pcm-cell-sub">{spec.sub}</span>}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div className="pcm-file-box mt-3">
                                    <div>
                                        <span className="pcm-spec__label">Berkas isometrik</span>
                                        <span className="pcm-spec__value pcm-code">
                                            {selectedDrawing.scan_path
                                                ? selectedDrawing.scan_path.split('/').pop()
                                                : <Dash title="Berkas belum diunggah" />}
                                        </span>
                                    </div>
                                    {selectedDrawing.scan_path && canOpen('engineering') && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm"
                                            onClick={() => openDrawingFile(selectedDrawing)}
                                        >
                                            <IconDoc size="sm" />
                                            <span className="ms-2">Buka berkas</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button
                                    type="button"
                                    className="btn btn-light btn-sm border"
                                    onClick={() => setSelectedDrawing(null)}
                                >
                                    Tutup
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
