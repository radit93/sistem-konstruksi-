import React, { useMemo, useState } from 'react';
import { PcmBarChart, PcmDonutChart, PcmHorizontalBarChart, PcmHorizontalMeter, PcmTrendChart } from '../charts/PcmCharts';
import { formatDateId, localDate } from '../../dates';
import { backdropProps, useModalDismiss } from '../material/useModalDismiss';
import { PcmSelect } from '../SearchSelect';
import { ProjectPageHead, StatTiles } from '../ui/PageLayout';

const FLOW = [
    { key: 'PLANNED', label: 'Planned' },
    { key: 'RECEIVED', label: 'Received' },
    { key: 'ISSUED', label: 'Issued' },
    { key: 'FITUP_OK', label: 'Fit-Up OK' },
    { key: 'WELDED', label: 'Welded' },
    { key: 'VISUAL_OK', label: 'Visual OK' },
    { key: 'NDT_OK', label: 'NDT OK' },
    { key: 'TESTED', label: 'Tested' },
    { key: 'REINSTATED', label: 'Reinstated' },
];

const STAGE_ORDER = {
    PLANNED: 0,
    RECEIVED: 1,
    ISSUED: 2,
    FITUP_OK: 3,
    WELDED: 4,
    REPAIR: 4,
    VISUAL_OK: 5,
    NDT_OK: 6,
    TESTED: 7,
    REINSTATED: 8,
};

const stageIndex = (status) => {
    const clean = String(status || '').toUpperCase();
    return STAGE_ORDER[clean === 'REPAIR' ? 'WELDED' : clean] ?? 0;
};

const fmt = (val, decimals = 0) => (Number(val) || 0).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
});

const cleanDate = (val) => {
    const m = String(val || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
};

const shortDateLabel = (iso) => {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}` : String(iso || '');
};

function buildClampedPath(points = [], minY = -Infinity, maxY = Infinity) {
    if (points.length === 0) return '';
    if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    if (points.length === 2) {
        return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
    }
    const n = points.length;
    const dxs = [];
    const slopes = [];
    for (let i = 0; i < n - 1; i++) {
        const dx = Math.max(1e-6, points[i + 1].x - points[i].x);
        dxs.push(dx);
        slopes.push((points[i + 1].y - points[i].y) / dx);
    }
    const tangents = [slopes[0]];
    for (let i = 1; i < n - 1; i++) {
        tangents.push(slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2);
    }
    tangents.push(slopes[n - 2]);
    for (let i = 0; i < n - 1; i++) {
        if (Math.abs(slopes[i]) < 1e-6) {
            tangents[i] = 0;
            tangents[i + 1] = 0;
        } else {
            const a = tangents[i] / slopes[i];
            const b = tangents[i + 1] / slopes[i];
            const s = Math.hypot(a, b);
            if (s > 3) {
                tangents[i] = (3 / s) * a * slopes[i];
                tangents[i + 1] = (3 / s) * b * slopes[i];
            }
        }
    }
    const clampY = (y) => Math.max(minY, Math.min(maxY, y));
    let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dxs[i] / 3;
        d += ` C ${(points[i].x + h).toFixed(1)} ${clampY(points[i].y + tangents[i] * h).toFixed(1)}, ${(points[i + 1].x - h).toFixed(1)} ${clampY(points[i + 1].y - tangents[i + 1] * h).toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
    }
    return d;
}

