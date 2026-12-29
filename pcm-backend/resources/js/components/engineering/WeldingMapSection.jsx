import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { ActionGroup, EditAction, ViewAction } from '../ActionIcons';
import { TablePagination } from '../qaqc/QcLayout';
import { PcmSelect } from '../SearchSelect';
import { naturalCompare } from './materialCascade';
import {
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

const tabButtonStyle = (active) => ({
    background: active ? '#1e3a8a' : '#ffffff',
    color: active ? '#ffffff' : '#1e3a8a',
    border: '1px solid #1e3a8a',
    fontWeight: 600,
    borderRadius: 6,
    padding: '0.45rem 0.9rem',
    fontSize: '0.875rem',
    lineHeight: 1.3,
    cursor: 'pointer',
});

export function WeldingMapSection({ user, projects = [], drawings = [], activeProjectId, onOpenDrawing }) {
    const [maps, setMaps] = useState([]);
    const [boms, setBoms] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [view, setView] = useState('joints'); // 'joints' | 'iso' | 'specs'
    const [search, setSearch] = useState('');
    const [drawing, setDrawing] = useState('');
    const [location, setLocation] = useState('');
    const [sortBy, setSortBy] = useState('default'); // 'default' | 'size_asc' | 'size_desc'
    const [page, setPage] = useState(1);

    const project = projects.find((p) => String(p.id) === String(activeProjectId));
    const projectDrawings = useMemo(
        () => drawings.filter((d) => String(d.project_id) === String(activeProjectId) && (!d.drawing_type || d.drawing_type === 'ISOMETRIC')),
        [drawings, activeProjectId]
    );

    useEffect(() => {
        let live = true;
        setLoading(true);
        setError('');
        setSearch('');
        setDrawing('');
        setLocation('');
        setSortBy('default');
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

    // Filter untuk Tab 1 (Daftar Joint) — bisa difilter pencarian, lokasi, atau klik "Lihat Joint" dari Tab 2
    const filteredJoints = useMemo(() => {
        const term = search.trim().toLowerCase();
        return maps.filter((m) => (
            (!drawing || String(m.drawing_id) === drawing)
            && (!location || m.location === location)
            && (!term || [m.spool_no, m.joint_no, m.joint_type, m.size, m.mat_a_item, m.mat_b_item, m.mat_a_spec, m.mat_b_spec]
                .some((v) => String(v || '').toLowerCase().includes(term)))
        ));
    }, [maps, drawing, location, search]);

    const sortedJoints = useMemo(() => {
        const list = [...filteredJoints];
        const bySpoolJoint = (a, b) => (
            naturalCompare(a.spool_no || '', b.spool_no || '')
            || naturalCompare(a.joint_no || '', b.joint_no || '')
            || ((a.id || 0) - (b.id || 0))
        );
        if (sortBy === 'size_asc' || sortBy === 'size_desc') {
            const dir = sortBy === 'size_desc' ? -1 : 1;
            return list.sort((a, b) => {
                const diff = sizeSortValue(a.size) - sizeSortValue(b.size);
                return (diff !== 0 ? diff * dir : 0) || bySpoolJoint(a, b);
            });
        }
        return list.sort(bySpoolJoint);
    }, [filteredJoints, sortBy]);

    // Filter untuk Tab 2 (Total Joint di setiap ISO)
    const isoSizeSummary = useMemo(() => {
        const term = search.trim().toLowerCase();
        const scoped = maps.filter((m) => (
            (!drawing || String(m.drawing_id) === drawing)
            && (!term || [m.iso_drawing_no, m.sheet, m.line_no, m.size]
                .some((v) => String(v || '').toLowerCase().includes(term)))
        ));
        return summarizeDiByDrawingAndSize(scoped);
    }, [maps, drawing, search]);

    const projectJointSummary = useMemo(() => {
        const shop = maps.filter((m) => m.location === 'Shop').length;
        const field = maps.filter((m) => m.location === 'Field').length;
        const di = Math.round(maps.reduce((n, m) => n + Number(m.dia_inch || 0), 0) * 100) / 100;
        const isoCount = summarizeDiByDrawingAndSize(maps).length;
        return { total: maps.length, shop, field, di, isoCount };
    }, [maps]);

    const selectedIsoObj = useMemo(
        () => projectDrawings.find((d) => String(d.id) === drawing) || null,
        [projectDrawings, drawing]
    );

    const totalJointsDi = useMemo(
        () => Math.round(filteredJoints.reduce((n, m) => n + Number(m.dia_inch || 0), 0) * 100) / 100,
        [filteredJoints]
    );

    const totalIsoDi = useMemo(
        () => Math.round(isoSizeSummary.reduce((n, row) => n + Number(row.total_di || 0), 0) * 100) / 100,
        [isoSizeSummary]
    );

    const activeJointDi = view === 'iso' ? totalIsoDi : totalJointsDi;

    // Tab 3: Project-wide gabungan semua ISO, dikumpulkan berdasarkan Specs Material
    const projectSpecsSummary = useMemo(() => {
        const term = search.trim().toLowerCase();
        const scoped = boms.filter((b) => (
            !term || [b.component_type, b.material_spec, b.size, b.rating_sch, b.class]
                .some((v) => String(v || '').toLowerCase().includes(term))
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
                    drawingIds: new Set(),
                    qty: 0,
                    totalDi: 0,
                });
            }
            const g = grouped.get(key);
            if (b.drawing_id) g.drawingIds.add(String(b.drawing_id));
            g.qty += calc.qty;
            g.totalDi += calc.totalDi;
        });

        return Array.from(grouped.values())
            .map((g) => ({
                ...g,
                isoCount: g.drawingIds.size,
                qty: Math.round(g.qty * 100) / 100,
                totalDi: Math.round(g.totalDi * 100) / 100,
            }))
            .sort((a, b) => (
                (b.totalDi - a.totalDi)
                || (sizeSortValue(a.size) - sizeSortValue(b.size))
                || naturalCompare(a.component_type, b.component_type)
            ));
    }, [boms, search]);

    const totalProjectSpecDi = useMemo(
        () => Math.round(projectSpecsSummary.reduce((n, r) => n + r.totalDi, 0) * 100) / 100,
        [projectSpecsSummary]
    );

    const pages = Math.max(1, Math.ceil(sortedJoints.length / 15));
    const safe = Math.min(page, pages);
    const visibleJoints = sortedJoints.slice((safe - 1) * 15, safe * 15);

    const toggleSizeSort = () => {
        setSortBy((prev) => (prev === 'size_asc' ? 'size_desc' : prev === 'size_desc' ? 'default' : 'size_asc'));
        setPage(1);
    };

    const sortIndicator = sortBy === 'size_asc' ? ' ▲' : sortBy === 'size_desc' ? ' ▼' : ' ↕';

    const download = async () => {
        setBusy(true);
        setError('');
        try {
            const q = new URLSearchParams();
            if (view !== 'specs' && drawing) q.set('drawing_id', drawing);
            if (view === 'joints' && location) q.set('location', location);
            if (view !== 'specs' && search.trim()) q.set('search', search.trim());
            if (view === 'joints' && sortBy !== 'default') q.set('sort', sortBy);
            const projSlug = [project?.job_no || project?.code, project?.name]
                .filter(Boolean)
                .join('_')
                .replace(/[^A-Za-z0-9._-]+/g, '_')
                .replace(/^_+|_+$/g, '') || 'Project';
            const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            await api.download(`/projects/${activeProjectId}/welding-map/excel?${q}`, `Laporan_Welding_Map_${projSlug}_${today}.xlsx`);
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    const switchView = (nextView) => {
        setView(nextView);
        setSearch('');
        setPage(1);
        if (nextView === 'iso') {
            setLocation('');
        } else if (nextView === 'specs') {
            setDrawing('');
            setLocation('');
        }
    };

    const openIsoJoints = (drawingId) => {
        setDrawing(String(drawingId));
        setSearch('');
        setLocation('');
        setView('joints');
        setPage(1);
    };

    return (
        <div>
            {/* Header & Action Toolbar (seragam dengan BOQ & BOM) */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                <div>
                    <h2 className="h4 fw-bold text-dark mb-1">Welding Map</h2>
                    <p className="pcm-cell-sub mb-0">
                        Joint berasal dari Isometric. Perubahan dilakukan pada drawing pemiliknya.
                    </p>
                </div>
                <div className="d-flex flex-wrap align-items-center gap-2">
                    <button
                        type="button"
                        className="btn btn-success btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-2 pcm-btn-export"
                        disabled={busy || loading || !activeProjectId}
                        aria-busy={busy}
                        onClick={download}
                    >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="7 10 12 15 17 10" />
                            <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        {busy ? 'Membuat Excel...' : 'Laporan Welding Map'}
                    </button>
                </div>
            </div>

            {/* Navigasi 3 Tab: 1. Joint | 2. Total DI per ISO | 3. Ringkasan Specs Project */}
            <div className="d-flex flex-wrap align-items-center gap-2 mb-3" role="tablist" aria-label="Tampilan Welding Map">
                <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'joints'}
                    style={tabButtonStyle(view === 'joints')}
                    onClick={() => switchView('joints')}
                >
                    Daftar Joint ({sortedJoints.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'iso'}
                    style={tabButtonStyle(view === 'iso')}
                    onClick={() => switchView('iso')}
                >
                    Total DI per ISO ({isoSizeSummary.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'specs'}
                    style={tabButtonStyle(view === 'specs')}
                    onClick={() => switchView('specs')}
                >
                    Specs Material Project ({fmtDi(totalProjectSpecDi)} DI)
                </button>
            </div>

            {/* Summary Metric Cards (4 kartu pcm-tile seragam dengan BOQ & BOM) */}
            <div className="row g-3 mb-3">
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Volume DI</span>
                        <strong className="pcm-tile__value pcm-tile__value--primary">{fmtDi(projectJointSummary.di)}</strong>
                        <span className="pcm-tile__unit">Dia-Inch project</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Joint Project</span>
                        <strong className="pcm-tile__value text-success">{projectJointSummary.total}</strong>
                        <span className="pcm-tile__unit">Shop {projectJointSummary.shop} · Field {projectJointSummary.field}</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Isometric</span>
                        <strong className="pcm-tile__value text-dark">{projectJointSummary.isoCount}</strong>
                        <span className="pcm-tile__unit">drawings</span>
                    </div>
                </div>
                <div className="col-6 col-md-3">
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">{selectedIsoObj ? 'Joint ISO Terpilih' : 'Joint Terfilter'}</span>
                        <strong className="pcm-tile__value">{sortedJoints.length}</strong>
                        <span className="pcm-tile__unit">{selectedIsoObj ? `${selectedIsoObj.drawing_no} (${fmtDi(activeJointDi)} DI)` : `${fmtDi(activeJointDi)} DI`}</span>
                    </div>
                </div>
            </div>

            {/* Container Perbandingan Total DI Joint vs Total DI Specs */}
            <div className="wm-di-summary mb-3" data-testid="wm-di-summary-container">
                <div className="wm-di-summary__item">
                    <div className="wm-di-summary__meta">
                        <span className="pcm-tile__label mb-0">Total DI Joint</span>
                        <div className="pcm-cell-sub text-truncate">
                            {view === 'iso'
                                ? `${isoSizeSummary.length} Isometric aktif`
                                : `${sortedJoints.length} joint pada filter aktif`}
                        </div>
                    </div>
                    <strong className="pcm-code wm-di-summary__value flex-shrink-0">
                        {fmtDi(activeJointDi)} DI
                    </strong>
                </div>
                <div className="wm-di-summary__item">
                    <div className="wm-di-summary__meta">
                        <span className="pcm-tile__label mb-0">Total DI Specs</span>
                        <div className="pcm-cell-sub text-truncate">
                            {projectSpecsSummary.length} grup material project
                        </div>
                    </div>
                    <strong className="pcm-code wm-di-summary__value wm-di-summary__value--primary flex-shrink-0">
                        {fmtDi(totalProjectSpecDi)} DI
                    </strong>
                </div>
            </div>

            {/* Filter Toolbar (seragam .pcm-filter-bar dengan BOQ, BOM, & Document Control) */}
            <div className="pcm-filter-bar">
                <div className="pcm-filter-search">
                    <input
                        id="wm-search"
                        className="form-control form-control-sm"
                        type="search"
                        placeholder={view === 'joints'
                            ? 'Cari spool, joint, atau material...'
                            : view === 'iso'
                                ? 'Cari Isometric, sheet, atau line...'
                                : 'Cari material atau spec...'}
                        aria-label="Cari di Welding Map"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                    />
                </div>

                {view !== 'specs' && (
                    <PcmSelect
                        id="wm-iso"
                        value={drawing || 'ALL'}
                        onChange={(e) => { setDrawing(e.target.value === 'ALL' ? '' : e.target.value); setPage(1); }}
                        style={{ width: 'auto', minWidth: 220 }}
                        ariaLabel="Filter Isometric / Sheet"
                        searchable
                        clearable={Boolean(drawing)}
                        menuWidth={340}
                    >
                        <option value="ALL">Semua Isometric</option>
                        {projectDrawings.map((d) => (
                            <option key={d.id} value={d.id}>{d.drawing_no} ({d.sheet || '-'})</option>
                        ))}
                    </PcmSelect>
                )}

                {view === 'joints' && (
                    <>
                        <PcmSelect
                            id="wm-location"
                            value={location || 'ALL'}
                            onChange={(e) => { setLocation(e.target.value === 'ALL' ? '' : e.target.value); setPage(1); }}
                            style={{ width: 'auto' }}
                            ariaLabel="Filter Lokasi"
                            searchable={false}
                            clearable={Boolean(location)}
                        >
                            <option value="ALL">Semua lokasi</option>
                            <option value="Shop">Shop</option>
                            <option value="Field">Field</option>
                        </PcmSelect>
                        <PcmSelect
                            id="wm-sort"
                            value={sortBy}
                            onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                            style={{ width: 'auto' }}
                            ariaLabel="Urutkan Ukuran"
                            searchable={false}
                            clearable={false}
                        >
                            <option value="default">Urutan Spool &amp; Joint</option>
                            <option value="size_asc">Ukuran (Kecil → Besar)</option>
                            <option value="size_desc">Ukuran (Besar → Kecil)</option>
                        </PcmSelect>
                    </>
                )}
            </div>

            {error && <div role="alert" className="alert alert-danger">{error}</div>}

            {/* TAB 1: DAFTAR JOINT (Murni Joint, tanpa kolom ISO, Total Dia-Inch rata kiri) */}
            {view === 'joints' && (
                <div className="pcm-card">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ fontSize: '0.975rem' }}>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Spool</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Joint</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Connection</span></th>
                                    <th className="py-3">
                                        <button
                                            type="button"
                                            className="d-inline-flex align-items-center gap-1"
                                            style={{
                                                padding: 0,
                                                background: 'transparent',
                                                border: 0,
                                                color: 'inherit',
                                                fontFamily: 'inherit',
                                                fontSize: '0.95rem',
                                                fontWeight: 700,
                                                letterSpacing: 'inherit',
                                                textTransform: 'inherit',
                                                cursor: 'pointer',
                                            }}
                                            onClick={toggleSizeSort}
                                            title="Urutkan berdasarkan ukuran pipa secara numerik"
                                            aria-label={`Urutkan Ukuran (${sortBy === 'size_asc' ? 'saat ini kecil ke besar' : sortBy === 'size_desc' ? 'saat ini besar ke kecil' : 'saat ini default'})`}
                                        >
                                            <span>Ukuran</span>
                                            <span aria-hidden="true" style={{ color: sortBy === 'default' ? '#94a3b8' : '#1e3a8a' }}>{sortIndicator}</span>
                                        </button>
                                    </th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Total Dia-Inch</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Lokasi</span></th>
                                    <th className="py-3 text-center"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Aksi</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="7" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}><span role="status">Memuat Daftar Joint...</span></td></tr>
                                ) : !visibleJoints.length ? (
                                    <tr><td colSpan="7" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}>Belum ada joint yang sesuai. Tambahkan joint melalui form Isometric.</td></tr>
                                ) : visibleJoints.map((m) => (
                                    <tr key={m.id}>
                                        <td className="ps-3 py-2 fw-semibold text-dark" style={{ fontSize: '1rem' }}>{m.spool_no}</td>
                                        <td className="pcm-code fw-bold text-dark" style={{ fontSize: '1rem' }}>{m.joint_no}</td>
                                        <td>
                                            <div className="text-dark fw-medium" style={{ fontSize: '0.975rem' }}>
                                                {[
                                                    m.mat_a_item ? `${m.mat_a_item}${m.mat_a_class ? ` (${m.mat_a_class})` : ''}` : '-',
                                                    m.mat_b_item ? `${m.mat_b_item}${m.mat_b_class ? ` (${m.mat_b_class})` : ''}` : '-',
                                                ].join(' - ')}
                                            </div>
                                            <div className="text-muted" style={{ fontSize: '0.85rem' }}>{m.joint_type}</div>
                                        </td>
                                        <td className="fw-semibold text-dark" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '0.975rem' }}>
                                            {m.size || '-'}
                                        </td>
                                        <td className="fw-bold text-dark pcm-code" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '1rem' }}>
                                            {fmtDi(m.dia_inch)} DI
                                        </td>
                                        <td className="text-dark" style={{ fontSize: '0.975rem' }}>{m.location}</td>
                                        <td className="text-center text-nowrap pcm-action-cell">
                                            {can(user, 'drawing.write') && drawings.some((d) => d.id === m.drawing_id) ? (
                                                <ActionGroup>
                                                    <EditAction
                                                        onClick={() => onOpenDrawing?.(drawings.find((d) => d.id === m.drawing_id))}
                                                        title="Buka Isometric"
                                                    />
                                                </ActionGroup>
                                            ) : (
                                                <span className="text-muted" style={{ fontSize: '0.875rem' }}>{m.drawing_id ? 'Mode baca' : 'ISO belum tertaut'}</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination page={safe} totalItems={sortedJoints.length} onPageChange={setPage} />
                </div>
            )}

            {/* TAB 2: TOTAL JOINT DI SETIAP ISO */}
            {view === 'iso' && (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom bg-light" style={{ fontSize: '0.9375rem' }}>
                        <span className="text-muted">Total Dia-Inch per Isometric dibagi per ukuran</span>
                        <span className="text-muted">Klik &ldquo;Lihat Joint&rdquo; untuk membuka daftar joint ISO terkait</span>
                    </div>
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ fontSize: '0.975rem' }}>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Isometric / Sheet</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Line No</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Rincian per Ukuran</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Joint</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Total Dia-Inch</span></th>
                                    <th className="py-3 text-center"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Aksi</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="6" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}><span role="status">Memuat ringkasan Isometric...</span></td></tr>
                                ) : !isoSizeSummary.length ? (
                                    <tr><td colSpan="6" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}>Belum ada data Isometric pada filter aktif.</td></tr>
                                ) : isoSizeSummary.map((row) => (
                                    <tr key={row.key}>
                                        <td className="ps-3 py-2">
                                            <span className="pcm-code fw-semibold text-dark" style={{ fontSize: '1rem' }}>{row.iso_drawing_no}</span>
                                            <div className="text-muted" style={{ fontSize: '0.85rem' }}>{row.sheet}</div>
                                        </td>
                                        <td className="text-dark" style={{ fontSize: '0.975rem' }}>{row.line_no}</td>
                                        <td>
                                            <div className="d-flex flex-wrap gap-2">
                                                {row.sizes.map((s) => (
                                                    <span key={s.size} className="pcm-chip pcm-chip--neutral" style={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.875rem' }}>
                                                        <strong>{s.size}</strong>: {fmtDi(s.total_di)} DI ({s.joints} joint)
                                                    </span>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="fw-bold text-dark" style={{ fontVariantNumeric: 'tabular-nums', fontSize: '1rem' }}>{row.total_joints}</td>
                                        <td className="fw-bold pcm-code" style={{ fontVariantNumeric: 'tabular-nums', color: '#1e3a8a', whiteSpace: 'nowrap', fontSize: '1rem' }}>
                                            {fmtDi(row.total_di)} DI
                                        </td>
                                        <td className="text-center text-nowrap pcm-action-cell">
                                            {row.drawing_id ? (
                                                <ActionGroup>
                                                    <ViewAction
                                                        onClick={() => openIsoJoints(row.drawing_id)}
                                                        title="Lihat Joint"
                                                    />
                                                </ActionGroup>
                                            ) : (
                                                <span className="text-muted">-</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* TAB 3: GABUNGAN PROJECT BANYAK ISO DIKUMPULKAN PER SPECS */}
            {view === 'specs' && (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom bg-light" style={{ fontSize: '0.9375rem' }}>
                        <span className="text-muted">
                            Gabungan seluruh Isometric pada project <strong className="text-dark">{project?.name || '-'}</strong>, dikumpulkan per specs material ({projectSpecsSummary.length} grup)
                        </span>
                        <span className="fw-bold" style={{ color: '#1e3a8a', fontVariantNumeric: 'tabular-nums', fontSize: '0.95rem' }}>
                            Total Project: {fmtDi(totalProjectSpecDi)} DI
                        </span>
                    </div>
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ fontSize: '0.975rem' }}>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Material</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Specs &amp; Sch / Class</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Ukuran</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Dipakai di ISO</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Qty</span></th>
                                    <th className="py-3"><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Total Dia-Inch</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="6" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}><span role="status">Memuat specs material project...</span></td></tr>
                                ) : !projectSpecsSummary.length ? (
                                    <tr><td colSpan="6" className="py-4 text-center text-muted" style={{ fontSize: '0.975rem' }}>Belum ada specs material pada project ini.</td></tr>
                                ) : projectSpecsSummary.map((r) => (
                                    <tr key={r.key}>
                                        <td className="ps-3 py-2 fw-semibold text-dark" style={{ fontSize: '1rem' }}>{r.component_type}</td>
                                        <td>
                                            <div className="fw-semibold text-dark" style={{ fontSize: '0.975rem' }}>{r.material_spec}</div>
                                            {(r.rating_sch || r.material_class) && (
                                                <div className="text-muted" style={{ fontSize: '0.85rem' }}>
                                                    {[r.rating_sch, r.material_class].filter(Boolean).join(' · ')}
                                                </div>
                                            )}
                                        </td>
                                        <td className="fw-semibold text-dark" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '0.975rem' }}>{r.size}</td>
                                        <td className="text-dark" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '0.975rem' }}>
                                            {r.isoCount > 0 ? `${r.isoCount} ISO` : <span className="text-muted">BOM Project</span>}
                                        </td>
                                        <td className="fw-semibold text-dark" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '0.975rem' }}>
                                            {r.qty > 0 ? `${fmtQty(r.qty)} ${r.unit}`.trim() : <span className="text-muted">Belum diisi</span>}
                                        </td>
                                        <td className="fw-bold pcm-code text-dark" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: '1rem' }}>
                                            {fmtDi(r.totalDi)} DI
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
