import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api, notify } from '../../api';
import { localDate } from '../../dates';
import { defaultProjectId, isProjectLocked, scopeRows, useProjectFilter } from './projectScope';
import { PcmSelect } from '../SearchSelect';
import { JOINT_TYPES } from './DrawingJointSheet';
import { naturalCompare } from './materialCascade';

const tabButtonStyle = (active) => ({
    background: active ? '#1e40af' : '#ffffff',
    color: active ? '#ffffff' : '#1e40af',
    border: '1px solid #1e40af',
    fontWeight: 600,
    borderRadius: 6,
    padding: '0.45rem 0.9rem',
    fontSize: '0.875rem',
    lineHeight: 1.3,
    cursor: 'pointer',
});

const fmtDi = (val) => Number(val || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

const JOINT_TYPE_LABELS = Object.fromEntries(JOINT_TYPES);

const formatJointTypeLabel = (code) => {
    const clean = String(code || '').trim();
    if (!clean) return 'Lainnya';
    return JOINT_TYPE_LABELS[clean.toUpperCase()] || clean;
};

const formatSheetRatio = (drawing, rawSheet = '') => {
    const sheetText = String(drawing?.sheet || rawSheet || '').trim();
    const total = drawing?.sheet_total
        || (sheetText.match(/of\s+(\d+)/i)?.[1] ?? '')
        || '1';
    const current = drawing?.sheet_num
        || (sheetText.match(/(?:sheet\s*)?(\d+)/i)?.[1] ?? '1');
    return `${current} of ${total}`;
};

const inferMaterialGroup = (rawSpec, materialStandards = []) => {
    const spec = String(rawSpec || '').trim();
    if (!spec) return '';
    const specLower = spec.toLowerCase();
    const matched = (materialStandards || []).find((std) => {
        const group = String(std?.material_group || '').trim();
        if (!group) return false;
        const stdSpec = String(std?.specification || '').trim().toLowerCase();
        const stdCode = String(std?.code || '').trim().toLowerCase();
        return (stdSpec.length >= 3 && (specLower.includes(stdSpec) || stdSpec.includes(specLower)))
            || (stdCode.length >= 2 && specLower === stdCode);
    });
    if (matched) return String(matched.material_group).trim();
    if (/A\s*790|A\s*815|UNS\s*S318|UNS\s*S322|DUPLEX/i.test(spec)) return 'Duplex';
    if (/A\s*312|A\s*182\s*F?3|A\s*403\s*WP3|SS\s*304|SS\s*316|TP\s*304|TP\s*316|CF8|STAINLESS/i.test(spec)) return 'Stainless Steel';
    if (/A\s*335|A\s*182\s*F(11|22|5|9|91)|ALLOY/i.test(spec)) return 'Alloy Steel';
    if (/A\s*106|A\s*105|A\s*216|\bWCB\b|A\s*234\s*WPB|A\s*53\b|API\s*5L|A\s*333|A\s*350\s*LF|A\s*420\s*WPL|CARBON/i.test(spec)) return 'Carbon Steel';
    if (/PVC|CPVC|HDPE|PP\b|PE100|FRP|GRE/i.test(spec)) return 'Non-Metallic';
    return spec;
};

const resolveMaterialLabel = (row, drawing = null, materialStandards = []) => {
    const a = String(row?.mat_a_group || '').trim() || inferMaterialGroup(row?.mat_a_spec, materialStandards);
    const b = String(row?.mat_b_group || '').trim() || inferMaterialGroup(row?.mat_b_spec, materialStandards);
    if (a && b && a.toLowerCase() !== b.toLowerCase()) return `${a} / ${b}`;
    const resolved = a || b || inferMaterialGroup(drawing?.material_spec || row?.drawing?.material_spec, materialStandards);
    return resolved || 'Belum ditentukan';
};

const jointIdentityKey = (drawingId, drawingNo, spoolNo, jointNo) => {
    const ref = drawingId ? `id:${drawingId}` : `no:${String(drawingNo || '').trim().toUpperCase()}`;
    const spool = String(spoolNo || '').trim().toUpperCase();
    const match = String(jointNo || '').match(/(\d+)\s*([A-Za-z]{1,8})?/);
    const ident = match
        ? `${parseInt(match[1], 10)}:${String(match[2] || '').toUpperCase()}`
        : String(jointNo || '').trim().toUpperCase();
    return `${ref}|${spool}|${ident}`;
};

export function aggregateBoqByIso(maps = [], drawingById = new Map(), materialStandards = []) {
    const groups = new Map();
    (maps || []).forEach((m, idx) => {
        const drawing = m.drawing_id ? drawingById.get(String(m.drawing_id)) : m.drawing;
        const drawingNo = String(drawing?.drawing_no || m.iso_drawing_no || '-').trim();
        const sheet = formatSheetRatio(drawing, m.sheet);
        const material = resolveMaterialLabel(m, drawing, materialStandards);
        const jointType = String(m.joint_type || '').trim() || '-';
        const spoolNo = String(m.spool_no || '').trim();
        const jointNo = String(m.joint_no || '').trim() || '-';
        const di = parseFloat(m.dia_inch) || 0;
        const isoGroupKey = `${m.drawing_id ? `id:${m.drawing_id}` : `no:${drawingNo.toLowerCase()}`}|${sheet.toLowerCase()}`;
        const key = [isoGroupKey, material.toLowerCase(), jointType.toLowerCase()].join('|');

        if (!groups.has(key)) {
            groups.set(key, {
                key,
                isoGroupKey,
                drawing_id: m.drawing_id || drawing?.id || null,
                drawing_no: drawingNo,
                sheet,
                line_no: String(drawing?.line_no || m.line_no || '').trim(),
                material,
                joint_type: jointType,
                joints: [],
                total_di: 0,
                joints_count: 0,
            });
        }
        const g = groups.get(key);
        g.total_di += di;
        g.joints_count += 1;
        g.joints.push({
            key: String(m.id || `${key}|${spoolNo}|${jointNo}|${idx}`),
            spool_no: spoolNo,
            joint_no: jointNo,
            dia_inch: Math.round(di * 100) / 100,
            location: String(m.location || '').trim(),
        });
    });

    return Array.from(groups.values())
        .map((row) => ({
            ...row,
            total_di: Math.round(row.total_di * 100) / 100,
            joints: [...row.joints].sort((a, b) => (
                naturalCompare(a.spool_no, b.spool_no)
                || naturalCompare(a.joint_no, b.joint_no)
            )),
        }))
        .sort((a, b) => (
            naturalCompare(a.drawing_no, b.drawing_no)
            || naturalCompare(a.sheet, b.sheet)
            || ((a.joint_type === '-' ? 1 : 0) - (b.joint_type === '-' ? 1 : 0))
            || naturalCompare(a.joint_type, b.joint_type)
            || naturalCompare(a.material, b.material)
        ));
}

export function aggregateBoqByWeldType(maps = []) {
    const groups = new Map();
    maps.forEach((m) => {
        const code = String(m.joint_type || '').trim() || 'Lainnya';
        const key = code.toUpperCase();
        if (!groups.has(key)) {
            groups.set(key, {
                key,
                joint_type: code,
                label: formatJointTypeLabel(code),
                joints_count: 0,
                shop_di: 0,
                field_di: 0,
                total_di: 0,
            });
        }
        const g = groups.get(key);
        const di = parseFloat(m.dia_inch) || 0;
        g.joints_count += 1;
        g.total_di += di;
        if (String(m.location || '').toLowerCase() === 'field') g.field_di += di;
        else g.shop_di += di;
    });

    return Array.from(groups.values())
        .map((row) => ({
            ...row,
            shop_di: Math.round(row.shop_di * 100) / 100,
            field_di: Math.round(row.field_di * 100) / 100,
            total_di: Math.round(row.total_di * 100) / 100,
        }))
        .sort((a, b) => (b.total_di - a.total_di) || naturalCompare(a.joint_type, b.joint_type));
}

export function BoqSection({ projects = [], drawings = [], activeProjectId = '' }) {
    const [maps, setMaps] = useState([]);
    const [isoReportDrawings, setIsoReportDrawings] = useState([]);
    const [materialStandards, setMaterialStandards] = useState([]);
    const [loading, setLoading] = useState(false);
    const [view, setView] = useState('iso'); // 'iso' | 'weld'
    const [search, setSearch] = useState('');
    const [filterProject, setFilterProject] = useProjectFilter(activeProjectId);
    const [filterDrawing, setFilterDrawing] = useState('ALL');
    const [filterMaterial, setFilterMaterial] = useState('ALL');
    const [filterJointType, setFilterJointType] = useState('ALL');
    const [filterLocation, setFilterLocation] = useState('ALL');

    const effectiveProjectId = isProjectLocked(activeProjectId)
        ? activeProjectId
        : (filterProject && filterProject !== 'ALL' ? filterProject : '');

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (effectiveProjectId) {
                params.append('project_id', effectiveProjectId);
            }
            const wmUrl = params.toString() ? `/welding-maps?${params.toString()}` : '/welding-maps';
            const [wmRes, stdRes, isoRes] = await Promise.all([
                api.get(wmUrl),
                api.get('/material-standards').catch(() => []),
                effectiveProjectId
                    ? api.get(`/projects/${effectiveProjectId}/iso-report`).catch(() => null)
                    : Promise.resolve(null),
            ]);
            setMaps(Array.isArray(wmRes) ? wmRes : []);
            setMaterialStandards(Array.isArray(stdRes) ? stdRes : []);
            setIsoReportDrawings(Array.isArray(isoRes?.drawings) ? isoRes.drawings : []);
        } catch (err) {
            notify(err.message || 'Gagal memuat data BOQ Engineering.');
        } finally {
            setLoading(false);
        }
    }, [effectiveProjectId]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        setFilterDrawing('ALL');
        setFilterMaterial('ALL');
        setFilterJointType('ALL');
        setFilterLocation('ALL');
    }, [activeProjectId]);

    const drawingById = useMemo(() => {
        const map = new Map();
        (drawings || []).forEach((d) => {
            if (d?.id) map.set(String(d.id), d);
        });
        return map;
    }, [drawings]);

    const mergedJointRows = useMemo(() => {
        const rows = [];
        const seenKeys = new Set();

        (maps || []).forEach((m) => {
            rows.push(m);
            const drawing = m.drawing_id ? drawingById.get(String(m.drawing_id)) : m.drawing;
            const drawingNo = drawing?.drawing_no || m.iso_drawing_no;
            seenKeys.add(jointIdentityKey(m.drawing_id, drawingNo, m.spool_no, m.joint_no));
            if (m.drawing_id && drawingNo) {
                seenKeys.add(jointIdentityKey(null, drawingNo, m.spool_no, m.joint_no));
            }
        });

        (isoReportDrawings || []).forEach((d) => {
            const drawingObj = drawingById.get(String(d.id)) || {
                id: d.id,
                drawing_no: d.drawing_no,
                sheet: d.sheet,
                line_no: d.line_no,
                drawing_type: 'ISOMETRIC',
            };
            (d.joints || []).forEach((j, idx) => {
                const drawId = j.drawing_id || d.id;
                const keyById = jointIdentityKey(drawId, d.drawing_no, j.spool_no, j.joint_no);
                const keyByNo = jointIdentityKey(null, d.drawing_no, j.spool_no, j.joint_no);
                if (seenKeys.has(keyById) || seenKeys.has(keyByNo)) return;
                seenKeys.add(keyById);
                rows.push({
                    id: `iso-${d.id}-${j.joint_id || idx}`,
                    project_id: effectiveProjectId || drawingObj.project_id,
                    drawing_id: drawId,
                    iso_drawing_no: d.drawing_no,
                    sheet: d.sheet,
                    line_no: d.line_no,
                    spool_no: j.spool_no,
                    joint_no: j.joint_no,
                    location: j.location || 'Shop',
                    joint_type: j.joint_type || '-',
                    dia_inch: j.dia_inch,
                    mat_a_spec: j.mat_a_spec || '',
                    mat_b_spec: j.mat_b_spec || '',
                    mat_a_item: j.mat_a_item || '',
                    mat_b_item: j.mat_b_item || '',
                    mat_a_group: '',
                    mat_b_group: '',
                    drawing: drawingObj,
                });
            });
        });

        return rows;
    }, [maps, isoReportDrawings, drawingById, effectiveProjectId]);

    const scopedMaps = useMemo(() => {
        const byProj = scopeRows(mergedJointRows, activeProjectId, filterProject);
        return byProj.filter((m) => {
            const drawing = m.drawing_id ? drawingById.get(String(m.drawing_id)) : m.drawing;
            return !drawing?.drawing_type || drawing.drawing_type === 'ISOMETRIC';
        });
    }, [mergedJointRows, activeProjectId, filterProject, drawingById]);

    const boqIsoRows = useMemo(
        () => aggregateBoqByIso(scopedMaps, drawingById, materialStandards),
        [scopedMaps, drawingById, materialStandards]
    );

    const weldBaseMaps = useMemo(() => scopedMaps.filter((m) => {
        const drawing = m.drawing_id ? drawingById.get(String(m.drawing_id)) : m.drawing;
        const mat = resolveMaterialLabel(m, drawing, materialStandards);
        const loc = String(m.location || '').trim();
        return (filterMaterial === 'ALL' || mat === filterMaterial)
            && (filterLocation === 'ALL' || loc.toLowerCase() === filterLocation.toLowerCase());
    }), [scopedMaps, drawingById, materialStandards, filterMaterial, filterLocation]);

    const weldTypeRows = useMemo(
        () => aggregateBoqByWeldType(weldBaseMaps),
        [weldBaseMaps]
    );

    const allProjectWeldTypes = useMemo(
        () => aggregateBoqByWeldType(scopedMaps),
        [scopedMaps]
    );

    const isometricOptions = useMemo(() => {
        const seen = new Map();
        boqIsoRows.forEach((r) => {
            const key = r.drawing_id ? String(r.drawing_id) : r.drawing_no;
            if (!seen.has(key)) {
                seen.set(key, { value: key, label: `${r.drawing_no} (${r.sheet})` });
            }
        });
        return Array.from(seen.values()).sort((a, b) => naturalCompare(a.label, b.label));
    }, [boqIsoRows]);

    const materialOptions = useMemo(() => (
        Array.from(new Set(scopedMaps.map((m) => {
            const drawing = m.drawing_id ? drawingById.get(String(m.drawing_id)) : m.drawing;
            return resolveMaterialLabel(m, drawing, materialStandards);
        }).filter(Boolean))).sort(naturalCompare)
    ), [scopedMaps, drawingById, materialStandards]);

    const jointTypeOptions = useMemo(() => (
        Array.from(new Set(scopedMaps.map((m) => String(m.joint_type || '').trim() || '-').filter(Boolean))).sort(naturalCompare)
    ), [scopedMaps]);

    const filteredIsoRows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return boqIsoRows.filter((r) => {
            const rowDrawKey = r.drawing_id ? String(r.drawing_id) : r.drawing_no;
            const matchDrawing = filterDrawing === 'ALL' || rowDrawKey === filterDrawing;
            const matchMaterial = filterMaterial === 'ALL' || r.material === filterMaterial;
            const matchType = filterJointType === 'ALL' || r.joint_type === filterJointType;
            const matchSearch = !q
                || r.drawing_no.toLowerCase().includes(q)
                || r.sheet.toLowerCase().includes(q)
                || r.material.toLowerCase().includes(q)
                || r.joint_type.toLowerCase().includes(q)
                || r.line_no.toLowerCase().includes(q);
            return matchDrawing && matchMaterial && matchType && matchSearch;
        });
    }, [boqIsoRows, filterDrawing, filterMaterial, filterJointType, search]);

    const groupedIsoTableRows = useMemo(() => {
        const byIso = new Map();
        filteredIsoRows.forEach((r) => {
            if (!byIso.has(r.isoGroupKey)) {
                byIso.set(r.isoGroupKey, {
                    key: r.isoGroupKey,
                    drawing_id: r.drawing_id,
                    drawing_no: r.drawing_no,
                    sheet: r.sheet,
                    line_no: r.line_no,
                    entries: [],
                });
            }
            byIso.get(r.isoGroupKey).entries.push(r);
        });
        return Array.from(byIso.values());
    }, [filteredIsoRows]);

    const filteredWeldRows = useMemo(() => {
        const q = search.trim().toLowerCase();
        const grandDi = weldTypeRows.reduce((sum, r) => sum + r.total_di, 0);
        return weldTypeRows
            .filter((r) => !q || r.joint_type.toLowerCase().includes(q) || r.label.toLowerCase().includes(q))
            .map((r) => ({
                ...r,
                share_pct: grandDi > 0 ? Math.round((r.total_di / grandDi) * 1000) / 10 : 0,
            }));
    }, [weldTypeRows, search]);

    const summaryStats = useMemo(() => {
        const totalDi = scopedMaps.reduce((sum, m) => sum + (parseFloat(m.dia_inch) || 0), 0);
        const totalJoints = scopedMaps.length;
        const isoKeys = new Set(boqIsoRows.map((r) => (r.drawing_id ? String(r.drawing_id) : `${r.drawing_no}|${r.sheet}`)));
        return {
            totalDi: Math.round(totalDi * 100) / 100,
            totalJoints,
            totalIsos: isoKeys.size,
            weldTypesCount: allProjectWeldTypes.length,
        };
    }, [scopedMaps, boqIsoRows, allProjectWeldTypes]);

    const activeProjectObj = useMemo(() => {
        const targetId = isProjectLocked(activeProjectId) ? activeProjectId : filterProject;
        if (!targetId || targetId === 'ALL') return null;
        return projects.find((p) => String(p.id) === String(targetId)) || null;
    }, [projects, activeProjectId, filterProject]);

    const activeProjectLabel = activeProjectObj
        ? `${activeProjectObj.job_no ? `${activeProjectObj.job_no} · ` : ''}${activeProjectObj.name}`
        : 'Semua Project';

    const filteredIsoTotals = useMemo(() => ({
        joints: filteredIsoRows.reduce((s, r) => s + r.joints_count, 0),
        di: Math.round(filteredIsoRows.reduce((s, r) => s + r.total_di, 0) * 100) / 100,
    }), [filteredIsoRows]);

    const filteredIsoWeldTotals = useMemo(() => {
        const byWeld = new Map();
        filteredIsoRows.forEach((r) => {
            const code = String(r.joint_type || '').trim() || '-';
            const key = code.toUpperCase();
            if (!byWeld.has(key)) {
                byWeld.set(key, {
                    key,
                    joint_type: code,
                    total_di: 0,
                });
            }
            byWeld.get(key).total_di += Number(r.total_di) || 0;
        });
        return Array.from(byWeld.values())
            .map((w) => ({ ...w, total_di: Math.round(w.total_di * 100) / 100 }))
            .sort((a, b) => (
                ((a.joint_type === '-' ? 1 : 0) - (b.joint_type === '-' ? 1 : 0))
                || (b.total_di - a.total_di)
                || naturalCompare(a.joint_type, b.joint_type)
            ));
    }, [filteredIsoRows]);

    const filteredWeldTotals = useMemo(() => ({
        joints: filteredWeldRows.reduce((s, r) => s + r.joints_count, 0),
        shopDi: Math.round(filteredWeldRows.reduce((s, r) => s + r.shop_di, 0) * 100) / 100,
        fieldDi: Math.round(filteredWeldRows.reduce((s, r) => s + r.field_di, 0) * 100) / 100,
        totalDi: Math.round(filteredWeldRows.reduce((s, r) => s + r.total_di, 0) * 100) / 100,
    }), [filteredWeldRows]);

    const exportCsv = () => {
        const safeProj = String(activeProjectObj?.job_no || activeProjectObj?.name || 'PROJECT').replace(/[^A-Za-z0-9_-]+/g, '_');
        let headers;
        let rows;
        let filename;

        if (view === 'weld') {
            if (filteredWeldRows.length === 0) {
                alert('Belum ada data jenis weld untuk diekspor.');
                return;
            }
            headers = ['Jenis Weld', 'Kode', 'Jumlah Joint', 'Shop DI', 'Field DI', 'Total DI', 'Porsi (%)'];
            rows = filteredWeldRows.map((r) => [
                `"${r.label.replace(/"/g, '""')}"`,
                `"${r.joint_type}"`,
                r.joints_count,
                r.shop_di.toFixed(2),
                r.field_di.toFixed(2),
                r.total_di.toFixed(2),
                r.share_pct.toFixed(1),
            ]);
            filename = `BOQ_JENIS_WELD_${safeProj}_${localDate()}.csv`;
        } else {
            if (filteredIsoRows.length === 0) {
                alert('Belum ada data BOQ Isometric untuk diekspor.');
                return;
            }
            headers = ['Isometric', 'Sheet', 'Material', 'Jenis Joint', 'Total DI'];
            rows = filteredIsoRows.map((r) => [
                `"${r.drawing_no.replace(/"/g, '""')}"`,
                `"${r.sheet}"`,
                `"${r.material.replace(/"/g, '""')}"`,
                `"${r.joint_type}"`,
                r.total_di.toFixed(2),
            ]);
            filename = `BOQ_ISOMETRIC_${safeProj}_${localDate()}.csv`;
        }

        const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', filename);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const switchView = (nextView) => {
        setView(nextView);
        setSearch('');
        setFilterDrawing('ALL');
        setFilterJointType('ALL');
        setFilterLocation('ALL');
    };

    return (
        <div>
            {/* Header & Action Toolbar */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                <div>
                    <h2 className="h4 fw-bold text-dark mb-1">Bill of Quantities (BOQ) Engineering</h2>
                    <p className="pcm-cell-sub mb-0">
                        Rekapitulasi volume Dia-Inch (DI) per Isometric, Sheet, Material, Jenis Joint, dan total per jenis weld pada project aktif.
                    </p>
                </div>
                <div className="d-flex flex-wrap align-items-center gap-2">
                    <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5"
                        style={{ borderRadius: '6px' }}
                        onClick={exportCsv}
                    >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="7 10 12 15 17 10" />
                            <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        Ekspor BOQ (CSV)
                    </button>
                </div>
            </div>

            {/* Navigasi 2 Tab: BOQ per Isometric | Rekap Jenis Weld */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex flex-wrap align-items-center gap-2" role="tablist" aria-label="Tampilan Bill of Quantities">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'iso'}
                        style={tabButtonStyle(view === 'iso')}
                        onClick={() => switchView('iso')}
                    >
                        BOQ per Isometric ({summaryStats.totalIsos})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'weld'}
                        style={tabButtonStyle(view === 'weld')}
                        onClick={() => switchView('weld')}
                    >
                        Rekap Jenis Weld ({allProjectWeldTypes.length})
                    </button>
                </div>
            </div>

            {/* Summary Metric Cards */}
            <div className="row g-3 mb-4">
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Volume DI</span>
                        <strong className="pcm-tile__value pcm-tile__value--primary">{fmtDi(summaryStats.totalDi)}</strong>
                        <span className="pcm-tile__unit">Dia-Inch</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Joints</span>
                        <strong className="pcm-tile__value text-success">{summaryStats.totalJoints}</strong>
                        <span className="pcm-tile__unit">joints</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Isometric</span>
                        <strong className="pcm-tile__value text-dark">{summaryStats.totalIsos}</strong>
                        <span className="pcm-tile__unit">drawings</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Jenis Weld</span>
                        <strong className="pcm-tile__value">{summaryStats.weldTypesCount}</strong>
                        <span className="pcm-tile__unit">weld types</span>
                    </div>
                </div>
            </div>

            {/* Filter Toolbar */}
            <div className="pcm-filter-bar">
                <div className="pcm-filter-search">
                    <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder={view === 'iso'
                            ? 'Cari isometric, sheet, material, atau jenis joint...'
                            : 'Cari jenis weld (BW, SW, FW, THD)...'}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                {!isProjectLocked(activeProjectId) && (
                    <PcmSelect
                        value={filterProject}
                        onChange={(e) => setFilterProject(e.target.value)}
                        style={{ width: 'auto' }}
                        ariaLabel="Filter Project"
                        searchable={false}
                    >
                        <option value="ALL">Semua Project</option>
                        {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.client ? `[${p.client}] ` : ''}{p.name} (JOB: {p.job_no || '-'})
                            </option>
                        ))}
                    </PcmSelect>
                )}
                {view === 'iso' && (
                    <PcmSelect
                        value={filterDrawing}
                        onChange={(e) => setFilterDrawing(e.target.value)}
                        style={{ width: 'auto', minWidth: 200 }}
                        ariaLabel="Filter Isometric"
                        searchable
                        menuWidth={320}
                    >
                        <option value="ALL">Semua Isometric</option>
                        {isometricOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                    </PcmSelect>
                )}
                <PcmSelect
                    value={filterMaterial}
                    onChange={(e) => setFilterMaterial(e.target.value)}
                    style={{ width: 'auto' }}
                    ariaLabel="Filter Material"
                    searchable={false}
                >
                    <option value="ALL">Material</option>
                    {materialOptions.map((mat) => (
                        <option key={mat} value={mat}>{mat}</option>
                    ))}
                </PcmSelect>
                {view === 'iso' ? (
                    <PcmSelect
                        value={filterJointType}
                        onChange={(e) => setFilterJointType(e.target.value)}
                        style={{ width: 'auto' }}
                        ariaLabel="Filter Jenis Joint"
                        searchable={false}
                    >
                        <option value="ALL">Jenis Joint</option>
                        {jointTypeOptions.map((jt) => (
                            <option key={jt} value={jt}>{jt}</option>
                        ))}
                    </PcmSelect>
                ) : (
                    <PcmSelect
                        value={filterLocation}
                        onChange={(e) => setFilterLocation(e.target.value)}
                        style={{ width: 'auto' }}
                        ariaLabel="Filter Lokasi"
                        searchable={false}
                    >
                        <option value="ALL">Semua Lokasi</option>
                        <option value="Shop">Shop</option>
                        <option value="Field">Field</option>
                    </PcmSelect>
                )}
            </div>

            {/* Table */}
            {view === 'iso' ? (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom bg-light" style={{ fontSize: '0.9375rem' }}>
                        <div className="text-muted">
                            Project:{' '}
                            <span className="pcm-code fw-bold text-dark">{activeProjectLabel}</span>
                            {' · Rekap BOQ per Isometric Drawing'}
                        </div>
                        <span className="text-muted fw-semibold">
                            {groupedIsoTableRows.length} isometric · <strong className="text-dark">{fmtDi(filteredIsoTotals.di)} DI</strong>
                        </span>
                    </div>
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: '760px', fontSize: '0.975rem', tableLayout: 'fixed' }}>
                            <colgroup>
                                <col style={{ width: '27%' }} />
                                <col style={{ width: '13%' }} />
                                <col style={{ width: '26%' }} />
                                <col style={{ width: '16%' }} />
                                <col style={{ width: '18%' }} />
                            </colgroup>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Isometric</span></th>
                                    <th className="py-3 text-center"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Sheet</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Material</span></th>
                                    <th className="py-3 text-center"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Jenis Joint</span></th>
                                    <th className="py-3 pe-3 text-end"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Total DI</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={5} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Memuat data BOQ Engineering...
                                        </td>
                                    </tr>
                                ) : groupedIsoTableRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Belum ada data joint Isometric pada project ini.
                                        </td>
                                    </tr>
                                ) : (
                                    groupedIsoTableRows.map((row) => (
                                        <tr key={row.key}>
                                            <td className="ps-3 py-2 align-middle">
                                                <div className="fw-semibold text-dark pcm-code" style={{ fontSize: '1rem' }}>
                                                    {row.drawing_no}
                                                </div>
                                                {row.line_no && (
                                                    <div className="text-muted" style={{ fontSize: '0.85rem' }}>{row.line_no}</div>
                                                )}
                                            </td>
                                            <td className="text-center font-monospace text-dark text-nowrap align-middle" style={{ fontSize: '0.975rem' }}>
                                                {row.sheet}
                                            </td>
                                            <td colSpan={3} className="p-0 align-middle" style={{ borderRight: 'none' }}>
                                                <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse' }}>
                                                    <colgroup>
                                                        <col style={{ width: '43.3333%' }} />
                                                        <col style={{ width: '26.6667%' }} />
                                                        <col style={{ width: '30%' }} />
                                                    </colgroup>
                                                    <tbody>
                                                        {row.entries.map((entry, idx) => {
                                                            const bottomBorder = idx < row.entries.length - 1 ? '1px dashed #e2e8f0' : 'none';
                                                            return (
                                                                <tr key={entry.key} style={{ background: 'transparent' }}>
                                                                    <td
                                                                        style={{
                                                                            padding: '0.625rem 0.75rem',
                                                                            borderRight: '1px solid #dbeafe',
                                                                            borderBottom: bottomBorder,
                                                                            fontSize: '0.975rem',
                                                                            fontWeight: 600,
                                                                            color: '#0f172a',
                                                                        }}
                                                                    >
                                                                        {entry.material}
                                                                    </td>
                                                                    <td
                                                                        className="text-center font-monospace fw-bold text-dark text-nowrap"
                                                                        style={{
                                                                            padding: '0.625rem 0.75rem',
                                                                            borderRight: '1px solid #dbeafe',
                                                                            borderBottom: bottomBorder,
                                                                            fontSize: '0.975rem',
                                                                        }}
                                                                    >
                                                                        {entry.joint_type}
                                                                    </td>
                                                                    <td
                                                                        className="text-end fw-bold text-dark pcm-code text-nowrap"
                                                                        style={{
                                                                            padding: '0.625rem 1rem 0.625rem 0.75rem',
                                                                            borderRight: 'none',
                                                                            borderBottom: bottomBorder,
                                                                            fontSize: '1rem',
                                                                        }}
                                                                    >
                                                                        {fmtDi(entry.total_di)} DI
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                            {!loading && groupedIsoTableRows.length > 0 && (
                                <tfoot>
                                    {filteredIsoWeldTotals.map((w) => (
                                        <tr key={w.key} className="bg-light">
                                            <td className="pe-3 py-2 text-end text-muted fw-semibold" colSpan={4} style={{ fontSize: '0.975rem' }}>
                                                TOTAL {w.joint_type === '-' ? 'LAINNYA' : w.joint_type} :
                                            </td>
                                            <td className="py-2 pe-3 text-end pcm-code fw-bold text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                {fmtDi(w.total_di)} DI
                                            </td>
                                        </tr>
                                    ))}
                                    <tr className="bg-light fw-bold" style={{ borderTop: '2px solid #cbd5e1' }}>
                                        <td className="pe-3 py-3 text-end text-dark" colSpan={4} style={{ fontSize: '1.05rem' }}>
                                            TOTAL :
                                        </td>
                                        <td className="py-3 pe-3 text-end pcm-code text-primary text-nowrap" style={{ fontSize: '1.05rem' }}>
                                            {fmtDi(filteredIsoTotals.di)} DI
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </div>
            ) : (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom bg-light" style={{ fontSize: '0.9375rem' }}>
                        <div className="text-muted">
                            Project:{' '}
                            <span className="pcm-code fw-bold text-dark">{activeProjectLabel}</span>
                            {' · Rekap total Dia-Inch per Jenis Weld'}
                        </div>
                        <span className="text-muted fw-semibold">
                            {filteredWeldRows.length} jenis weld · <strong className="text-dark">{fmtDi(filteredWeldTotals.totalDi)} DI</strong>
                        </span>
                    </div>
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: '760px', fontSize: '0.975rem' }}>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3" style={{ width: '28%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Jenis Weld</span></th>
                                    <th className="py-3 text-center" style={{ width: '14%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Jumlah Joint</span></th>
                                    <th className="py-3 text-end pe-3" style={{ width: '16%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Shop DI</span></th>
                                    <th className="py-3 text-end pe-3" style={{ width: '16%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Field DI</span></th>
                                    <th className="py-3 text-end pe-3" style={{ width: '16%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Total DI</span></th>
                                    <th className="py-3 text-center" style={{ width: '10%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Porsi</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={6} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Memuat rekap jenis weld...
                                        </td>
                                    </tr>
                                ) : filteredWeldRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Belum ada data jenis weld pada project ini.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredWeldRows.map((row) => (
                                        <tr key={row.key}>
                                            <td className="ps-3 py-2">
                                                <div className="fw-semibold text-dark" style={{ fontSize: '1rem' }}>
                                                    {row.label}
                                                </div>
                                            </td>
                                            <td className="text-center font-monospace fw-bold text-dark text-nowrap" style={{ fontSize: '1rem' }}>
                                                {row.joints_count}
                                            </td>
                                            <td className="text-end pe-3 pcm-code text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                {fmtDi(row.shop_di)} DI
                                            </td>
                                            <td className="text-end pe-3 pcm-code text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                {fmtDi(row.field_di)} DI
                                            </td>
                                            <td className="text-end pe-3">
                                                <div className="fw-bold text-dark pcm-code text-nowrap" style={{ fontSize: '1rem' }}>
                                                    {fmtDi(row.total_di)} DI
                                                </div>
                                            </td>
                                            <td className="text-center pcm-code text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                {row.share_pct.toFixed(1)}%
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                            {!loading && filteredWeldRows.length > 0 && (
                                <tfoot>
                                    <tr className="bg-light fw-bold" style={{ fontSize: '1.025rem' }}>
                                        <td className="pe-3 py-3 text-end text-dark">TOTAL :</td>
                                        <td className="py-3 text-center font-monospace text-dark">{filteredWeldTotals.joints}</td>
                                        <td className="py-3 pe-3 text-end pcm-code text-dark text-nowrap">{fmtDi(filteredWeldTotals.shopDi)} DI</td>
                                        <td className="py-3 pe-3 text-end pcm-code text-dark text-nowrap">{fmtDi(filteredWeldTotals.fieldDi)} DI</td>
                                        <td className="py-3 pe-3 text-end pcm-code text-primary text-nowrap">{fmtDi(filteredWeldTotals.totalDi)} DI</td>
                                        <td className="py-3 text-center pcm-code text-dark">100.0%</td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