export function ProgressControlDashboard({
    overview,
    projects = [],
    drawings = [],
    joints = [],
    scopes = [],
    inspections = [],
    testPackages = [],
    hseHazards = [],
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    loading = false,
}) {
    const [activeDashTab, setActiveDashTab] = useState('summary'); // 'summary' | 'work' | 'support'
    const [curveBasis, setCurveBasis] = useState('physical'); // 'physical' | 'di'
    const [curveHoverIdx, setCurveHoverIdx] = useState(null);
    const [timelineMode, setTimelineMode] = useState('activity'); // 'activity' | 'manhours'
    const [timelineWindow, setTimelineWindow] = useState('30'); // '7' | '30' | 'all'
    const [drilldown, setDrilldown] = useState(null); // { title, subtitle, type, rows }
    const [drillSearch, setDrillSearch] = useState('');

    useModalDismiss(Boolean(drilldown), () => setDrilldown(null));

    const activeProject = useMemo(() => {
        if (!activeProjectId) return null;
        return (projects || []).find((p) => Number(p.id) === Number(activeProjectId)) || null;
    }, [projects, activeProjectId]);

    const scopedDrawings = useMemo(() => {
        const list = (drawings || []).filter((d) => !d.drawing_type || String(d.drawing_type).toUpperCase() === 'ISOMETRIC');
        return activeProject ? list.filter((d) => Number(d.project_id) === Number(activeProject.id)) : list;
    }, [drawings, activeProject]);

    const scopedJoints = useMemo(() => (
        activeProject ? (joints || []).filter((j) => Number(j.project_id) === Number(activeProject.id)) : (joints || [])
    ), [joints, activeProject]);

    const scopedScopes = useMemo(() => (
        activeProject ? (scopes || []).filter((s) => Number(s.project_id) === Number(activeProject.id)) : (scopes || [])
    ), [scopes, activeProject]);

    const scopedTestPackages = useMemo(() => (
        activeProject ? (testPackages || []).filter((tp) => Number(tp.project_id) === Number(activeProject.id)) : (testPackages || [])
    ), [testPackages, activeProject]);

    const scopedHazards = useMemo(() => (
        activeProject ? (hseHazards || []).filter((h) => Number(h.project_id) === Number(activeProject.id)) : (hseHazards || [])
    ), [hseHazards, activeProject]);

    const groups = overview?.joint_groups || [];
    const charts = overview?.charts || {};
    const eng = charts.engineering || {};
    const mat = charts.material || {};
    const fab = charts.fabrication || {};
    const qaqc = charts.qaqc || {};
    const timelineRaw = charts.timeline || [];
    const areaRaw = charts.by_area || [];
    const lineRaw = charts.by_line || [];
    const roleMilestones = charts.by_role_milestones || [];
    const alerts = charts.alerts || {};
    const testReady = overview?.test_ready || {};
    const hse = overview?.hse || {};
    const hseHazardsMeta = hse.hazards || {};
    const hsePermits = hse.permits || {};
    const hseTbm = hse.tbm || {};
    const hseManhours = hse.manhours || {};
    const hseLti = hse.lti || {};

    const sumWhere = (predicate, field = 'total') => groups
        .filter(predicate)
        .reduce((sum, g) => sum + (Number(g[field]) || 0), 0);

    const isShop = (g) => g.shop_field === 'shop';
    const isField = (g) => g.shop_field === 'field';
    const reachedStage = (g) => stageIndex(g.reached_status || g.status);
    const reachedAt = (idx, scope = () => true) => sumWhere((g) => scope(g) && reachedStage(g) >= idx);
    const ratio = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);

    const totalJoints = sumWhere(() => true);
    const shopCount = sumWhere(isShop);
    const fieldCount = sumWhere(isField);
    const weldedReached = reachedAt(4);
    const totalDiaInch = sumWhere(() => true, 'dia_inch');
    const weldedDiaInch = sumWhere((g) => reachedStage(g) >= 4, 'dia_inch');
    const repairCount = sumWhere((g) => String(g.status || '').toUpperCase() === 'REPAIR');

    const weightedProgress = useMemo(() => {
        const weights = [
            { weight: 5, value: ratio(reachedAt(0), totalJoints) },
            { weight: 15, value: ratio(reachedAt(3, isShop), shopCount) },
            { weight: 20, value: ratio(reachedAt(4, isShop), shopCount) },
            { weight: 25, value: ratio(reachedAt(3, isField), fieldCount) },
            { weight: 15, value: ratio(reachedAt(4, isField), fieldCount) },
            { weight: 10, value: ratio(reachedAt(5), totalJoints) },
            { weight: 7, value: ratio(reachedAt(7), totalJoints) },
            { weight: 3, value: ratio(reachedAt(8), totalJoints) },
        ];
        return weights.reduce((sum, w) => sum + (w.value * w.weight) / 100, 0);
    }, [groups, totalJoints, shopCount, fieldCount]); // eslint-disable-line react-hooks/exhaustive-deps

    // Kurva S Ringkas langsung pada Tab 1 (Fisik % atau DI)
    const miniCurve = useMemo(() => {
        const dates = [];
        scopedJoints.forEach((j) => {
            const f = cleanDate(j.fit_date);
            const w = cleanDate(j.weld_date);
            if (f) dates.push(f);
            if (w) dates.push(w);
        });
        const jIds = new Set(scopedJoints.map((j) => Number(j.id)));
        const inspPassByJoint = new Map();
        (inspections || []).forEach((i) => {
            if (!jIds.has(Number(i.joint_id)) || String(i.result || '').toUpperCase() !== 'PASS') return;
            const d = cleanDate(i.insp_date);
            if (!d) return;
            dates.push(d);
            const prev = inspPassByJoint.get(Number(i.joint_id));
            if (!prev || d < prev) inspPassByJoint.set(Number(i.joint_id), d);
        });

        const todayMs = new Date(`${localDate()}T00:00:00Z`).getTime();
        dates.sort();
        const minMs = dates.length > 0 ? new Date(`${dates[0]}T00:00:00Z`).getTime() : todayMs - 21 * 86400000;
        const maxDateMs = dates.length > 0 ? new Date(`${dates[dates.length - 1]}T00:00:00Z`).getTime() : todayMs + 28 * 86400000;
        const maxMs = Math.max(maxDateMs, minMs + 28 * 86400000);
        const totalPeriods = Math.max(4, Math.min(52, Math.ceil((Math.max(7, Math.round((maxMs - minMs) / 86400000) + 1)) / 7)));
        const currentPeriodIdx = Math.max(0, Math.min(totalPeriods - 1, Math.floor((todayMs - minMs) / (7 * 86400000))));

        const contractDi = scopedScopes
            .filter((s) => String(s.unit || '').toUpperCase() === 'DI')
            .reduce((s, r) => s + (parseFloat(r.contract_qty) || 0), 0);
        const regDi = scopedJoints.reduce((s, j) => s + (Number(j.size_in) || 0), 0);
        const targetDi = contractDi > 0 ? contractDi : regDi;
        const maxY = curveBasis === 'di' ? Math.max(10, targetDi) : 100;

        const jointInfo = scopedJoints.map((j) => {
            const rank = stageIndex(j.status);
            const fitDate = cleanDate(j.fit_date) || (rank >= 3 ? cleanDate(j.updated_at) : '');
            const weldDate = cleanDate(j.weld_date) || (rank >= 4 ? cleanDate(j.updated_at) : '');
            const qcDate = inspPassByJoint.get(Number(j.id)) || (rank >= 5 ? (weldDate || cleanDate(j.updated_at)) : '');
            const testDate = rank >= 7 ? (cleanDate(j.updated_at) || qcDate || weldDate) : '';
            return { di: Number(j.size_in) || 0, rank, fitDate, weldDate, qcDate, testDate };
        });

        const periods = Array.from({ length: totalPeriods }, (_, idx) => {
            const pStartMs = minMs + idx * 7 * 86400000;
            const pEndMs = minMs + (idx + 1) * 7 * 86400000;
            const pEndIso = new Date(pEndMs).toISOString().slice(0, 10);
            const t = (idx + 1) / totalPeriods;
            const planPct = Math.min(100, Math.round((t * t * (3 - 2 * t)) * 1000) / 10);
            const planVal = curveBasis === 'di' ? Math.round(targetDi * (planPct / 100) * 10) / 10 : planPct;

            let actualVal = null;
            if (idx <= currentPeriodIdx) {
                const cutoff = idx === currentPeriodIdx ? null : pEndIso;
                if (curveBasis === 'di') {
                    const di = jointInfo
                        .filter((j) => j.rank >= 4 && (!cutoff || (j.weldDate && j.weldDate < cutoff)))
                        .reduce((s, j) => s + j.di, 0);
                    actualVal = Math.round(di * 10) / 10;
                } else if (jointInfo.length === 0) {
                    actualVal = 0;
                } else {
                    let score = 0;
                    jointInfo.forEach((j) => {
                        const f = j.rank >= 3 && (!cutoff || (j.fitDate && j.fitDate < cutoff));
                        const w = j.rank >= 4 && (!cutoff || (j.weldDate && j.weldDate < cutoff));
                        const q = j.rank >= 5 && (!cutoff || (j.qcDate && j.qcDate < cutoff));
                        const ts = j.rank >= 7 && (!cutoff || (j.testDate && j.testDate < cutoff));
                        score += (f ? 0.3 : 0) + (w ? 0.4 : 0) + (q ? 0.2 : 0) + (ts ? 0.1 : 0);
                    });
                    actualVal = Math.min(100, Math.round((score / jointInfo.length) * 1000) / 10);
                }
            }
            return {
                idx,
                period: `M${idx + 1}`,
                shortDate: new Date(pStartMs).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }),
                planVal,
                actualVal,
                variance: actualVal !== null ? Number((actualVal - planVal).toFixed(1)) : null,
                isCurrent: idx === currentPeriodIdx,
            };
        });

        return {
            periods,
            currentPeriodIdx,
            currentPeriod: periods[currentPeriodIdx],
            maxY,
            unit: curveBasis === 'di' ? 'DI' : '%',
        };
    }, [scopedJoints, scopedScopes, inspections, curveBasis]);

    // Funnel Progres Kumulatif (Horizontal Bar interaktif)
    const funnelRows = useMemo(() => {
        const stages = [
            { label: '1. Material & Persiapan', stageIdx: 1, minStatus: 'RECEIVED', color: 'var(--pcm-primary-line)' },
            { label: '2. Fit-Up Disetujui QC', stageIdx: 3, minStatus: 'FITUP_OK', color: 'var(--pcm-warning)' },
            { label: '3. Pengelasan Selesai', stageIdx: 4, minStatus: 'WELDED', color: 'var(--pcm-primary)' },
            { label: '4. Lolos Visual QC', stageIdx: 5, minStatus: 'VISUAL_OK', color: 'var(--pcm-primary-dark)' },
            { label: '5. Lolos NDT QC', stageIdx: 6, minStatus: 'NDT_OK', color: 'var(--pcm-success)' },
            { label: '6. Uji Tekan (Tested)', stageIdx: 7, minStatus: 'TESTED', color: 'var(--pcm-success)' },
        ];
        return stages.map((st) => {
            const count = reachedAt(st.stageIdx);
            const pct = ratio(count, totalJoints);
            return {
                ...st,
                value: Math.round(pct * 10) / 10,
                detail: `${fmt(count)} / ${fmt(totalJoints)} joint`,
            };
        });
    }, [groups, totalJoints]); // eslint-disable-line react-hooks/exhaustive-deps

    // Filter Rentang Waktu Tren Harian
    const timelineChartData = useMemo(() => {
        const sliceCount = timelineWindow === '7' ? 7 : (timelineWindow === '30' ? 30 : timelineRaw.length);
        return timelineRaw.slice(-sliceCount).map((row) => ({
            label: shortDateLabel(row.date),
            shortLabel: shortDateLabel(row.date),
            fitup: Number(row.fitup) || 0,
            welded: Number(row.welded) || 0,
            visual: Number(row.visual) || 0,
            ndt: Number(row.ndt) || 0,
            manhours: Number(row.manhours) || 0,
        }));
    }, [timelineRaw, timelineWindow]);

    // Line & Area Horizontal Bar Rows
    const lineChartData = useMemo(() => lineRaw.map((r) => ({
        label: r.line_no,
        line_no: r.line_no,
        value: Number(r.progress_pct) || 0,
        detail: `${fmt(r.welded)}/${fmt(r.joints)} joint · ${fmt(r.welded_dia_inch, 1)}/${fmt(r.dia_inch, 1)} DI`,
        badge: r.repair > 0 ? `${r.repair} repair` : '',
    })), [lineRaw]);

    const areaChartData = useMemo(() => areaRaw.map((a) => {
        const pct = a.joints > 0 ? Math.round((a.welded / a.joints) * 1000) / 10 : 0;
        return {
            label: a.area || 'Tanpa Area',
            area: a.area || 'Tanpa Area',
            value: pct,
            detail: `${fmt(a.welded)}/${fmt(a.joints)} joint · ${fmt(a.drawings)} ISO`,
        };
    }), [areaRaw]);

    const fabricationChartData = useMemo(() => ([
        { label: 'Shop Weld', total: Number(fab.shop_total) || 0, fitup: Number(fab.shop_fitup) || 0, welded: Number(fab.shop_welded) || 0 },
        { label: 'Field Weld', total: Number(fab.field_total) || 0, fitup: Number(fab.field_fitup) || 0, welded: Number(fab.field_welded) || 0 },
    ]), [fab]);

    const milestoneChartData = useMemo(() => roleMilestones.map((r) => ({
        label: r.role,
        completed: Number(r.completed) || 0,
        in_progress: Number(r.in_progress) || 0,
        pending: Number(r.pending) || 0,
        hold: Number(r.hold) || 0,
    })), [roleMilestones]);

    const qaqcChartData = useMemo(() => {
        const items = [{ label: 'VISUAL', pass: Number(qaqc.visual_pass) || 0, fail: Number(qaqc.visual_fail) || 0 }];
        (qaqc.ndt_by_kind || []).forEach((n) => {
            if ((n.pass || 0) + (n.fail || 0) > 0 || ['RT', 'UT', 'PT'].includes(n.kind)) {
                items.push({ label: n.kind, pass: Number(n.pass) || 0, fail: Number(n.fail) || 0 });
            }
        });
        return items;
    }, [qaqc]);

    const testPackageSegments = useMemo(() => {
        const draft = Number(testReady.DRAFT) || 0;
        const ready = Number(testReady.READY_FOR_TEST) || 0;
        const inProgress = Number(testReady.TEST_IN_PROGRESS) || 0;
        const passed = (Number(testReady.PASSED) || 0) + (Number(testReady.REINSTATED) || 0) + (Number(testReady.CLOSED) || 0);
        const failed = Number(testReady.FAILED) || 0;
        return [
            { label: 'Lulus / Reinstated', value: passed, color: 'var(--pcm-success)' },
            { label: 'Siap / Sedang Uji', value: ready + inProgress, color: 'var(--pcm-primary)' },
            { label: 'Draft', value: draft, color: 'var(--pcm-warning)' },
            { label: 'Gagal Uji', value: failed, color: 'var(--pcm-danger)' },
        ];
    }, [testReady]);

    const hazardSegments = useMemo(() => {
        const total = Number(hseHazardsMeta.total) || 0;
        const open = Number(hseHazardsMeta.open) || 0;
        const waiting = Number(hseHazardsMeta.waiting_verification) || 0;
        const overdue = Number(hseHazardsMeta.overdue) || 0;
        const closed = Math.max(0, total - open - waiting);
        return [
            { label: 'Selesai / Ditutup', value: closed, color: 'var(--pcm-success)' },
            { label: 'Menunggu Verifikasi', value: waiting, color: 'var(--pcm-primary)' },
            { label: 'Terbuka', value: Math.max(0, open - overdue), color: 'var(--pcm-warning)' },
            { label: 'Lewat Tenggat', value: overdue, color: 'var(--pcm-danger)' },
        ];
    }, [hseHazardsMeta]);

    // Drill-down helpers (read-only)
    const openJointDrilldown = (title, subtitle, predicate) => {
        setDrillSearch('');
        setDrilldown({
            title,
            subtitle,
            type: 'joints',
            rows: scopedJoints.filter(predicate),
        });
    };

    const openAreaDrilldown = (areaName) => {
        const clean = areaName === 'Tanpa Area' ? '' : areaName;
        const areaDrawingNos = new Set(
            scopedDrawings.filter((d) => (clean ? String(d.area || '').trim() === clean : !String(d.area || '').trim())).map((d) => d.drawing_no)
        );
        const areaDrawingIds = new Set(
            scopedDrawings.filter((d) => (clean ? String(d.area || '').trim() === clean : !String(d.area || '').trim())).map((d) => Number(d.id))
        );
        openJointDrilldown(
            `Detail Area: ${areaName}`,
            `Menampilkan joint pada area ${areaName}`,
            (j) => (j.drawing_id ? areaDrawingIds.has(Number(j.drawing_id)) : areaDrawingNos.has(j.drawing_no))
        );
    };

    const openLineDrilldown = (lineNo) => {
        const clean = lineNo === 'Tanpa Line' ? '' : lineNo;
        const lineDrawingIds = new Set(
            scopedDrawings.filter((d) => (clean ? String(d.line_no || '').trim() === clean : !String(d.line_no || '').trim())).map((d) => Number(d.id))
        );
        openJointDrilldown(
            `Detail Line Service: ${lineNo}`,
            `Menampilkan seluruh joint pada line ${lineNo}`,
            (j) => {
                const jLine = String(j.line_no || '').trim();
                if (jLine) return clean ? jLine === clean : false;
                return j.drawing_id ? lineDrawingIds.has(Number(j.drawing_id)) : !clean;
            }
        );
    };

    const openTestPackageDrilldown = () => {
        setDrillSearch('');
        setDrilldown({
            title: 'Test Package Siap Uji / Gagal',
            subtitle: 'Daftar test package yang berstatus READY_FOR_TEST atau FAILED',
            type: 'tp',
            rows: scopedTestPackages.filter((tp) => ['READY_FOR_TEST', 'FAILED'].includes(String(tp.status || '').toUpperCase())),
        });
    };

    const openHazardDrilldown = () => {
        const today = localDate();
        setDrillSearch('');
        setDrilldown({
            title: 'Hazard HSE Lewat Tenggat',
            subtitle: 'Temuan HSE terbuka yang sudah melewati batas tanggal penyelesaian',
            type: 'hazards',
            rows: scopedHazards.filter((h) => ['OPEN', 'IN_PROGRESS', 'REOPENED'].includes(String(h.status || '').toUpperCase()) && h.due_date && String(h.due_date).slice(0, 10) < today),
        });
    };

    const drillFilteredRows = useMemo(() => {
        if (!drilldown) return [];
        const q = drillSearch.trim().toLowerCase();
        if (!q) return drilldown.rows;
        return drilldown.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
    }, [drilldown, drillSearch]);

    const tpActionCount = (Number(testReady.READY_FOR_TEST) || 0) + (Number(testReady.FAILED) || 0);
    const attentionItems = [
        {
            key: 'repair',
            label: 'Joint Repair Terbuka',
            desc: 'Hasil inspeksi Reject yang menunggu pengelasan ulang Fabrication',
            count: alerts.repair_joints ?? repairCount,
            tone: 'danger',
            onClick: () => openJointDrilldown('Joint Repair Terbuka', 'Daftar joint berstatus REPAIR', (j) => String(j.status || '').toUpperCase() === 'REPAIR'),
        },
        {
            key: 'fitup',
            label: 'Menunggu Fit-Up QC',
            desc: 'Joint PLANNED / RECEIVED / ISSUED sebelum pengelasan',
            count: alerts.waiting_fitup ?? 0,
            tone: 'warning',
            onClick: () => openJointDrilldown('Menunggu Fit-Up QC', 'Joint yang belum lolos Initial Check QC', (j) => ['PLANNED', 'RECEIVED', 'ISSUED'].includes(String(j.status || '').toUpperCase())),
        },
        {
            key: 'postweld',
            label: 'Menunggu Inspeksi Visual / NDT',
            desc: 'Joint sudah dilas namun belum tuntas inspeksi QA/QC',
            count: alerts.waiting_post_weld_qc ?? 0,
            tone: 'primary',
            onClick: () => openJointDrilldown('Menunggu Inspeksi Visual / NDT', 'Joint berstatus WELDED atau VISUAL_OK', (j) => ['WELDED', 'VISUAL_OK'].includes(String(j.status || '').toUpperCase())),
        },
        {
            key: 'mat',
            label: 'Material Hold / Rejected',
            desc: 'Penerimaan material yang ditahan atau ditolak saat inspeksi',
            count: alerts.material_hold_rejected ?? 0,
            tone: (alerts.material_hold_rejected ?? 0) > 0 ? 'danger' : 'neutral',
            onClick: null,
        },
        {
            key: 'tp',
            label: 'Test Package Siap Uji / Gagal',
            desc: `${Number(testReady.READY_FOR_TEST) || 0} siap uji · ${Number(testReady.FAILED) || 0} gagal uji`,
            count: tpActionCount,
            tone: (Number(testReady.FAILED) || 0) > 0 ? 'danger' : 'primary',
            onClick: openTestPackageDrilldown,
        },
        {
            key: 'hse',
            label: 'Hazard HSE Lewat Tenggat',
            desc: `${Number(hseHazardsMeta.open) || 0} temuan terbuka · ${Number(hsePermits.pending) || 0} permit menunggu`,
            count: Number(hseHazardsMeta.overdue) || 0,
            tone: (Number(hseHazardsMeta.overdue) || 0) > 0 ? 'danger' : 'neutral',
            onClick: openHazardDrilldown,
        },
    ];

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            <ProjectPageHead
                module="Progress Control"
                section="Dashboard Grafik"
                project={activeProject}
                note={activeProject ? 'Menampilkan grafik progres khusus project ini' : `Agregasi seluruh proyek (${projects.length} project)`}
                actions={(
                    <>
                        <div className="pcm-page-head__switch">
                            <PcmSelect
                                searchable={false}
                                clearable={false}
                                value={activeProjectId ? String(activeProjectId) : ''}
                                ariaLabel="Filter proyek Progress Control"
                                onChange={(e) => onSetActiveProject?.(e.target.value)}
                            >
                                <option value="">Semua Project ({projects.length})</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={String(p.id)}>
                                        {p.job_no ? `[${p.job_no}] ` : ''}{p.name}
                                    </option>
                                ))}
                            </PcmSelect>
                        </div>
                        <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm fw-semibold"
                            onClick={() => onSelectTab?.('pm_scurve')}
                        >
                            Kurva S Detail
                        </button>
                        <button
                            type="button"
                            className="btn btn-primary btn-sm fw-bold"
                            style={{ backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' }}
                            onClick={() => onSelectTab?.('report')}
                        >
                            Laporan Project
                        </button>
                    </>
                )}
            />

            {/* Tab Navigasi Fokus (.pcm-tabbar standar main.css) */}
            <div className="pcm-tabbar mb-4" role="tablist" aria-label="Kategori grafik Progress Control">
                {[
                    ['summary', 'Ringkasan & Kurva S'],
                    ['work', 'Pekerjaan, Area & Line'],
                    ['support', 'Material, QC, TP & HSE'],
                ].map(([id, label]) => (
                    <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={activeDashTab === id}
                        className={`pcm-tabbar__item${activeDashTab === id ? ' is-active' : ''}`}
                        onClick={() => setActiveDashTab(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {loading && !overview ? (
                <div className="pcm-state mb-4" role="status">
                    <span className="spinner-border spinner-border-sm text-primary mb-2" aria-hidden="true" />
                    <p className="pcm-state__title">Memuat grafik Progress Control</p>
                    <p className="pcm-state__text">Mengumpulkan metrik Engineering, Material, Fabrication, QA/QC, Test Package, dan HSE.</p>
                </div>
            ) : (
                <>
                    {/* TAB 1: RINGKASAN & KURVA S */}
                    {activeDashTab === 'summary' && (
                        <>
                            <StatTiles
                                items={[
                                    {
                                        label: 'Progres Fisik Terbobot',
                                        value: totalJoints > 0 ? `${fmt(weightedProgress, 1)}%` : '-',
                                        unit: totalJoints > 0 ? `${fmt(totalJoints)} joint` : '',
                                        tone: 'primary',
                                    },
                                    {
                                        label: 'Joint Selesai Las',
                                        value: fmt(weldedReached),
                                        unit: totalJoints > 0 ? `${fmt(ratio(weldedReached, totalJoints), 1)}%` : 'joint',
                                        tone: 'success',
                                    },
                                    {
                                        label: 'Volume Dia-Inch Terlas',
                                        value: fmt(weldedDiaInch, 1),
                                        unit: `/ ${fmt(totalDiaInch, 1)} DI`,
                                        mono: true,
                                    },
                                    {
                                        label: 'Safe Man-hours & TP',
                                        value: hseManhours.days_recorded > 0 ? fmt(hseLti.since_last_lti ?? hseManhours.total, 0) : '-',
                                        unit: hseManhours.days_recorded > 0 ? `jam · ${overview?.test_packages_passed || 0}/${overview?.test_packages_total || 0} TP lulus` : `${overview?.test_packages_passed || 0}/${overview?.test_packages_total || 0} TP lulus`,
                                    },
                                ]}
                            />

                            {/* Kurva S Terintegrasi */}
                            <section className="pcm-card mb-4">
                                <div className="pcm-card__head">
                                    <div>
                                        <h2 className="pcm-card__title">Kurva S Progres Proyek (Plan vs Actual)</h2>
                                        <small className="pcm-card__sub">
                                            Arahkan mouse ke grafik untuk melihat deviasi per minggu; klik Kurva S Detail untuk tabel lengkap &amp; filter pekerja.
                                        </small>
                                    </div>
                                    <div className="btn-group btn-group-sm" role="group" aria-label="Basis Kurva S">
                                        <button
                                            type="button"
                                            className={`btn fw-bold ${curveBasis === 'physical' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                            style={curveBasis === 'physical' ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                            onClick={() => { setCurveBasis('physical'); setCurveHoverIdx(null); }}
                                        >
                                            Fisik (%)
                                        </button>
                                        <button
                                            type="button"
                                            className={`btn fw-bold ${curveBasis === 'di' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                            style={curveBasis === 'di' ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                            onClick={() => { setCurveBasis('di'); setCurveHoverIdx(null); }}
                                        >
                                            Dia-Inch
                                        </button>
                                    </div>
                                </div>
                                <div className="pcm-card__body">
                                    {(() => {
                                        const activePt = curveHoverIdx !== null ? miniCurve.periods[curveHoverIdx] : miniCurve.currentPeriod;
                                        const isBehind = activePt?.variance !== null && activePt?.variance < 0;
                                        return (
                                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 mb-3 rounded border" style={{ backgroundColor: 'var(--pcm-canvas)', borderColor: 'var(--pcm-line)' }}>
                                                <div className="d-flex flex-wrap align-items-center gap-3 small">
                                                    <span className="fw-bold text-dark">
                                                        {activePt?.period} ({activePt?.shortDate})
                                                        {activePt?.isCurrent && <span className="ms-2 pcm-chip pcm-chip--primary">Minggu Berjalan</span>}
                                                    </span>
                                                    <span className="pcm-code">Plan: <strong>{fmt(activePt?.planVal ?? 0, 1)}{miniCurve.unit}</strong></span>
                                                    <span className="pcm-code" style={{ color: 'var(--pcm-primary)' }}>
                                                        Actual: <strong>{activePt?.actualVal !== null ? `${fmt(activePt.actualVal, 1)}${miniCurve.unit}` : '-'}</strong>
                                                    </span>
                                                    {activePt?.variance !== null && (
                                                        <span className={`pcm-code fw-bold ${isBehind ? 'text-danger' : 'text-success'}`}>
                                                            Varians: {activePt.variance > 0 ? '+' : ''}{fmt(activePt.variance, 1)}{miniCurve.unit}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="d-flex align-items-center gap-3 small">
                                                    <span className="d-inline-flex align-items-center gap-1"><span style={{ width: 14, borderTop: '2px dashed var(--pcm-primary-line)' }} /> Plan</span>
                                                    <span className="d-inline-flex align-items-center gap-1"><span style={{ width: 14, height: 3, backgroundColor: 'var(--pcm-primary)' }} /> Actual</span>
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {(() => {
                                        const periods = miniCurve.periods;
                                        const n = periods.length;
                                        const width = 960;
                                        const height = 250;
                                        const padLeft = 52;
                                        const padRight = 20;
                                        const padTop = 14;
                                        const padBottom = 38;
                                        const plotW = width - padLeft - padRight;
                                        const plotH = height - padTop - padBottom;
                                        const maxY = miniCurve.maxY || 100;
                                        const xAt = (i) => (n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW);
                                        const yAt = (v) => padTop + plotH - (Math.max(0, Math.min(maxY, Number(v) || 0)) / maxY) * plotH;
                                        const planPts = periods.map((p, i) => ({ x: xAt(i), y: yAt(p.planVal) }));
                                        const actualPts = periods.map((p, i) => (p.actualVal !== null ? { x: xAt(i), y: yAt(p.actualVal), p, i } : null)).filter(Boolean);
                                        const planPath = buildClampedPath(planPts, padTop, padTop + plotH);
                                        const actualPath = buildClampedPath(actualPts, padTop, padTop + plotH);
                                        const areaPath = actualPts.length >= 2 ? `${actualPath} L ${actualPts[actualPts.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${actualPts[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z` : '';
                                        const labelStep = n <= 12 ? 1 : Math.ceil(n / 10);
                                        const curX = xAt(miniCurve.currentPeriodIdx);

                                        return (
                                            <div className="w-100 overflow-auto">
                                                <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: 520, height: 'auto', display: 'block' }}>
                                                    <defs>
                                                        <linearGradient id="pcmDashCurveGrad" x1="0" y1="0" x2="0" y2="1">
                                                            <stop offset="0%" stopColor="var(--pcm-primary)" stopOpacity="0.2" />
                                                            <stop offset="100%" stopColor="var(--pcm-primary)" stopOpacity="0.02" />
                                                        </linearGradient>
                                                    </defs>
                                                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                                                        const y = padTop + plotH * (1 - t);
                                                        return (
                                                            <g key={t}>
                                                                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke={t === 0 ? 'var(--pcm-line)' : 'var(--pcm-line-soft)'} strokeDasharray={t === 0 || t === 1 ? undefined : '4 4'} />
                                                                <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--pcm-muted)" fontFamily="monospace">
                                                                    {curveBasis === 'di' ? fmt(maxY * t, 0) : `${Math.round(maxY * t)}%`}
                                                                </text>
                                                            </g>
                                                        );
                                                    })}
                                                    <line x1={curX} y1={padTop} x2={curX} y2={padTop + plotH} stroke="var(--pcm-warning)" strokeWidth="1.5" strokeDasharray="4 4" />
                                                    {areaPath && <path d={areaPath} fill="url(#pcmDashCurveGrad)" />}
                                                    <path d={planPath} fill="none" stroke="var(--pcm-primary-line)" strokeWidth="2.2" strokeDasharray="6 4" />
                                                    {actualPath && <path d={actualPath} fill="none" stroke="var(--pcm-primary)" strokeWidth="3" strokeLinecap="round" />}
                                                    {actualPts.map((pt) => (
                                                        <circle
                                                            key={pt.i}
                                                            cx={pt.x}
                                                            cy={pt.y}
                                                            r={curveHoverIdx === pt.i || (curveHoverIdx === null && pt.p.isCurrent) ? 5 : 3}
                                                            fill="var(--pcm-primary)"
                                                            stroke="var(--pcm-surface)"
                                                            strokeWidth="2"
                                                        />
                                                    ))}
                                                    {periods.map((p, idx) => {
                                                        const cx = xAt(idx);
                                                        const slotW = n === 1 ? plotW : plotW / (n - 1);
                                                        return (
                                                            <g key={p.period}>
                                                                {curveHoverIdx === idx && <line x1={cx} y1={padTop} x2={cx} y2={padTop + plotH} stroke="var(--pcm-primary)" strokeDasharray="3 3" />}
                                                                {(idx % labelStep === 0 || idx === n - 1) && (
                                                                    <text x={cx} y={padTop + plotH + 18} textAnchor="middle" fontSize="10" fontWeight={p.isCurrent ? '700' : '600'} fill={p.isCurrent ? 'var(--pcm-primary)' : 'var(--pcm-muted)'}>
                                                                        {p.period} ({p.shortDate})
                                                                    </text>
                                                                )}
                                                                <rect
                                                                    x={cx - slotW / 2}
                                                                    y={padTop}
                                                                    width={slotW}
                                                                    height={plotH + padBottom}
                                                                    fill="transparent"
                                                                    style={{ cursor: 'pointer' }}
                                                                    onMouseEnter={() => setCurveHoverIdx(idx)}
                                                                    onMouseLeave={() => setCurveHoverIdx(null)}
                                                                />
                                                            </g>
                                                        );
                                                    })}
                                                </svg>
                                            </div>
                                        );
                                    })()}
                                </div>
                            </section>

                            {/* Funnel Kumulatif & Panel Perlu Perhatian */}
                            <div className="row g-4">
                                <div className="col-12 col-xl-7">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Funnel Progres Kumulatif Joint</h2>
                                                <small className="pcm-card__sub">
                                                    Persentase joint yang sudah mencapai tiap tahap; klik baris untuk melihat daftar joint.
                                                </small>
                                            </div>
                                        </div>
                                        <div className="pcm-card__body">
                                            <PcmHorizontalBarChart
                                                data={funnelRows}
                                                onRowClick={(row) => openJointDrilldown(
                                                    row.label,
                                                    `Joint yang sudah mencapai tahap ${row.label} atau lebih jauh`,
                                                    (j) => stageIndex(j.status) >= row.stageIdx
                                                )}
                                                emptyText="Belum ada joint terdaftar."
                                            />
                                        </div>
                                    </section>
                                </div>

                                <div className="col-12 col-xl-5">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Perlu Perhatian (Bottleneck)</h2>
                                                <small className="pcm-card__sub">
                                                    Item yang menahan progres saat ini; klik baris untuk inspeksi daftar.
                                                </small>
                                            </div>
                                        </div>
                                        <div className="pcm-card__body d-flex flex-column gap-2">
                                            {attentionItems.map((item) => (
                                                <button
                                                    key={item.key}
                                                    type="button"
                                                    disabled={!item.onClick}
                                                    onClick={item.onClick || undefined}
                                                    className="w-100 text-start border rounded px-3 py-2 d-flex align-items-center justify-content-between gap-2"
                                                    style={{
                                                        background: 'var(--pcm-surface)',
                                                        borderColor: 'var(--pcm-line)',
                                                        cursor: item.onClick ? 'pointer' : 'default',
                                                    }}
                                                >
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="small fw-bold text-dark">{item.label}</div>
                                                        <div className="pcm-cell-sub text-truncate">{item.desc}</div>
                                                    </div>
                                                    <div className="d-flex align-items-center gap-2 flex-shrink-0">
                                                        <span className={`pcm-chip pcm-chip--${item.count > 0 ? item.tone : 'neutral'} pcm-code fw-bold`}>
                                                            {fmt(item.count)}
                                                        </span>
                                                        {item.onClick && (
                                                            <span className="pcm-cell-sub fw-semibold" style={{ color: 'var(--pcm-primary)' }} aria-hidden="true">&rsaquo;</span>
                                                        )}
                                                    </div>
                                                </button>
                                            ))}
                                        </div>
                                    </section>
                                </div>
                            </div>
                        </>
                    )}

                    {/* TAB 2: PEKERJAAN, AREA & LINE */}
                    {activeDashTab === 'work' && (
                        <>
                            <section className="pcm-card mb-4">
                                <div className="pcm-card__head">
                                    <div>
                                        <h2 className="pcm-card__title">Tren Aktivitas Harian Nyata</h2>
                                        <small className="pcm-card__sub">
                                            Diambil langsung dari tanggal Fit-Up, Welding, Visual, NDT, dan Man-hours.
                                        </small>
                                    </div>
                                    <div className="d-flex flex-wrap align-items-center gap-2">
                                        <div className="btn-group btn-group-sm" role="group" aria-label="Rentang hari tren">
                                            {[['7', '7 Hari'], ['30', '30 Hari'], ['all', 'Semua']].map(([k, lbl]) => (
                                                <button
                                                    key={k}
                                                    type="button"
                                                    className={`btn fw-bold ${timelineWindow === k ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                    style={timelineWindow === k ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                                    onClick={() => setTimelineWindow(k)}
                                                >
                                                    {lbl}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="btn-group btn-group-sm" role="group" aria-label="Mode tren harian">
                                            <button
                                                type="button"
                                                className={`btn fw-bold ${timelineMode === 'activity' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                style={timelineMode === 'activity' ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                                onClick={() => setTimelineMode('activity')}
                                            >
                                                Joint &amp; QC
                                            </button>
                                            <button
                                                type="button"
                                                className={`btn fw-bold ${timelineMode === 'manhours' ? 'btn-primary' : 'btn-outline-secondary'}`}
                                                style={timelineMode === 'manhours' ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                                onClick={() => setTimelineMode('manhours')}
                                            >
                                                Man-hours
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="pcm-card__body">
                                    <PcmTrendChart
                                        data={timelineChartData}
                                        unit={timelineMode === 'manhours' ? 'jam' : 'joint'}
                                        decimals={timelineMode === 'manhours' ? 1 : 0}
                                        series={timelineMode === 'manhours'
                                            ? [{ key: 'manhours', label: 'Safe Man-hours', color: 'var(--pcm-primary)', area: true }]
                                            : [
                                                { key: 'fitup', label: 'Fit-Up', color: 'var(--pcm-warning)' },
                                                { key: 'welded', label: 'Welding', color: 'var(--pcm-primary)', area: true },
                                                { key: 'visual', label: 'Visual', color: 'var(--pcm-success)' },
                                                { key: 'ndt', label: 'NDT', color: 'var(--pcm-primary-dark)' },
                                            ]}
                                        emptyText="Belum ada catatan tanggal pengerjaan Fit-Up, Welding, atau Inspeksi."
                                    />
                                </div>
                            </section>

                            <div className="row g-4 mb-4">
                                <div className="col-12 col-xl-6">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Ranking Progres per Line Service</h2>
                                                <small className="pcm-card__sub">
                                                    Urut dari persentase pengelasan terendah; klik line untuk lihat daftar joint.
                                                </small>
                                            </div>
                                        </div>
                                        <div className="pcm-card__body">
                                            <PcmHorizontalBarChart
                                                data={lineChartData}
                                                onRowClick={(row) => openLineDrilldown(row.line_no)}
                                                emptyText="Belum ada data Line Service pada joint / drawing."
                                            />
                                        </div>
                                    </section>
                                </div>

                                <div className="col-12 col-xl-6">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Progres per Plant Area</h2>
                                                <small className="pcm-card__sub">
                                                    Persentase joint terlas per area; klik area untuk lihat daftar joint.
                                                </small>
                                            </div>
                                        </div>
                                        <div className="pcm-card__body">
                                            <PcmHorizontalBarChart
                                                data={areaChartData}
                                                onRowClick={(row) => openAreaDrilldown(row.area)}
                                                emptyText="Belum ada data area pada isometric drawing."
                                            />
                                        </div>
                                    </section>
                                </div>
                            </div>

                            <div className="row g-4">
                                <div className="col-12 col-xl-6">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Fabrication: Shop vs Field</h2>
                                                <small className="pcm-card__sub">
                                                    Shop {fmt(fab.shop_di_welded, 1)}/{fmt(fab.shop_di_total, 1)} DI · Field {fmt(fab.field_di_welded, 1)}/{fmt(fab.field_di_total, 1)} DI
                                                </small>
                                            </div>
                                        </div>
                                        <div className="pcm-card__body">
                                            <PcmBarChart
                                                data={fabricationChartData}
                                                height={220}
                                                unit="joint"
                                                onBarClick={(row) => openJointDrilldown(
                                                    `Joint ${row.label}`,
                                                    `Daftar joint lokasi ${row.label}`,
                                                    (j) => String(j.shop_field || 'shop').toLowerCase() === (row.label.startsWith('Field') ? 'field' : 'shop')
                                                )}
                                                series={[
                                                    { key: 'total', label: 'Total', color: 'var(--pcm-primary-line)' },
                                                    { key: 'fitup', label: 'Fit-Up', color: 'var(--pcm-warning)' },
                                                    { key: 'welded', label: 'Welded', color: 'var(--pcm-success)' },
                                                ]}
                                                emptyText="Belum ada joint Fabrication."
                                            />
                                        </div>
                                    </section>
                                </div>

                                <div className="col-12 col-xl-6">
                                    <section className="pcm-card h-100 mb-0">
                                        <div className="pcm-card__head">
                                            <div>
                                                <h2 className="pcm-card__title">Milestone per Role / Pekerja</h2>
                                                <small className="pcm-card__sub">Ringkasan penyelesaian target kerja tiap peran.</small>
                                            </div>
                                            <button
                                                type="button"
                                                className="btn btn-outline-secondary btn-sm fw-semibold"
                                                onClick={() => onSelectTab?.('pm_milestone')}
                                            >
                                                Detail Milestone
                                            </button>
                                        </div>
                                        <div className="pcm-card__body">
                                            <PcmBarChart
                                                data={milestoneChartData}
                                                stacked
                                                height={220}
                                                unit="milestone"
                                                series={[
                                                    { key: 'completed', label: 'Selesai', color: 'var(--pcm-success)' },
                                                    { key: 'in_progress', label: 'Berjalan', color: 'var(--pcm-primary)' },
                                                    { key: 'pending', label: 'Pending', color: 'var(--pcm-warning)' },
                                                    { key: 'hold', label: 'Hold', color: 'var(--pcm-danger)' },
                                                ]}
                                                emptyText="Belum ada milestone terdaftar."
                                            />
                                        </div>
                                    </section>
                                </div>
                            </div>
                        </>
                    )}

                    {/* TAB 3: MATERIAL, QA/QC, TEST PACKAGE & HSE */}
                    {activeDashTab === 'support' && (
                        <div className="row g-4">
                            <div className="col-12 col-xl-6">
                                <section className="pcm-card h-100 mb-0">
                                    <div className="pcm-card__head">
                                        <div>
                                            <h2 className="pcm-card__title">Engineering &amp; Kesiapan Material</h2>
                                            <small className="pcm-card__sub">
                                                {fmt(eng.total_drawings)} Isometric · {fmt(mat.receiving_count)} Receiving · {fmt(mat.issuing_count)} Issuing
                                            </small>
                                        </div>
                                    </div>
                                    <div className="pcm-card__body d-flex flex-column gap-3">
                                        <PcmHorizontalMeter label="ISO Sudah Punya Joint" value={eng.drawings_with_joints || 0} max={eng.total_drawings || 0} color="var(--pcm-primary)" />
                                        <PcmHorizontalMeter label="Scan CAD/PDF Terunggah" value={eng.drawings_with_scan || 0} max={eng.total_drawings || 0} color="var(--pcm-primary-dark)" />
                                        <PcmHorizontalMeter
                                            label="BOM Qty Terisi"
                                            value={eng.bom_filled_qty || 0}
                                            max={eng.total_bom_items || 0}
                                            color="var(--pcm-success)"
                                            sub={`BOQ Approved: ${fmt(eng.eng_boq_approved)} / ${fmt(eng.eng_boq_total_rows)} baris (${fmt(eng.eng_boq_total_di, 1)} DI)`}
                                        />
                                        <div className="border-top pt-3">
                                            <PcmDonutChart
                                                centerLabel="Inspeksi Mat."
                                                segments={[
                                                    { label: 'Accepted', value: mat.inspection_accepted || 0, color: 'var(--pcm-success)' },
                                                    { label: 'Hold', value: mat.inspection_hold || 0, color: 'var(--pcm-warning)' },
                                                    { label: 'Rejected', value: mat.inspection_rejected || 0, color: 'var(--pcm-danger)' },
                                                ]}
                                                emptyText="Belum ada inspeksi material."
                                            />
                                        </div>
                                    </div>
                                </section>
                            </div>

                            <div className="col-12 col-xl-6">
                                <section className="pcm-card h-100 mb-0">
                                    <div className="pcm-card__head">
                                        <div>
                                            <h2 className="pcm-card__title">QA/QC Inspection (Visual &amp; NDT)</h2>
                                            <small className="pcm-card__sub">
                                                {fmt(overview?.inspections_total)} total inspeksi · NDT Reject {fmt(overview?.ndt_reject_pct, 1)}%
                                            </small>
                                        </div>
                                    </div>
                                    <div className="pcm-card__body d-flex flex-column gap-3">
                                        <PcmBarChart
                                            data={qaqcChartData}
                                            height={215}
                                            unit="uji"
                                            series={[
                                                { key: 'pass', label: 'OK / Pass', color: 'var(--pcm-success)' },
                                                { key: 'fail', label: 'Reject / Fail', color: 'var(--pcm-danger)' },
                                            ]}
                                            emptyText="Belum ada hasil inspeksi QA/QC."
                                        />
                                        <PcmHorizontalMeter
                                            label="Sampel NDT Wajib Selesai"
                                            value={qaqc.ndt_done || 0}
                                            max={qaqc.ndt_required || 0}
                                            color="var(--pcm-primary)"
                                        />
                                    </div>
                                </section>
                            </div>

                            <div className="col-12 col-xl-6">
                                <section className="pcm-card h-100 mb-0">
                                    <div className="pcm-card__head">
                                        <div>
                                            <h2 className="pcm-card__title">Status Test Package</h2>
                                            <small className="pcm-card__sub">
                                                {fmt(overview?.test_packages_passed)} lulus dari {fmt(overview?.test_packages_total)} paket
                                            </small>
                                        </div>
                                    </div>
                                    <div className="pcm-card__body">
                                        <PcmDonutChart
                                            centerLabel="Paket Uji"
                                            segments={testPackageSegments}
                                            emptyText="Belum ada test package terdaftar."
                                        />
                                    </div>
                                </section>
                            </div>

                            <div className="col-12 col-xl-6">
                                <section className="pcm-card h-100 mb-0">
                                    <div className="pcm-card__head">
                                        <div>
                                            <h2 className="pcm-card__title">Keselamatan Kerja (HSE)</h2>
                                            <small className="pcm-card__sub">
                                                Permit aktif: {fmt(hsePermits.active)} · TBM bulan ini: {fmt(hseTbm.this_month)}
                                            </small>
                                        </div>
                                    </div>
                                    <div className="pcm-card__body">
                                        <PcmDonutChart
                                            centerLabel="Hazard"
                                            segments={hazardSegments}
                                            emptyText="Belum ada temuan hazard HSE."
                                        />
                                    </div>
                                </section>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* Modal Drill-Down Read-Only */}
            {drilldown && (
                <div className="modal show d-block pcm-modal" tabIndex="-1" role="dialog" aria-modal="true" style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)' }} {...backdropProps(() => setDrilldown(null))}>
                    <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header border-bottom">
                                <div>
                                    <h5 className="modal-title fw-bold text-dark mb-0">{drilldown.title}</h5>
                                    <div className="pcm-cell-sub">{drilldown.subtitle} ({drillFilteredRows.length} data)</div>
                                </div>
                                <button type="button" className="btn-close" aria-label="Tutup" onClick={() => setDrilldown(null)} />
                            </div>
                            <div className="modal-body p-3">
                                <div className="pcm-toolbar mb-3">
                                    <div className="pcm-search flex-grow-1">
                                        <span className="pcm-search__icon">
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                                            </svg>
                                        </span>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="Cari nomor drawing, spool, joint, line, atau status..."
                                            value={drillSearch}
                                            onChange={(e) => setDrillSearch(e.target.value)}
                                        />
                                    </div>
                                </div>

                                {drillFilteredRows.length === 0 ? (
                                    <p className="pcm-cell-sub text-center py-4 mb-0">Tidak ada data yang cocok.</p>
                                ) : (
                                    <div className="table-responsive">
                                        {drilldown.type === 'joints' && (
                                            <table className="table pcm-table align-middle mb-0">
                                                <thead>
                                                    <tr>
                                                        <th className="ps-3">Isometric</th>
                                                        <th>Spool / Joint</th>
                                                        <th>Line No</th>
                                                        <th>Lokasi</th>
                                                        <th className="text-end">DI</th>
                                                        <th>Welder</th>
                                                        <th className="text-center pe-3">Status</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {drillFilteredRows.slice(0, 100).map((j) => (
                                                        <tr key={j.id}>
                                                            <td className="ps-3 pcm-code fw-semibold">{j.drawing_no || '-'}</td>
                                                            <td className="pcm-code">{j.spool_no || '-'} · J-{String(j.seq || '').padStart(2, '0')}{j.joint_suffix || ''}</td>
                                                            <td className="pcm-code">{j.line_no || '-'}</td>
                                                            <td>{j.shop_field || '-'}</td>
                                                            <td className="text-end pcm-code">{fmt(j.size_in, 1)}</td>
                                                            <td className="pcm-cell-sub">{j.welder || '-'}</td>
                                                            <td className="text-center pe-3"><span className="pcm-chip pcm-chip--primary">{j.status || '-'}</span></td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                        {drilldown.type === 'tp' && (
                                            <table className="table pcm-table align-middle mb-0">
                                                <thead>
                                                    <tr>
                                                        <th className="ps-3">No Paket</th>
                                                        <th>Sistem / Line</th>
                                                        <th>Tekanan (Bar)</th>
                                                        <th>Jadwal</th>
                                                        <th className="text-center pe-3">Status</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {drillFilteredRows.map((tp) => (
                                                        <tr key={tp.id}>
                                                            <td className="ps-3 pcm-code fw-bold">{tp.pkg_no || '-'}</td>
                                                            <td>{tp.system_name || '-'}</td>
                                                            <td className="pcm-code">{tp.test_pressure_bar ?? '-'}</td>
                                                            <td className="pcm-code">{tp.schedule_date ? formatDateId(tp.schedule_date) : '-'}</td>
                                                            <td className="text-center pe-3"><span className={`pcm-chip ${tp.status === 'FAILED' ? 'pcm-chip--danger' : 'pcm-chip--primary'}`}>{tp.status}</span></td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                        {drilldown.type === 'hazards' && (
                                            <table className="table pcm-table align-middle mb-0">
                                                <thead>
                                                    <tr>
                                                        <th className="ps-3">No Hazard</th>
                                                        <th>Lokasi</th>
                                                        <th>Severity</th>
                                                        <th>PIC</th>
                                                        <th>Tenggat</th>
                                                        <th className="text-center pe-3">Status</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {drillFilteredRows.map((h) => (
                                                        <tr key={h.id}>
                                                            <td className="ps-3 pcm-code fw-bold">{h.hazard_no || '-'}</td>
                                                            <td>{h.location || '-'}</td>
                                                            <td>{h.severity || '-'}</td>
                                                            <td>{h.pic_name || '-'}</td>
                                                            <td className="pcm-code text-danger fw-bold">{h.due_date ? formatDateId(h.due_date) : '-'}</td>
                                                            <td className="text-center pe-3"><span className="pcm-chip pcm-chip--danger">{h.status}</span></td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                )}
                                {drillFilteredRows.length > 100 && (
                                    <div className="pcm-cell-sub text-center pt-2">Menampilkan 100 baris pertama dari {drillFilteredRows.length} data.</div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
