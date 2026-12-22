import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { ProjectPageHead } from '../ui/PageLayout';
import { TablePagination } from '../qaqc/QcLayout';
import { naturalCompare } from './materialCascade';
import {
    TDI_RULES_REFERENCE,
    calculateMaterialTdi,
    sizeSortValue,
    summarizeDiByDrawingAndSize,
} from './tdiCalculator';

const fmtDi = (val) => Number(val || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
});

const fmtQty = (val) => Number(val || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
});

const SIZE_COLORS = ['#1e40af', '#0284c7', '#0d9488', '#4f46e5', '#64748b'];

export function WeldingMapSection({ user, projects = [], drawings = [], activeProjectId, onOpenDrawing }) {
    const [maps, setMaps] = useState([]);
    const [boms, setBoms] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [search, setSearch] = useState('');
    const [drawing, setDrawing] = useState('');
    const [location, setLocation] = useState('');
    const [sortBy, setSortBy] = useState('iso'); // 'iso' | 'size_asc' | 'size_desc'
    const [summaryTab, setSummaryTab] = useState('iso'); // 'iso' | 'specs'
    const [showOnlyWeldedSpecs, setShowOnlyWeldedSpecs] = useState(false);
    const [showRulesDrawer, setShowRulesDrawer] = useState(false);
    const [page, setPage] = useState(1);

    const project = projects.find((p) => String(p.id) === String(activeProjectId));
    const projectDrawings = useMemo(
        () => drawings.filter((d) => String(d.project_id) === String(activeProjectId)),
        [drawings, activeProjectId]
    );

    useEffect(() => {
        let live = true;
        setLoading(true);
        setError('');
        setSearch('');
        setDrawing('');
        setLocation('');
        setSortBy('iso');
        setPage(1);

        const loadMaps = api.get(`/welding-maps?project_id=${activeProjectId}`);
        const loadBoms = can(user, 'bom.view') || can(user, 'drawing.view')
            ? api.get(`/bill-of-materials?project_id=${activeProjectId}`).catch(() => [])
            : Promise.resolve([]);

        Promise.all([loadMaps, loadBoms])
            .then(([mapRows, bomRows]) => {
                if (!live) return;
                setMaps(Array.isArray(mapRows) ? mapRows : []);
                setBoms(Array.isArray(bomRows) ? bomRows : []);
            })
            .catch((e) => {
                if (live) setError(e.message);
            })
            .finally(() => {
                if (live) setLoading(false);
            });

        return () => { live = false; };
    }, [activeProjectId, user]);

    const filtered = useMemo(() => {
        const term = search.trim().toLowerCase();
        return maps.filter((m) => (
            (!drawing || String(m.drawing_id) === drawing)
            && (!location || m.location === location)
            && (!term || [m.iso_drawing_no, m.joint_no, m.line_no, m.spool_no, m.size, m.mat_a_spec, m.mat_b_spec]
                .some((v) => String(v || '').toLowerCase().includes(term)))
        ));
    }, [maps, drawing, location, search]);

    const sorted = useMemo(() => {
        const list = [...filtered];
        const byIsoOrder = (a, b) => (
            naturalCompare(a.iso_drawing_no || '', b.iso_drawing_no || '')
            || naturalCompare(a.sheet || '', b.sheet || '')
            || naturalCompare(a.spool_no || '', b.spool_no || '')
            || naturalCompare(a.joint_no || '', b.joint_no || '')
        );
        if (sortBy === 'size_asc' || sortBy === 'size_desc') {
            const dir = sortBy === 'size_desc' ? -1 : 1;
            return list.sort((a, b) => {
                const diff = sizeSortValue(a.size) - sizeSortValue(b.size);
                return (diff !== 0 ? diff * dir : 0) || byIsoOrder(a, b);
            });
        }
        return list.sort(byIsoOrder);
    }, [filtered, sortBy]);

    const isoSizeSummary = useMemo(() => summarizeDiByDrawingAndSize(filtered), [filtered]);
    const totalActualDi = useMemo(
        () => Math.round(filtered.reduce((n, m) => n + Number(m.dia_inch || 0), 0) * 100) / 100,
        [filtered]
    );
    const shopCount = useMemo(() => filtered.filter((m) => m.location === 'Shop').length, [filtered]);
    const fieldCount = useMemo(() => filtered.filter((m) => m.location === 'Field').length, [filtered]);

    const specsTdiSummary = useMemo(() => {
        const term = search.trim().toLowerCase();
        const scoped = boms.filter((b) => (
            (!drawing || String(b.drawing_id) === drawing)
            && (!term || [b.component_type, b.material_spec, b.size, b.rating_sch, b.class]
                .some((v) => String(v || '').toLowerCase().includes(term)))
        ));

        const grouped = new Map();
        scoped.forEach((b) => {
            const calc = calculateMaterialTdi({
                category: b.component_type,
                component_type: b.component_type || b.description,
                schedule: b.rating_sch,
                size: b.size,
                qty: b.qty,
            });
            const key = [
                b.component_type || '-',
                b.material_spec || '-',
                b.size || '-',
                b.rating_sch || '',
                b.class || '',
                b.unit || '',
            ].join('|');

            if (!grouped.has(key)) {
                grouped.set(key, {
                    key,
                    component_type: b.component_type || '-',
                    material_spec: b.material_spec || '-',
                    size: b.size || '-',
                    rating_sch: b.rating_sch || '',
                    material_class: b.class || '',
                    unit: b.unit || '',
                    formula: calc.formula,
                    unitDi: calc.unitDi,
                    qty: 0,
                    totalDi: 0,
                });
            }
            const g = grouped.get(key);
            g.qty += calc.qty;
            g.totalDi += calc.totalDi;
        });

        return Array.from(grouped.values())
            .map((g) => ({
                ...g,
                qty: Math.round(g.qty * 100) / 100,
                totalDi: Math.round(g.totalDi * 100) / 100,
            }))
            .sort((a, b) => (
                (b.totalDi - a.totalDi)
                || (sizeSortValue(a.size) - sizeSortValue(b.size))
                || naturalCompare(a.component_type, b.component_type)
                || naturalCompare(a.material_spec, b.material_spec)
            ));
    }, [boms, drawing, search]);

    const visibleSpecsTdi = useMemo(
        () => (showOnlyWeldedSpecs ? specsTdiSummary.filter((s) => s.totalDi > 0) : specsTdiSummary),
        [specsTdiSummary, showOnlyWeldedSpecs]
    );

    const totalSpecTdi = useMemo(
        () => Math.round(specsTdiSummary.reduce((n, r) => n + r.totalDi, 0) * 100) / 100,
        [specsTdiSummary]
    );

    const pages = Math.max(1, Math.ceil(sorted.length / 15));
    const safe = Math.min(page, pages);
    const visible = sorted.slice((safe - 1) * 15, safe * 15);

    const toggleSizeSort = () => {
        setSortBy((prev) => (prev === 'size_asc' ? 'size_desc' : prev === 'size_desc' ? 'iso' : 'size_asc'));
        setPage(1);
    };

    const sortIndicator = sortBy === 'size_asc' ? ' ▲' : sortBy === 'size_desc' ? ' ▼' : ' ↕';

    const download = async () => {
        setBusy(true);
        setError('');
        try {
            const q = new URLSearchParams();
            if (drawing) q.set('drawing_id', drawing);
            if (location) q.set('location', location);
            if (search) q.set('search', search);
            if (sortBy !== 'iso') q.set('sort', sortBy);
            await api.download(`/projects/${activeProjectId}/welding-map/excel?${q}`, 'Welding_Map.xlsx');
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <ProjectPageHead
                module="Engineering"
                section="Welding Map"
                project={project}
                note="Ringkasan Dia-Inch per Isometric/ukuran, estimasi TDI per specs material BOM, dan register sambungan las."
            />

            {/* KPI Strip */}
            <div className="row g-3 mb-3">
                <div className="col-6 col-lg-3">
                    <div className="pcm-card p-3 h-100">
                        <div className="pcm-cell-sub">Total Joint Terfilter</div>
                        <div className="fs-4 fw-bold mt-1" style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{sorted.length}</div>
                        <div className="pcm-cell-sub mt-1">Shop {shopCount} · Field {fieldCount}</div>
                    </div>
                </div>
                <div className="col-6 col-lg-3">
                    <div className="pcm-card p-3 h-100">
                        <div className="pcm-cell-sub">Isometric Tercakup</div>
                        <div className="fs-4 fw-bold mt-1" style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{isoSizeSummary.length}</div>
                        <div className="pcm-cell-sub mt-1">{drawing ? 'Filter 1 Isometric' : 'Semua Isometric'}</div>
                    </div>
                </div>
                <div className="col-6 col-lg-3">
                    <div className="pcm-card p-3 h-100">
                        <div className="pcm-cell-sub">Total DI Aktual (Joint)</div>
                        <div className="fs-4 fw-bold mt-1" style={{ color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>{fmtDi(totalActualDi)} DI</div>
                        <div className="pcm-cell-sub mt-1">Per titik las (anti double-count)</div>
                    </div>
                </div>
                <div className="col-6 col-lg-3">
                    <div className="pcm-card p-3 h-100">
                        <div className="pcm-cell-sub">Total DI Specs Material</div>
                        <div className="fs-4 fw-bold mt-1" style={{ color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>{fmtDi(totalSpecTdi)} DI</div>
                        <div className="pcm-cell-sub mt-1">{specsTdiSummary.length} grup spec BOM</div>
                    </div>
                </div>
            </div>

            {/* Filter Toolbar */}
            <div className="pcm-toolbar mb-3" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.625rem' }}>
                <div className="pcm-register-search" style={{ flex: '1 1 180px', minWidth: 160 }}>
                    <label className="form-label" htmlFor="wm-search">Cari joint, ISO, atau spec</label>
                    <input
                        id="wm-search"
                        className="form-control"
                        type="search"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 160 }}>
                    <label className="form-label" htmlFor="wm-iso">Isometric / Sheet</label>
                    <select
                        id="wm-iso"
                        className="form-select"
                        value={drawing}
                        onChange={(e) => { setDrawing(e.target.value); setPage(1); }}
                    >
                        <option value="">Semua Isometric</option>
                        {projectDrawings.map((d) => (
                            <option key={d.id} value={d.id}>{d.drawing_no} ({d.sheet || '-'})</option>
                        ))}
                    </select>
                </div>
                <div style={{ flex: '0 1 148px', minWidth: 145 }}>
                    <label className="form-label" htmlFor="wm-location">Lokasi</label>
                    <select
                        id="wm-location"
                        className="form-select"
                        value={location}
                        onChange={(e) => { setLocation(e.target.value); setPage(1); }}
                    >
                        <option value="">Semua lokasi</option>
                        <option>Shop</option>
                        <option>Field</option>
                    </select>
                </div>
                <div style={{ flex: '0 1 175px', minWidth: 160 }}>
                    <label className="form-label" htmlFor="wm-sort">Urutkan</label>
                    <select
                        id="wm-sort"
                        className="form-select"
                        value={sortBy}
                        onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                    >
                        <option value="iso">Sesuai Isometric</option>
                        <option value="size_asc">Ukuran (Kecil → Besar)</option>
                        <option value="size_desc">Ukuran (Besar → Kecil)</option>
                    </select>
                </div>
                <button
                    type="button"
                    className="btn btn-primary flex-shrink-0"
                    style={{ whiteSpace: 'nowrap' }}
                    disabled={busy || loading || !activeProjectId}
                    aria-busy={busy}
                    onClick={download}
                >
                    {busy ? 'Membuat Excel...' : 'Laporan Welding Map'}
                </button>
            </div>

            {error && <div role="alert" className="alert alert-danger">{error}</div>}

            {/* Panel Analitik Visual (Tanpa Tabel Ganda): Switch antara Per ISO/Ukuran & Per Specs Material */}
            <div className="pcm-card mb-3">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                    <div className="d-flex flex-wrap align-items-center gap-2" role="tablist" aria-label="Ringkasan Dia-Inch">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={summaryTab === 'iso'}
                            className={`btn btn-sm ${summaryTab === 'iso' ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => setSummaryTab('iso')}
                        >
                            DI per Isometric &amp; Ukuran ({isoSizeSummary.length})
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={summaryTab === 'specs'}
                            className={`btn btn-sm ${summaryTab === 'specs' ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => setSummaryTab('specs')}
                        >
                            DI per Specs Material ({specsTdiSummary.length} · {fmtDi(totalSpecTdi)} DI)
                        </button>
                    </div>
                    <div className="d-flex flex-wrap align-items-center gap-2">
                        {drawing && (
                            <button
                                type="button"
                                className="btn btn-outline-secondary btn-sm"
                                onClick={() => { setDrawing(''); setPage(1); }}
                            >
                                Tampilkan Semua ISO
                            </button>
                        )}
                        {summaryTab === 'specs' && (
                            <>
                                <button
                                    type="button"
                                    className={`btn btn-sm ${showOnlyWeldedSpecs ? 'btn-primary' : 'btn-outline-secondary'}`}
                                    onClick={() => setShowOnlyWeldedSpecs((v) => !v)}
                                >
                                    {showOnlyWeldedSpecs ? 'Semua Specs' : 'Hanya TDI > 0'}
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-outline-primary btn-sm"
                                    aria-expanded={showRulesDrawer}
                                    onClick={() => setShowRulesDrawer((v) => !v)}
                                >
                                    {showRulesDrawer ? 'Tutup Rumus' : 'Rumus TDI'}
                                </button>
                            </>
                        )}
                    </div>
                </div>

                {summaryTab === 'iso' ? (
                    <div className="p-3">
                        {loading ? (
                            <div className="pcm-cell-sub"><span role="status">Memuat ringkasan Isometric...</span></div>
                        ) : !isoSizeSummary.length ? (
                            <div className="pcm-cell-sub">Belum ada data joint pada filter aktif.</div>
                        ) : (
                            <div className="row g-2">
                                {isoSizeSummary.map((row) => {
                                    const isSelected = row.drawing_id && String(row.drawing_id) === drawing;
                                    return (
                                        <div key={row.key} className="col-12 col-md-6 col-xl-4">
                                            <div
                                                className="p-3 rounded-2 h-100 d-flex flex-column justify-content-between"
                                                style={{
                                                    border: isSelected ? '1.5px solid #1e40af' : '1px solid #e2e8f0',
                                                    background: isSelected ? '#f8fafc' : '#ffffff',
                                                }}
                                            >
                                                <div className="d-flex align-items-start justify-content-between gap-2 mb-2">
                                                    <div style={{ minWidth: 0 }}>
                                                        {row.drawing_id ? (
                                                            <button
                                                                type="button"
                                                                className="pcm-code fw-semibold text-start d-block text-truncate"
                                                                style={{ maxWidth: '100%', padding: 0, margin: 0, background: 'transparent', border: 0, color: '#1e40af', cursor: 'pointer' }}
                                                                onClick={() => {
                                                                    setDrawing(isSelected ? '' : String(row.drawing_id));
                                                                    setPage(1);
                                                                }}
                                                                title="Klik untuk filter tabel & specs per Isometric ini"
                                                            >
                                                                {row.iso_drawing_no}
                                                            </button>
                                                        ) : (
                                                            <span className="pcm-code fw-semibold d-block text-truncate">{row.iso_drawing_no}</span>
                                                        )}
                                                        <div className="pcm-cell-sub">{row.sheet} · {row.line_no}</div>
                                                    </div>
                                                    <div className="text-end flex-shrink-0">
                                                        <div className="fw-bold" style={{ color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>
                                                            {fmtDi(row.total_di)} DI
                                                        </div>
                                                        <div className="pcm-cell-sub">{row.total_joints} joint</div>
                                                    </div>
                                                </div>

                                                {/* Bar proporsional per ukuran */}
                                                <div>
                                                    <div className="d-flex overflow-hidden rounded-1 mb-2" style={{ height: 6, background: '#e2e8f0' }}>
                                                        {row.sizes.map((s, idx) => {
                                                            const pct = row.total_di > 0 ? Math.max(8, (s.total_di / row.total_di) * 100) : 0;
                                                            return (
                                                                <div
                                                                    key={s.size}
                                                                    style={{
                                                                        width: `${pct}%`,
                                                                        background: SIZE_COLORS[idx % SIZE_COLORS.length],
                                                                    }}
                                                                    title={`${s.size}: ${fmtDi(s.total_di)} DI (${s.joints} joint)`}
                                                                />
                                                            );
                                                        })}
                                                    </div>
                                                    <div className="d-flex flex-wrap gap-1">
                                                        {row.sizes.map((s, idx) => (
                                                            <span
                                                                key={s.size}
                                                                className="pcm-chip pcm-chip--neutral"
                                                                style={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.75rem' }}
                                                            >
                                                                <span
                                                                    className="d-inline-block rounded-circle me-1"
                                                                    style={{ width: 7, height: 7, background: SIZE_COLORS[idx % SIZE_COLORS.length] }}
                                                                    aria-hidden="true"
                                                                />
                                                                <strong>{s.size}</strong>: {fmtDi(s.total_di)} DI
                                                                <span className="ms-1 text-muted">({s.joints}j)</span>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="p-3">
                        {showRulesDrawer && (
                            <div className="p-3 mb-3 rounded-2" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                                <div className="fw-semibold small mb-2">Acuan Rumus TDI Ujung Las (Real Data)</div>
                                <div className="row g-2">
                                    {TDI_RULES_REFERENCE.map((rule) => (
                                        <div key={rule.category} className="col-12 col-md-6 col-xl-4">
                                            <div className="p-2 rounded-1 bg-white border h-100">
                                                <div className="d-flex align-items-center justify-content-between gap-2">
                                                    <span className="fw-medium small">{rule.category}</span>
                                                    <span className="pcm-code small fw-semibold" style={{ color: '#1e40af', whiteSpace: 'nowrap' }}>{rule.formula}</span>
                                                </div>
                                                <div className="pcm-cell-sub mt-1">{rule.note}</div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {loading ? (
                            <div className="pcm-cell-sub"><span role="status">Memuat specs material...</span></div>
                        ) : !visibleSpecsTdi.length ? (
                            <div className="pcm-cell-sub">Belum ada data BOM material pada filter aktif.</div>
                        ) : (
                            <div className="row g-2" style={{ maxHeight: 340, overflowY: 'auto' }}>
                                {visibleSpecsTdi.map((r) => {
                                    const sharePct = totalSpecTdi > 0 ? Math.min(100, (r.totalDi / totalSpecTdi) * 100) : 0;
                                    return (
                                        <div key={r.key} className="col-12 col-md-6 col-xl-4">
                                            <div className="p-3 rounded-2 bg-white border h-100 d-flex flex-column justify-content-between">
                                                <div className="d-flex align-items-start justify-content-between gap-2 mb-2">
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="fw-semibold text-truncate" title={r.component_type}>
                                                            {r.component_type}
                                                            {r.material_class ? <span className="ms-1 pcm-cell-sub fw-normal">({r.material_class})</span> : null}
                                                        </div>
                                                        <div className="pcm-cell-sub text-truncate" title={r.material_spec}>
                                                            {r.material_spec}{r.rating_sch ? ` · ${r.rating_sch}` : ''}
                                                        </div>
                                                    </div>
                                                    <div className="text-end flex-shrink-0">
                                                        <div className="fw-bold" style={{ color: r.totalDi > 0 ? '#1e40af' : '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                                                            {fmtDi(r.totalDi)} DI
                                                        </div>
                                                        <div className="pcm-cell-sub">{r.formula}</div>
                                                    </div>
                                                </div>
                                                <div>
                                                    <div className="rounded-1 overflow-hidden mb-2" style={{ height: 5, background: '#e2e8f0' }}>
                                                        <div style={{ width: `${sharePct}%`, height: '100%', background: '#1e40af' }} />
                                                    </div>
                                                    <div className="d-flex align-items-center justify-content-between pcm-cell-sub" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                        <span>Ukuran: <strong>{r.size}</strong></span>
                                                        <span>Qty: {r.qty > 0 ? `${fmtQty(r.qty)} ${r.unit}`.trim() : 'Belum diisi'}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* SATU-SATUNYA TABEL UTAMA — Total Dia-Inch rata kiri */}
            <div className="pcm-card">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                    <h3 className="h6 mb-0 fw-semibold">Daftar Joint Welding Map</h3>
                    <span className="pcm-cell-sub">Excel mengikuti filter dan urutan ukuran aktif</span>
                </div>
                <div className="table-responsive">
                    <table className="table pcm-table mb-0">
                        <thead>
                            <tr>
                                <th>Isometric / Sheet</th>
                                <th>Spool</th>
                                <th>Joint</th>
                                <th>Connection</th>
                                <th>
                                    <button
                                        type="button"
                                        className="d-inline-flex align-items-center gap-1"
                                        style={{
                                            padding: 0,
                                            background: 'transparent',
                                            border: 0,
                                            color: 'inherit',
                                            font: 'inherit',
                                            fontWeight: 'inherit',
                                            letterSpacing: 'inherit',
                                            textTransform: 'inherit',
                                            cursor: 'pointer',
                                        }}
                                        onClick={toggleSizeSort}
                                        title="Urutkan berdasarkan ukuran pipa secara numerik"
                                        aria-label={`Urutkan Ukuran (${sortBy === 'size_asc' ? 'saat ini kecil ke besar' : sortBy === 'size_desc' ? 'saat ini besar ke kecil' : 'saat ini sesuai isometric'})`}
                                    >
                                        <span>Ukuran</span>
                                        <span aria-hidden="true" style={{ color: sortBy === 'iso' ? '#94a3b8' : '#1e40af' }}>{sortIndicator}</span>
                                    </button>
                                </th>
                                <th>Total Dia-Inch</th>
                                <th>Lokasi</th>
                                <th>Aksi</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr><td colSpan="8"><span role="status">Memuat Welding Map...</span></td></tr>
                            ) : !visible.length ? (
                                <tr><td colSpan="8">Belum ada joint yang sesuai. Tambahkan joint melalui form Isometric.</td></tr>
                            ) : visible.map((m) => (
                                <tr key={m.id}>
                                    <td>
                                        <span className="pcm-code">{m.iso_drawing_no}</span>
                                        <div className="pcm-cell-sub">{m.sheet || '-'} / {m.line_no || '-'}</div>
                                    </td>
                                    <td>{m.spool_no}</td>
                                    <td>{m.joint_no}</td>
                                    <td>
                                        {[
                                            m.mat_a_item ? `${m.mat_a_item}${m.mat_a_class ? ` (${m.mat_a_class})` : ''}` : '-',
                                            m.mat_b_item ? `${m.mat_b_item}${m.mat_b_class ? ` (${m.mat_b_class})` : ''}` : '-',
                                        ].join(' - ')}
                                        <div className="pcm-cell-sub">{m.joint_type}</div>
                                    </td>
                                    <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                        {m.size || '-'}
                                    </td>
                                    <td className="fw-semibold" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                        {fmtDi(m.dia_inch)} DI
                                    </td>
                                    <td>{m.location}</td>
                                    <td>
                                        {can(user, 'drawing.write') && drawings.some((d) => d.id === m.drawing_id) ? (
                                            <button
                                                type="button"
                                                className="btn btn-outline-primary btn-sm"
                                                onClick={() => onOpenDrawing?.(drawings.find((d) => d.id === m.drawing_id))}
                                            >
                                                Buka Isometric
                                            </button>
                                        ) : (
                                            <span className="pcm-cell-sub">{m.drawing_id ? 'Mode baca' : 'ISO belum tertaut'}</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <TablePagination page={safe} totalItems={sorted.length} onPageChange={setPage} />
            </div>
        </div>
    );
}
