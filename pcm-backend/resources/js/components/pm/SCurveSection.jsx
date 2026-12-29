import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { downloadCsv } from '../../csv';
import { formatDateId, localDate } from '../../dates';
import { PcmSelect } from '../SearchSelect';
import { ProjectPageHead } from '../ui/PageLayout';

const STAGE_RANK = {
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

const fmt = (val, decimals = 1) => (Number(val) || 0).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
});

const fmtInt = (val) => Math.round(Number(val) || 0).toLocaleString('id-ID');

function diffDaysInclusive(startStr, endStr) {
    if (!startStr || !endStr) return 0;
    const s = new Date(`${String(startStr).slice(0, 10)}T00:00:00`).getTime();
    const e = new Date(`${String(endStr).slice(0, 10)}T00:00:00`).getTime();
    if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
    return Math.max(1, Math.round((e - s) / 86400000) + 1);
}

function parseMinutes(hhmm) {
    const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
}

function calcSlotHours(startStr, endStr) {
    const s = parseMinutes(startStr);
    const e = parseMinutes(endStr);
    if (s === null || e === null || e <= s) return 0;
    return Math.round(((e - s) / 60) * 100) / 100;
}

function formatHours(hrs) {
    const h = Number(hrs) || 0;
    const rounded = Math.round(h * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toLocaleString('id-ID')} jam`;
}

/**
 * Kurva halus tanpa overshoot (monotone-clamped cubic Bezier, Fritsch-Carlson).
 * Nilai di antara dua titik tidak akan pernah melampaui [minY, maxY] atau > 100%.
 */
function buildSmoothClampedPath(points = [], minY = -Infinity, maxY = Infinity) {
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
        if (slopes[i - 1] * slopes[i] <= 0) {
            tangents.push(0);
        } else {
            tangents.push((slopes[i - 1] + slopes[i]) / 2);
        }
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
                const factor = 3 / s;
                tangents[i] = factor * a * slopes[i];
                tangents[i + 1] = factor * b * slopes[i];
            }
        }
    }

    const clampY = (y) => Math.max(minY, Math.min(maxY, y));
    let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dxs[i] / 3;
        const cp1x = points[i].x + h;
        const cp1y = clampY(points[i].y + tangents[i] * h);
        const cp2x = points[i + 1].x - h;
        const cp2y = clampY(points[i + 1].y - tangents[i + 1] * h);
        d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
    }
    return d;
}

const cleanDate = (val) => {
    const m = String(val || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
};

const toUtcMs = (iso) => new Date(`${iso}T00:00:00Z`).getTime();

const msToIso = (ms) => new Date(ms).toISOString().slice(0, 10);

export function SCurveSection({
    projects = [],
    initialProjectId = '',
    onSelectProject,
    scopes = [],
    joints = [],
    inspections = [],
    testPackages = [],
    user,
}) {
    const [selectedProjId, setSelectedProjId] = useState(initialProjectId ? String(initialProjectId) : '');
    const [searchProject, setSearchProject] = useState('');
    const [clientFilter, setClientFilter] = useState('ALL');
    const [curveMode, setCurveMode] = useState('physical'); // 'physical' | 'di' | 'milestone'
    const [selectedUserFilter, setSelectedUserFilter] = useState('ALL');
    const [hoverIdx, setHoverIdx] = useState(null);

    const [milestones, setMilestones] = useState([]);
    const [loadingMilestones, setLoadingMilestones] = useState(false);

    useEffect(() => {
        if (initialProjectId && String(initialProjectId) !== selectedProjId) {
            setSelectedProjId(String(initialProjectId));
        }
    }, [initialProjectId]); // eslint-disable-line react-hooks/exhaustive-deps

    const activeProject = useMemo(() => {
        if (!selectedProjId) return null;
        return (projects || []).find((p) => String(p.id) === String(selectedProjId)) || null;
    }, [projects, selectedProjId]);

    const loadMilestones = useCallback(async (projId) => {
        setLoadingMilestones(true);
        try {
            const url = projId ? `/project-milestones?project_id=${projId}` : '/project-milestones';
            const data = await api.get(url);
            const raw = Array.isArray(data) ? data : [];
            setMilestones(projId ? raw.filter((m) => Number(m.project_id) === Number(projId)) : raw);
        } catch (err) {
            notify(err.message || 'Gagal memuat milestone untuk Kurva S.');
            setMilestones([]);
        } finally {
            setLoadingMilestones(false);
        }
    }, []);

    useEffect(() => {
        if (selectedProjId) {
            loadMilestones(selectedProjId);
        } else {
            setMilestones([]);
        }
        setHoverIdx(null);
    }, [selectedProjId, loadMilestones]);

    const handlePickProject = (projId) => {
        const idStr = String(projId || '');
        setSelectedProjId(idStr);
        setSelectedUserFilter('ALL');
        setHoverIdx(null);
        if (idStr && onSelectProject) onSelectProject(idStr);
    };

    const clientOptions = useMemo(() => Array.from(
        new Set((projects || []).map((p) => (p.client || '').trim()).filter(Boolean))
    ).sort(), [projects]);

    const filteredProjects = useMemo(() => {
        const q = searchProject.toLowerCase();
        return (projects || []).filter((p) => {
            const matchClient = clientFilter === 'ALL' || (p.client || '').toLowerCase() === clientFilter.toLowerCase();
            const matchSearch = !q ||
                (p.name || '').toLowerCase().includes(q) ||
                (p.client || '').toLowerCase().includes(q) ||
                (p.job_no || '').toLowerCase().includes(q);
            return matchClient && matchSearch;
        });
    }, [projects, searchProject, clientFilter]);

    const projectJoints = useMemo(() => {
        if (!activeProject) return [];
        return (joints || []).filter((j) => Number(j.project_id) === Number(activeProject.id));
    }, [activeProject, joints]);

    const projectScopes = useMemo(() => {
        if (!activeProject) return [];
        return (scopes || []).filter((s) => Number(s.project_id) === Number(activeProject.id));
    }, [activeProject, scopes]);

    const projectInspections = useMemo(() => {
        const jIds = new Set(projectJoints.map((j) => Number(j.id)));
        return (inspections || []).filter((i) => jIds.has(Number(i.joint_id)));
    }, [projectJoints, inspections]);

    const projectAccounts = useMemo(() => {
        const map = new Map();
        milestones.forEach((m) => {
            if (m.user?.id) {
                const uid = String(m.user.id);
                if (!map.has(uid)) {
                    map.set(uid, {
                        id: uid,
                        name: m.user.name,
                        role: m.project_role || m.user.role || 'Pekerja',
                        milestones: [],
                    });
                }
                map.get(uid).milestones.push(m);
            }
        });
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    }, [milestones]);

    const accountSelectOptions = useMemo(() => [
        { value: 'ALL', label: 'Semua Akun (Global)' },
        ...projectAccounts.map((acc) => ({
            value: String(acc.id),
            label: `${acc.name} (${acc.role}) • ${acc.milestones.length} milestone`,
        })),
    ], [projectAccounts]);

    // =====================================================================
    // PERHITUNGAN KURVA S UNTUK 3 MODE (FISIK PIPING | DIA-INCH | MILESTONE)
    // =====================================================================
    const curveModel = useMemo(() => {
        if (!activeProject) return null;

        const targetMilestones = curveMode === 'milestone' && selectedUserFilter !== 'ALL'
            ? milestones.filter((m) => String(m.user_id || m.user?.id || '') === String(selectedUserFilter))
            : milestones;

        // Kumpulkan seluruh tanggal nyata dari milestone, joint, dan inspeksi untuk menentukan rentang waktu proyek
        const allDates = [];
        targetMilestones.forEach((m) => {
            const s = cleanDate(m.start_date);
            const t = cleanDate(m.target_date);
            if (s) allDates.push(s);
            if (t) allDates.push(t);
        });
        if (curveMode !== 'milestone') {
            projectJoints.forEach((j) => {
                const f = cleanDate(j.fit_date);
                const w = cleanDate(j.weld_date);
                if (f) allDates.push(f);
                if (w) allDates.push(w);
            });
            projectInspections.forEach((i) => {
                const d = cleanDate(i.insp_date);
                if (d) allDates.push(d);
            });
        }

        const todayIso = localDate();
        const todayMs = toUtcMs(todayIso);
        const sortedDates = allDates.sort();
        const minMs = sortedDates.length > 0 ? toUtcMs(sortedDates[0]) : todayMs - 21 * 86400000;
        const maxDateMs = sortedDates.length > 0 ? toUtcMs(sortedDates[sortedDates.length - 1]) : todayMs + 35 * 86400000;
        const maxMs = Math.max(maxDateMs, minMs + 28 * 86400000);
        const spanDays = Math.max(7, Math.round((maxMs - minMs) / 86400000) + 1);
        const totalPeriods = Math.max(4, Math.min(104, Math.ceil(spanDays / 7)));
        const currentPeriodIdx = Math.max(0, Math.min(totalPeriods - 1, Math.floor((todayMs - minMs) / (7 * 86400000))));

        // Helper rencana berbasis milestone (dipakai untuk Plan di semua mode bila ada milestone)
        const explicitWeightSum = targetMilestones.reduce((acc, m) => acc + Math.max(0, Number(m.weight_pct) || 0), 0);
        const totalWeight = explicitWeightSum > 0 ? explicitWeightSum : targetMilestones.length;
        const plannedHoursByDate = new Map();
        let totalEstimatedHours = 0;
        let totalDoneHours = 0;
        let maxEstimatedDays = 0;

        const milestonePlans = targetMilestones.map((m) => {
            const estDays = Number(m.estimated_days) || diffDaysInclusive(m.start_date, m.target_date) || 1;
            if (estDays > maxEstimatedDays) maxEstimatedDays = estDays;

            const mStartIso = cleanDate(m.start_date);
            const mEndIso = cleanDate(m.target_date);
            const mStartMs = mStartIso ? toUtcMs(mStartIso) : minMs;
            const mEndMs = mEndIso ? Math.max(mStartMs, toUtcMs(mEndIso)) : mStartMs + Math.max(0, estDays - 1) * 86400000;
            const mDays = Math.max(1, Math.round((mEndMs - mStartMs) / 86400000) + 1);
            const weight = explicitWeightSum > 0 ? Math.max(0, Number(m.weight_pct) || 0) : 1;

            const acts = m.activities || [];
            const actTotalHours = acts.reduce((acc, a) => acc + calcSlotHours(a.time_start, a.time_end), 0);
            const actEntries = acts.map((a) => {
                const h = calcSlotHours(a.time_start, a.time_end);
                totalEstimatedHours += h;
                if (a.is_done) totalDoneHours += h;
                const dateKey = cleanDate(a.work_date) || (mStartIso && a.day_number
                    ? msToIso(mStartMs + (Number(a.day_number) - 1) * 86400000)
                    : msToIso(mStartMs));
                plannedHoursByDate.set(dateKey, (plannedHoursByDate.get(dateKey) || 0) + h);
                return { isDone: Boolean(a.is_done), hours: h, dateKey };
            });

            if (acts.length === 0) {
                const estTotalH = estDays * (Number(m.work_hours_per_day) || 8);
                totalEstimatedHours += estTotalH;
                if (m.status === 'COMPLETED') totalDoneHours += estTotalH;
            }

            const doneFallbackKey = cleanDate(m.actual_date) || cleanDate(m.updated_at) || msToIso(mEndMs);
            return {
                weight,
                mStartMs,
                mEndMs,
                mDays,
                actTotalHours,
                actEntries,
                completed: m.status === 'COMPLETED',
                doneFallbackKey,
            };
        });

        // Bangun kurva Plan (%) — memakai milestone bila tersedia, atau kurva-S sigmoid standar jika belum ada milestone
        const planPctAt = (idx) => {
            if (targetMilestones.length > 0 && totalWeight > 0) {
                const pEndInclusiveMs = minMs + ((idx + 1) * 7 - 1) * 86400000;
                let earnedPlan = 0;
                milestonePlans.forEach((mp) => {
                    if (pEndInclusiveMs < mp.mStartMs) return;
                    const coveredDays = Math.min(mp.mDays, Math.round((Math.min(mp.mEndMs, pEndInclusiveMs) - mp.mStartMs) / 86400000) + 1);
                    earnedPlan += mp.weight * Math.max(0, coveredDays / mp.mDays);
                });
                return Math.min(100, Math.round((earnedPlan / totalWeight) * 1000) / 10);
            }
            // Sigmoid baseline 0 -> 100% sepanjang rentang periode proyek
            const t = (idx + 1) / totalPeriods;
            const smooth = t * t * (3 - 2 * t);
            return Math.min(100, Math.round(smooth * 1000) / 10);
        };

        // Hitung data fisik per joint (tanggal fitup, welding, qc, test)
        const inspPassDateByJoint = new Map();
        projectInspections.forEach((insp) => {
            if (String(insp.result || '').toUpperCase() !== 'PASS') return;
            const d = cleanDate(insp.insp_date);
            if (!d) return;
            const jid = Number(insp.joint_id);
            const prev = inspPassDateByJoint.get(jid);
            if (!prev || d < prev) inspPassDateByJoint.set(jid, d);
        });

        const totalJoints = projectJoints.length;
        const contractScopeDi = projectScopes
            .filter((s) => String(s.unit || '').toUpperCase() === 'DI')
            .reduce((sum, s) => sum + (parseFloat(s.contract_qty) || 0), 0);
        const registeredDi = projectJoints.reduce((sum, j) => sum + (Number(j.size_in) || 0), 0);
        const targetDi = contractScopeDi > 0 ? contractScopeDi : registeredDi;

        // Precompute tanggal pencapaian tiap joint
        const jointMilestones = projectJoints.map((j) => {
            const rank = STAGE_RANK[String(j.status || 'PLANNED').toUpperCase()] ?? 0;
            const di = Number(j.size_in) || 0;
            const fitDate = cleanDate(j.fit_date) || (rank >= 3 ? cleanDate(j.updated_at) : '');
            const weldDate = cleanDate(j.weld_date) || (rank >= 4 ? cleanDate(j.updated_at) : '');
            const qcDate = inspPassDateByJoint.get(Number(j.id)) || (rank >= 5 ? (weldDate || cleanDate(j.updated_at)) : '');
            const testDate = rank >= 7 ? (cleanDate(j.updated_at) || qcDate || weldDate) : '';
            return {
                di,
                fitDone: rank >= 3,
                weldDone: rank >= 4,
                qcDone: rank >= 5,
                testDone: rank >= 7,
                fitDate,
                weldDate,
                qcDate,
                testDate,
            };
        });

        const earnedMilestoneAt = (endKeyExclusive) => {
            if (totalWeight <= 0) return 0;
            let earned = 0;
            milestonePlans.forEach((mp) => {
                if (mp.actEntries.length > 0 && mp.actTotalHours > 0) {
                    const doneHours = mp.actEntries
                        .filter((a) => a.isDone && (!endKeyExclusive || a.dateKey < endKeyExclusive))
                        .reduce((acc, a) => acc + a.hours, 0);
                    earned += mp.weight * Math.min(1, doneHours / mp.actTotalHours);
                } else if (mp.completed && (!endKeyExclusive || mp.doneFallbackKey < endKeyExclusive)) {
                    earned += mp.weight;
                }
            });
            return Math.min(100, Math.round((earned / totalWeight) * 1000) / 10);
        };

        const periods = Array.from({ length: totalPeriods }, (_, idx) => {
            const pStartMs = minMs + idx * 7 * 86400000;
            const pEndMs = minMs + (idx + 1) * 7 * 86400000;
            const pStartIso = msToIso(pStartMs);
            const pEndIso = msToIso(pEndMs);
            const pStartDate = new Date(pStartMs);
            const planPct = planPctAt(idx);
            const isPastOrCurrent = idx <= currentPeriodIdx;
            const cutoff = idx === currentPeriodIdx ? null : pEndIso;

            let actualVal = null;
            let planVal = planPct;
            let periodFitup = 0;
            let periodWelded = 0;
            let periodQc = 0;
            let periodDi = 0;

            // Hitung aktivitas yang terjadi tepat di minggu ini (pStartIso <= d < pEndIso)
            jointMilestones.forEach((jm) => {
                if (jm.fitDone && jm.fitDate >= pStartIso && jm.fitDate < pEndIso) periodFitup++;
                if (jm.weldDone && jm.weldDate >= pStartIso && jm.weldDate < pEndIso) {
                    periodWelded++;
                    periodDi += jm.di;
                }
                if (jm.qcDone && jm.qcDate >= pStartIso && jm.qcDate < pEndIso) periodQc++;
            });

            if (curveMode === 'physical') {
                if (isPastOrCurrent) {
                    if (totalJoints === 0) {
                        actualVal = 0;
                    } else {
                        let sumScore = 0;
                        jointMilestones.forEach((jm) => {
                            const fOk = jm.fitDone && (!cutoff || (jm.fitDate && jm.fitDate < cutoff));
                            const wOk = jm.weldDone && (!cutoff || (jm.weldDate && jm.weldDate < cutoff));
                            const qOk = jm.qcDone && (!cutoff || (jm.qcDate && jm.qcDate < cutoff));
                            const tOk = jm.testDone && (!cutoff || (jm.testDate && jm.testDate < cutoff));
                            sumScore += (fOk ? 0.30 : 0) + (wOk ? 0.40 : 0) + (qOk ? 0.20 : 0) + (tOk ? 0.10 : 0);
                        });
                        actualVal = Math.min(100, Math.round((sumScore / totalJoints) * 1000) / 10);
                    }
                }
            } else if (curveMode === 'di') {
                planVal = Math.round((targetDi * (planPct / 100)) * 10) / 10;
                if (isPastOrCurrent) {
                    const cumDi = jointMilestones
                        .filter((jm) => jm.weldDone && (!cutoff || (jm.weldDate && jm.weldDate < cutoff)))
                        .reduce((acc, jm) => acc + jm.di, 0);
                    actualVal = Math.round(cumDi * 10) / 10;
                }
            } else {
                // Mode Milestone & Jam Kerja
                if (isPastOrCurrent) {
                    actualVal = totalWeight > 0 ? earnedMilestoneAt(cutoff) : 0;
                }
            }

            const variance = actualVal !== null ? Number((actualVal - planVal).toFixed(1)) : null;

            return {
                idx,
                period: `M${idx + 1}`,
                shortDate: pStartDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }),
                date: pStartIso,
                endDate: msToIso(pEndMs - 86400000),
                planVal,
                actualVal,
                variance,
                periodFitup,
                periodWelded,
                periodQc,
                periodDi: Math.round(periodDi * 10) / 10,
                isCurrent: idx === currentPeriodIdx,
            };
        });

        const currentPeriod = periods[currentPeriodIdx] || periods[periods.length - 1];
        const actualWeldedCount = jointMilestones.filter((jm) => jm.weldDone).length;
        const actualQcCount = jointMilestones.filter((jm) => jm.qcDone).length;
        const actualWeldedDi = Math.round(jointMilestones.filter((jm) => jm.weldDone).reduce((s, jm) => s + jm.di, 0) * 10) / 10;
        const actualQcDi = Math.round(jointMilestones.filter((jm) => jm.qcDone).reduce((s, jm) => s + jm.di, 0) * 10) / 10;

        return {
            periods,
            currentPeriodIdx,
            currentPeriod,
            totalPeriods,
            startDateStr: msToIso(minMs),
            targetDateStr: msToIso(maxMs),
            hasMilestonePlan: targetMilestones.length > 0,
            maxY: curveMode === 'di' ? Math.max(10, targetDi, actualWeldedDi) : 100,
            unit: curveMode === 'di' ? 'DI' : '%',
            totalJoints,
            actualWeldedCount,
            actualQcCount,
            targetDi: Math.round(targetDi * 10) / 10,
            actualWeldedDi,
            actualQcDi,
            maxEstimatedDays,
            totalEstimatedHours: Math.round(totalEstimatedHours * 10) / 10,
            totalDoneHours: Math.round(totalDoneHours * 10) / 10,
            milestoneCount: targetMilestones.length,
        };
    }, [activeProject, curveMode, selectedUserFilter, milestones, projectJoints, projectScopes, projectInspections]);

    const exportCsv = () => {
        if (!curveModel || !activeProject) return;
        const unit = curveModel.unit;
        const rows = curveModel.periods.map((p) => ({
            Periode: p.period,
            'Tanggal Mulai': p.date,
            'Tanggal Akhir': p.endDate,
            [`Plan (${unit})`]: p.planVal,
            [`Actual (${unit})`]: p.actualVal !== null ? p.actualVal : '',
            [`Varians (${unit})`]: p.variance !== null ? p.variance : '',
            'Fit-Up Minggu Ini': p.periodFitup,
            'Welding Minggu Ini': p.periodWelded,
            'QC Pass Minggu Ini': p.periodQc,
            'DI Terlas Minggu Ini': p.periodDi,
        }));
        downloadCsv(`kurva-s-${activeProject.job_no || activeProject.id}-${curveMode}.csv`, rows);
    };

    const modeMeta = {
        physical: {
            title: 'Kurva S Progres Fisik Piping (%)',
            subtitle: 'Bobot fisik nyata di lapangan (Fit-Up 30% · Welding 40% · Visual/NDT 20% · Test Package 10%).',
        },
        di: {
            title: 'Kurva S Volume Dia-Inch (DI)',
            subtitle: 'Akumulasi volume Dia-Inch (DI) pengelasan nyata terhadap target kontrak / terdaftar.',
        },
        milestone: {
            title: 'Kurva S Milestone & Jam Kerja (%)',
            subtitle: 'Target bobot milestone terhadap realisasi jam kerja per pekerja / global.',
        },
    }[curveMode];

    return (
        <div>
            {!activeProject ? (
                <div>
                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                        <div>
                            <h2 className="h4 fw-bold text-dark mb-1">Kurva S &amp; Jadwal - Pilih Proyek</h2>
                            <p className="text-muted small mb-0">
                                Pilih proyek untuk memantau Kurva S progres fisik piping, akumulasi Dia-Inch, dan deviasi jadwal.
                            </p>
                        </div>
                    </div>

                    <div className="pcm-toolbar mb-3">
                        <div className="pcm-toolbar__grow">
                            <div className="pcm-search">
                                <span className="pcm-search__icon">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                                    </svg>
                                </span>
                                <input
                                    type="text"
                                    className="form-control form-control-sm"
                                    placeholder="Cari proyek, job no, client..."
                                    value={searchProject}
                                    onChange={(e) => setSearchProject(e.target.value)}
                                />
                            </div>
                            <PcmSelect
                                searchable={false}
                                clearable={false}
                                value={clientFilter}
                                onChange={(e) => setClientFilter(e.target.value)}
                            >
                                <option value="ALL">Semua Client ({projects.length})</option>
                                {clientOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                            </PcmSelect>
                        </div>
                        <span className="pcm-count">
                            Menampilkan <strong>{filteredProjects.length}</strong> proyek
                        </span>
                    </div>

                    <div className="pcm-card mb-0">
                        <div className="pcm-card__body pcm-card__body--flush">
                            <div className="table-responsive">
                                <table className="table pcm-table align-middle mb-0">
                                    <thead>
                                        <tr>
                                            <th className="ps-3" style={{ width: 48 }}>No</th>
                                            <th style={{ width: 130 }}>Job No</th>
                                            <th>Nama Paket Proyek</th>
                                            <th style={{ width: 180 }}>Client</th>
                                            <th className="text-center" style={{ width: 100 }}>Scopes</th>
                                            <th style={{ width: 210 }}>Realisasi DI</th>
                                            <th className="text-end pe-3" style={{ width: 150 }}>Aksi</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredProjects.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="text-center py-4 pcm-cell-sub">
                                                    Tidak ada proyek yang sesuai dengan filter.
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredProjects.map((p, idx) => (
                                                <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => handlePickProject(p.id)}>
                                                    <td className="ps-3 pcm-cell-sub fw-bold">{idx + 1}</td>
                                                    <td><span className="pcm-chip pcm-chip--primary pcm-code fw-bold">{p.job_no || '-'}</span></td>
                                                    <td className="fw-bold text-dark">{p.name}</td>
                                                    <td className="pcm-cell-sub">{p.client || '-'}</td>
                                                    <td className="text-center pcm-code">{p.scopes_count || 0}</td>
                                                    <td>
                                                        <div className="d-flex justify-content-between small fw-bold mb-1">
                                                            <span>{p.progress_pct || 0}%</span>
                                                            <span className="pcm-cell-sub pcm-code">{fmt(p.total_actual_di || 0, 0)} / {fmt(p.total_contract_di || 0, 0)} DI</span>
                                                        </div>
                                                        <div className="pcm-bar"><span style={{ width: `${Math.min(100, p.progress_pct || 0)}%` }} /></div>
                                                    </td>
                                                    <td className="text-end pe-3">
                                                        <button
                                                            type="button"
                                                            className="btn btn-primary btn-sm fw-bold"
                                                            style={{ backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' }}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handlePickProject(p.id);
                                                            }}
                                                        >
                                                            Buka Kurva S
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                <div>
                    <ProjectPageHead
                        module="Progress Control"
                        section="Kurva S & Jadwal"
                        project={activeProject}
                        note={curveModel ? `Rentang ${formatDateId(curveModel.startDateStr)} s/d ${formatDateId(curveModel.targetDateStr)} (${curveModel.totalPeriods} minggu)` : 'Memuat jadwal...'}
                        actions={(
                            <>
                                <button
                                    type="button"
                                    className="btn btn-outline-secondary btn-sm fw-semibold"
                                    onClick={() => handlePickProject('')}
                                >
                                    &larr; Daftar Project
                                </button>
                                <div className="pcm-page-head__switch">
                                    <PcmSelect
                                        searchable={false}
                                        clearable={false}
                                        value={activeProject.id}
                                        ariaLabel="Pindah project"
                                        onChange={(e) => handlePickProject(e.target.value)}
                                    >
                                        {projects.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.job_no ? `[${p.job_no}] ` : ''}{p.name}
                                            </option>
                                        ))}
                                    </PcmSelect>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-success btn-sm fw-bold pcm-btn-export"
                                    onClick={exportCsv}
                                    disabled={!curveModel}
                                >
                                    Export CSV
                                </button>
                            </>
                        )}
                    />

                    {/* Toolbar Sumber Kurva S */}
                    <div className="pcm-toolbar mb-4">
                        <div className="pcm-toolbar__grow d-flex flex-wrap align-items-center gap-2">
                            <span className="small fw-bold text-dark me-1">Basis Kurva S:</span>
                            <div className="btn-group btn-group-sm" role="group" aria-label="Pilih sumber Kurva S">
                                {[
                                    ['physical', 'Progres Fisik (%)'],
                                    ['di', 'Volume Dia-Inch (DI)'],
                                    ['milestone', 'Milestone & Jam Kerja'],
                                ].map(([key, label]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        className={`btn fw-bold px-3 ${curveMode === key ? 'btn-primary' : 'btn-outline-secondary'}`}
                                        style={curveMode === key ? { backgroundColor: 'var(--pcm-primary)', borderColor: 'var(--pcm-primary)' } : undefined}
                                        onClick={() => {
                                            setCurveMode(key);
                                            setHoverIdx(null);
                                        }}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {curveMode === 'milestone' && (
                            <div className="d-flex align-items-center gap-2" style={{ minWidth: 260 }}>
                                <span className="small fw-semibold text-muted text-nowrap">Filter Akun:</span>
                                <PcmSelect
                                    searchable={false}
                                    clearable={false}
                                    value={selectedUserFilter}
                                    onChange={(e) => {
                                        setSelectedUserFilter(e.target.value);
                                        setHoverIdx(null);
                                    }}
                                >
                                    {accountSelectOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </PcmSelect>
                            </div>
                        )}
                    </div>

                    {/* 4 KPI Tiles Kontekstual */}
                    {curveModel && (
                        <div className="row g-3 mb-4">
                            {curveMode === 'physical' && (
                                <>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Realisasi Fisik Saat Ini</span>
                                            <strong className="pcm-tile__value pcm-tile__value--primary">
                                                {fmt(curveModel.currentPeriod?.actualVal ?? 0, 1)}%
                                                <span className="pcm-tile__unit">minggu berjalan ({curveModel.currentPeriod?.period})</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Target Rencana (Plan)</span>
                                            <strong className="pcm-tile__value text-dark">
                                                {fmt(curveModel.currentPeriod?.planVal ?? 0, 1)}%
                                                <span className="pcm-tile__unit">{curveModel.hasMilestonePlan ? 'dari jadwal milestone' : 'distribusi jadwal proyek'}</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Varians Jadwal</span>
                                            {(() => {
                                                const v = curveModel.currentPeriod?.variance ?? 0;
                                                const behind = v < 0;
                                                return (
                                                    <strong className={`pcm-tile__value ${behind ? 'text-danger' : 'text-success'}`}>
                                                        {v > 0 ? '+' : ''}{fmt(v, 1)}%
                                                        <span className="pcm-tile__unit">{behind ? 'Behind Schedule' : 'On Track / Ahead'}</span>
                                                    </strong>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Joint Terlas &amp; Lolos QC</span>
                                            <strong className="pcm-tile__value text-success">
                                                {fmtInt(curveModel.actualWeldedCount)} / {fmtInt(curveModel.totalJoints)}
                                                <span className="pcm-tile__unit">{fmtInt(curveModel.actualQcCount)} lolos inspeksi QC</span>
                                            </strong>
                                        </div>
                                    </div>
                                </>
                            )}

                            {curveMode === 'di' && (
                                <>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Target Kontrak / Terdaftar</span>
                                            <strong className="pcm-tile__value text-dark">
                                                {fmt(curveModel.targetDi, 1)}
                                                <span className="pcm-tile__unit">DI target proyek</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Realisasi DI Terlas</span>
                                            <strong className="pcm-tile__value pcm-tile__value--primary">
                                                {fmt(curveModel.actualWeldedDi, 1)}
                                                <span className="pcm-tile__unit">{curveModel.targetDi > 0 ? `${fmt((curveModel.actualWeldedDi / curveModel.targetDi) * 100, 1)}% tercapai` : 'DI'}</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">DI Lolos Inspeksi QC</span>
                                            <strong className="pcm-tile__value text-success">
                                                {fmt(curveModel.actualQcDi, 1)}
                                                <span className="pcm-tile__unit">DI terverifikasi Visual/NDT</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Varians Volume</span>
                                            {(() => {
                                                const v = curveModel.currentPeriod?.variance ?? 0;
                                                const behind = v < 0;
                                                return (
                                                    <strong className={`pcm-tile__value ${behind ? 'text-danger' : 'text-success'}`}>
                                                        {v > 0 ? '+' : ''}{fmt(v, 1)}
                                                        <span className="pcm-tile__unit">DI vs rencana minggu ini</span>
                                                    </strong>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                </>
                            )}

                            {curveMode === 'milestone' && (
                                <>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Durasi Milestone Terlama</span>
                                            <strong className="pcm-tile__value pcm-tile__value--primary">
                                                {curveModel.maxEstimatedDays}
                                                <span className="pcm-tile__unit">hari ({curveModel.milestoneCount} milestone)</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Total Jam Kerja Rencana</span>
                                            <strong className="pcm-tile__value text-dark">
                                                {fmtInt(curveModel.totalEstimatedHours)}
                                                <span className="pcm-tile__unit">jam teralokasi</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Realisasi Jam Selesai</span>
                                            <strong className="pcm-tile__value text-success">
                                                {fmtInt(curveModel.totalDoneHours)}
                                                <span className="pcm-tile__unit">{fmt(curveModel.currentPeriod?.actualVal ?? 0, 1)}% bobot selesai</span>
                                            </strong>
                                        </div>
                                    </div>
                                    <div className="col-6 col-lg-3">
                                        <div className="pcm-tile h-100">
                                            <span className="pcm-tile__label">Varians Milestone</span>
                                            {(() => {
                                                const v = curveModel.currentPeriod?.variance ?? 0;
                                                const behind = v < 0;
                                                return (
                                                    <strong className={`pcm-tile__value ${behind ? 'text-danger' : 'text-success'}`}>
                                                        {v > 0 ? '+' : ''}{fmt(v, 1)}%
                                                        <span className="pcm-tile__unit">{behind ? 'Behind Schedule' : 'On Track / Ahead'}</span>
                                                    </strong>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {/* GRAFIK KURVA S MODERN & INTERAKTIF */}
                    {loadingMilestones && milestones.length === 0 ? (
                        <div className="pcm-state mb-4" role="status">
                            <span className="spinner-border spinner-border-sm text-primary mb-2" aria-hidden="true" />
                            <p className="pcm-state__title">Menyusun Kurva S...</p>
                        </div>
                    ) : curveModel && (
                        <section className="pcm-card mb-4">
                            <div className="pcm-card__head">
                                <div>
                                    <h2 className="pcm-card__title">{modeMeta.title}</h2>
                                    <small className="pcm-card__sub">{modeMeta.subtitle}</small>
                                </div>
                                <div className="d-flex flex-wrap align-items-center gap-3 small">
                                    <span className="d-inline-flex align-items-center gap-1.5">
                                        <span style={{ width: 18, height: 0, borderTop: '2.5px dashed var(--pcm-primary-line)' }} />
                                        <span className="fw-semibold text-dark">Rencana (Plan)</span>
                                    </span>
                                    <span className="d-inline-flex align-items-center gap-1.5">
                                        <span style={{ width: 18, height: 3, borderRadius: 2, backgroundColor: 'var(--pcm-primary)' }} />
                                        <span className="fw-bold text-dark">Realisasi (Actual)</span>
                                    </span>
                                    <span className="d-inline-flex align-items-center gap-1.5">
                                        <span style={{ width: 2, height: 12, backgroundColor: 'var(--pcm-warning)' }} />
                                        <span className="pcm-cell-sub">Minggu Ini</span>
                                    </span>
                                </div>
                            </div>

                            <div className="pcm-card__body">
                                {/* Bar Info Interaktif saat Hover */}
                                {(() => {
                                    const activePt = hoverIdx !== null ? curveModel.periods[hoverIdx] : curveModel.currentPeriod;
                                    const unit = curveModel.unit;
                                    const isBehind = activePt?.variance !== null && activePt?.variance < 0;
                                    return (
                                        <div
                                            className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 mb-3 rounded border"
                                            style={{ backgroundColor: 'var(--pcm-canvas)', borderColor: 'var(--pcm-line)' }}
                                        >
                                            <div className="d-flex flex-wrap align-items-center gap-3 small">
                                                <span className="fw-bold text-dark">
                                                    {activePt?.period} ({activePt?.shortDate})
                                                    {activePt?.isCurrent && <span className="ms-2 pcm-chip pcm-chip--primary">Minggu Berjalan</span>}
                                                </span>
                                                <span className="pcm-code">
                                                    Plan: <strong>{fmt(activePt?.planVal ?? 0, 1)}{unit}</strong>
                                                </span>
                                                <span className="pcm-code" style={{ color: 'var(--pcm-primary)' }}>
                                                    Actual: <strong>{activePt?.actualVal !== null ? `${fmt(activePt.actualVal, 1)}${unit}` : 'Belum berjalan'}</strong>
                                                </span>
                                                {activePt?.variance !== null && (
                                                    <span className={`pcm-code fw-bold ${isBehind ? 'text-danger' : 'text-success'}`}>
                                                        Varians: {activePt.variance > 0 ? '+' : ''}{fmt(activePt.variance, 1)}{unit}
                                                    </span>
                                                )}
                                            </div>
                                            {curveMode !== 'milestone' && (
                                                <div className="pcm-cell-sub pcm-code">
                                                    Minggu ini: +{activePt?.periodFitup || 0} fit-up · +{activePt?.periodWelded || 0} las ({fmt(activePt?.periodDi || 0, 1)} DI) · +{activePt?.periodQc || 0} QC
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}

                                {/* Canvas SVG Lega & Clamped */}
                                {(() => {
                                    const periods = curveModel.periods;
                                    const n = periods.length;
                                    const width = 980;
                                    const height = 320;
                                    const padLeft = 58;
                                    const padRight = 24;
                                    const padTop = 18;
                                    const padBottom = 46;
                                    const plotW = width - padLeft - padRight;
                                    const plotH = height - padTop - padBottom;
                                    const maxY = curveModel.maxY || 100;

                                    const xAt = (i) => (n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW);
                                    const yAt = (v) => padTop + plotH - (Math.max(0, Math.min(maxY, Number(v) || 0)) / maxY) * plotH;

                                    const planPoints = periods.map((p, i) => ({ x: xAt(i), y: yAt(p.planVal) }));
                                    const actualPoints = periods
                                        .map((p, i) => (p.actualVal !== null ? { x: xAt(i), y: yAt(p.actualVal), p, i } : null))
                                        .filter(Boolean);

                                    const planPath = buildSmoothClampedPath(planPoints, padTop, padTop + plotH);
                                    const actualPath = buildSmoothClampedPath(actualPoints, padTop, padTop + plotH);
                                    const actualAreaPath = actualPoints.length >= 2
                                        ? `${actualPath} L ${actualPoints[actualPoints.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${actualPoints[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
                                        : '';

                                    const ticks = [0, 0.25, 0.5, 0.75, 1];
                                    const labelStep = n <= 12 ? 1 : Math.ceil(n / 10);
                                    const curX = xAt(curveModel.currentPeriodIdx);

                                    return (
                                        <div className="w-100 overflow-auto">
                                            <svg
                                                viewBox={`0 0 ${width} ${height}`}
                                                style={{ width: '100%', minWidth: 560, height: 'auto', display: 'block' }}
                                                role="img"
                                                aria-label={modeMeta.title}
                                            >
                                                <defs>
                                                    <linearGradient id="pcmCurveAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="var(--pcm-primary)" stopOpacity="0.22" />
                                                        <stop offset="100%" stopColor="var(--pcm-primary)" stopOpacity="0.02" />
                                                    </linearGradient>
                                                </defs>

                                                {/* Gridlines Horizontal & Label Y */}
                                                {ticks.map((t) => {
                                                    const val = maxY * t;
                                                    const y = padTop + plotH * (1 - t);
                                                    return (
                                                        <g key={t}>
                                                            <line
                                                                x1={padLeft}
                                                                y1={y}
                                                                x2={width - padRight}
                                                                y2={y}
                                                                stroke={t === 0 ? 'var(--pcm-line)' : 'var(--pcm-line-soft)'}
                                                                strokeWidth="1"
                                                                strokeDasharray={t === 0 || t === 1 ? undefined : '4 4'}
                                                            />
                                                            <text x={padLeft - 10} y={y + 4} textAnchor="end" fontSize="11" fill="var(--pcm-muted)" fontFamily="monospace">
                                                                {curveMode === 'di' ? fmtInt(val) : `${Math.round(val)}%`}
                                                            </text>
                                                        </g>
                                                    );
                                                })}

                                                {/* Garis Minggu Ini */}
                                                <line
                                                    x1={curX}
                                                    y1={padTop}
                                                    x2={curX}
                                                    y2={padTop + plotH}
                                                    stroke="var(--pcm-warning)"
                                                    strokeWidth="1.5"
                                                    strokeDasharray="4 4"
                                                />

                                                {/* Area Actual */}
                                                {actualAreaPath && (
                                                    <path d={actualAreaPath} fill="url(#pcmCurveAreaGrad)" />
                                                )}

                                                {/* Kurva Plan */}
                                                <path
                                                    d={planPath}
                                                    fill="none"
                                                    stroke="var(--pcm-primary-line)"
                                                    strokeWidth="2.5"
                                                    strokeDasharray="6 4"
                                                    strokeLinecap="round"
                                                />

                                                {/* Kurva Actual */}
                                                {actualPath && (
                                                    <path
                                                        d={actualPath}
                                                        fill="none"
                                                        stroke="var(--pcm-primary)"
                                                        strokeWidth="3.2"
                                                        strokeLinecap="round"
                                                    />
                                                )}

                                                {/* Titik Plan */}
                                                {planPoints.map((pt, idx) => (
                                                    <circle
                                                        key={`p-${idx}`}
                                                        cx={pt.x}
                                                        cy={pt.y}
                                                        r={hoverIdx === idx ? 4.5 : 2.5}
                                                        fill="var(--pcm-surface)"
                                                        stroke="var(--pcm-primary-line)"
                                                        strokeWidth="1.8"
                                                    />
                                                ))}

                                                {/* Titik Actual */}
                                                {actualPoints.map((pt) => {
                                                    const isSelected = hoverIdx === pt.i || (hoverIdx === null && pt.p.isCurrent);
                                                    return (
                                                        <circle
                                                            key={`a-${pt.i}`}
                                                            cx={pt.x}
                                                            cy={pt.y}
                                                            r={isSelected ? 5.5 : 3.5}
                                                            fill="var(--pcm-primary)"
                                                            stroke="var(--pcm-surface)"
                                                            strokeWidth="2"
                                                        />
                                                    );
                                                })}

                                                {/* Label X & Area Hover Interaktif */}
                                                {periods.map((p, idx) => {
                                                    const cx = xAt(idx);
                                                    const slotW = n === 1 ? plotW : plotW / (n - 1);
                                                    const showTick = idx % labelStep === 0 || idx === n - 1;
                                                    const isHovered = hoverIdx === idx;
                                                    return (
                                                        <g key={p.period}>
                                                            {isHovered && (
                                                                <line
                                                                    x1={cx}
                                                                    y1={padTop}
                                                                    x2={cx}
                                                                    y2={padTop + plotH}
                                                                    stroke="var(--pcm-primary)"
                                                                    strokeWidth="1"
                                                                    strokeDasharray="3 3"
                                                                />
                                                            )}
                                                            {showTick && (
                                                                <>
                                                                    <text x={cx} y={padTop + plotH + 18} textAnchor="middle" fontSize="10.5" fontWeight={p.isCurrent ? '700' : '600'} fill={p.isCurrent ? 'var(--pcm-primary)' : 'var(--pcm-ink)'}>
                                                                        {p.period}
                                                                    </text>
                                                                    <text x={cx} y={padTop + plotH + 32} textAnchor="middle" fontSize="9.5" fill="var(--pcm-muted)" fontFamily="monospace">
                                                                        {p.shortDate}
                                                                    </text>
                                                                </>
                                                            )}
                                                            <rect
                                                                x={cx - slotW / 2}
                                                                y={padTop}
                                                                width={slotW}
                                                                height={plotH + padBottom}
                                                                fill="transparent"
                                                                style={{ cursor: 'pointer' }}
                                                                onMouseEnter={() => setHoverIdx(idx)}
                                                                onMouseLeave={() => setHoverIdx(null)}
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
                    )}

                    {/* Tabel Rincian Mingguan (Desain .pcm-table seragam) */}
                    {curveModel && (
                        <section className="pcm-card mb-0">
                            <div className="pcm-card__head">
                                <div>
                                    <h2 className="pcm-card__title">Rincian Mingguan Plan vs Actual</h2>
                                    <small className="pcm-card__sub">
                                        {curveModel.totalPeriods} periode mingguan · klik atau arahkan mouse pada grafik untuk sorotan cepat.
                                    </small>
                                </div>
                            </div>
                            <div className="pcm-card__body pcm-card__body--flush">
                                <div className="table-responsive">
                                    <table className="table pcm-table align-middle mb-0">
                                        <thead>
                                            <tr>
                                                <th className="ps-3" style={{ width: 90 }}>Periode</th>
                                                <th style={{ width: 170 }}>Rentang Minggu</th>
                                                <th className="text-end" style={{ width: 120 }}>Plan ({curveModel.unit})</th>
                                                <th className="text-end" style={{ width: 120 }}>Actual ({curveModel.unit})</th>
                                                <th style={{ minWidth: 160 }}>Perbandingan</th>
                                                <th className="text-end" style={{ width: 110 }}>Varians</th>
                                                {curveMode !== 'milestone' && (
                                                    <th className="text-end" style={{ width: 190 }}>Output Minggu Ini</th>
                                                )}
                                                <th className="text-center pe-3" style={{ width: 110 }}>Status</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {curveModel.periods.map((p) => {
                                                const isPassed = p.actualVal !== null;
                                                const isBehind = p.variance !== null && p.variance < 0;
                                                const isAhead = p.variance !== null && p.variance > 0;
                                                const pctPlan = curveModel.maxY > 0 ? Math.min(100, (p.planVal / curveModel.maxY) * 100) : 0;
                                                const pctActual = isPassed && curveModel.maxY > 0 ? Math.min(100, (p.actualVal / curveModel.maxY) * 100) : 0;
                                                return (
                                                    <tr
                                                        key={p.period}
                                                        style={p.isCurrent ? { backgroundColor: 'var(--pcm-primary-soft)' } : undefined}
                                                    >
                                                        <td className="ps-3 pcm-code fw-bold text-dark">
                                                            {p.period}
                                                            {p.isCurrent && <span className="ms-1 text-primary">*</span>}
                                                        </td>
                                                        <td className="pcm-cell-sub pcm-code">
                                                            {formatDateId(p.date)} – {formatDateId(p.endDate)}
                                                        </td>
                                                        <td className="text-end pcm-code">
                                                            {fmt(p.planVal, 1)}{curveModel.unit}
                                                        </td>
                                                        <td className="text-end pcm-code fw-bold" style={{ color: 'var(--pcm-primary)' }}>
                                                            {isPassed ? `${fmt(p.actualVal, 1)}${curveModel.unit}` : '-'}
                                                        </td>
                                                        <td>
                                                            <div className="position-relative" style={{ height: 10, backgroundColor: 'var(--pcm-line-soft)', borderRadius: 6 }}>
                                                                <div
                                                                    style={{
                                                                        position: 'absolute',
                                                                        left: 0,
                                                                        top: 0,
                                                                        height: '100%',
                                                                        width: `${pctPlan}%`,
                                                                        backgroundColor: 'var(--pcm-primary-line)',
                                                                        opacity: 0.55,
                                                                        borderRadius: 6,
                                                                    }}
                                                                    title={`Plan: ${fmt(p.planVal, 1)}${curveModel.unit}`}
                                                                />
                                                                {isPassed && (
                                                                    <div
                                                                        style={{
                                                                            position: 'absolute',
                                                                            left: 0,
                                                                            top: 2,
                                                                            height: 6,
                                                                            width: `${pctActual}%`,
                                                                            backgroundColor: isBehind ? 'var(--pcm-danger)' : 'var(--pcm-primary)',
                                                                            borderRadius: 4,
                                                                        }}
                                                                        title={`Actual: ${fmt(p.actualVal, 1)}${curveModel.unit}`}
                                                                    />
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td className="text-end pcm-code fw-bold">
                                                            {p.variance !== null ? (
                                                                <span className={isBehind ? 'text-danger' : 'text-success'}>
                                                                    {p.variance > 0 ? '+' : ''}{fmt(p.variance, 1)}{curveModel.unit}
                                                                </span>
                                                            ) : '-'}
                                                        </td>
                                                        {curveMode !== 'milestone' && (
                                                            <td className="text-end pcm-cell-sub pcm-code">
                                                                {isPassed
                                                                    ? `${p.periodFitup} fit · ${p.periodWelded} las · ${p.periodQc} QC`
                                                                    : '-'}
                                                            </td>
                                                        )}
                                                        <td className="text-center pe-3">
                                                            {isPassed ? (
                                                                <span className={`pcm-chip ${isBehind ? 'pcm-chip--danger' : (isAhead ? 'pcm-chip--success' : 'pcm-chip--primary')}`}>
                                                                    {isBehind ? 'Behind' : (isAhead ? 'Ahead' : 'On Track')}
                                                                </span>
                                                            ) : (
                                                                <span className="pcm-chip pcm-chip--neutral">Planned</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </section>
                    )}
                </div>
            )}
        </div>
    );
}
export default SCurveSection;
