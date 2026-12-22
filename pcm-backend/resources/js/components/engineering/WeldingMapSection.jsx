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
    const [sortBy, setSortBy] = useState('iso'); // 'iso' | 'size_asc' | 'size_desc'
    const [onlyWeldedSpecs, setOnlyWeldedSpecs] = useState(true);
    const [showRules, setShowRules] = useState(false);
    const [page, setPage] = useState(1);

    const project = projects.find((p) => String(p.id) === String(activeProjectId));
    const projectDrawings = useMemo(
        () => drawings.filter((d) => String(d.project_id) === String(activeProjectId)),
        [drawings, activeProjectId]
    );
    const selectedDrawingObj = useMemo(
        () => projectDrawings.find((d) => String(d.id) === drawing) || null,
        [projectDrawings, drawing]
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

    // Ringkasan 1 baris per ukuran untuk filter aktif
    const sizeTotals = useMemo(() => {
        const map = new Map();
        filtered.forEach((m) => {
            const sz = String(m.size || '').trim() || '-';
            const entry = map.get(sz) || { size: sz, inch: sizeSortValue(sz), di: 0 };
            entry.di += Number(m.dia_inch || 0);
            map.set(sz, entry);
        });
        return Array.from(map.values())
            .map((e) => ({ ...e, di: Math.round(e.di * 100) / 100 }))
            .sort((a, b) => (a.inch - b.inch) || naturalCompare(a.size, b.size));
    }, [filtered]);

    const totalActualDi = useMemo(
        () => Math.round(filtered.reduce((n, m) => n + Number(m.dia_inch || 0), 0) * 100) / 100,
        [filtered]
    );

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
            ));
    }, [boms, drawing, search]);

    const visibleSpecs = useMemo(
        () => (onlyWeldedSpecs ? specsTdiSummary.filter((s) => s.totalDi > 0) : specsTdiSummary),
        [specsTdiSummary, onlyWeldedSpecs]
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

    const openIsoJoints = (drawingId) => {
        setDrawing(String(drawingId));
        setView('joints');
        setPage(1);
    };

    return (
        <div>
            <ProjectPageHead
                module="Engineering"
                section="Welding Map"
                project={project}
                note="Joint berasal dari Isometric. Perubahan dilakukan pada drawing pemiliknya."
            />

            {/* Navigasi Utama yang Jelas: 1 tampilan per tab, tanpa tabel ganda */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex flex-wrap align-items-center gap-2" role="tablist" aria-label="Tampilan Welding Map">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'joints'}
                        className={`btn btn-sm ${view === 'joints' ? 'btn-primary' : 'btn-outline-secondary'}`}
                        onClick={() => setView('joints')}
                    >
                        Daftar Joint ({sorted.length})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'iso'}
                        className={`btn btn-sm ${view === 'iso' ? 'btn-primary' : 'btn-outline-secondary'}`}
                        onClick={() => setView('iso')}
                    >
                        Total DI per Isometric ({isoSizeSummary.length})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'specs'}
                        className={`btn btn-sm ${view === 'specs' ? 'btn-primary' : 'btn-outline-secondary'}`}
                        onClick={() => setView('specs')}
                    >
                        Total DI per Specs Material ({fmtDi(totalSpecTdi)} DI)
                    </button>
                </div>

                <div className="d-flex align-items-center gap-3 pcm-cell-sub" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    <span>Total DI Joint: <strong style={{ color: '#0f172a' }}>{fmtDi(totalActualDi)} DI</strong></span>
                    <span>Total DI Specs: <strong style={{ color: '#1e40af' }}>{fmtDi(totalSpecTdi)} DI</strong></span>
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
                {view === 'joints' && (
                    <>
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
                    </>
                )}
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

            {selectedDrawingObj && (
                <div className="d-flex align-items-center justify-content-between gap-2 px-3 py-2 mb-3 rounded-2 bg-white border">
                    <span className="small">
                        Filter aktif: <strong className="pcm-code">{selectedDrawingObj.drawing_no}</strong> ({selectedDrawingObj.sheet || '-'})
                    </span>
                    <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        onClick={() => { setDrawing(''); setPage(1); }}
                    >
                        Reset Filter ISO
                    </button>
                </div>
            )}

            {error && <div role="alert" className="alert alert-danger">{error}</div>}

            {/* VIEW 1: DAFTAR JOINT (Satu tabel utama, Total Dia-Inch rata kiri) */}
            {view === 'joints' && (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                        <div className="pcm-cell-sub" style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {sizeTotals.length > 0 ? (
                                <>
                                    Per Ukuran:{' '}
                                    {sizeTotals.map((s, idx) => (
                                        <span key={s.size}>
                                            {idx > 0 ? ' · ' : ''}
                                            <strong style={{ color: '#0f172a' }}>{s.size}</strong> = {fmtDi(s.di)} DI
                                        </span>
                                    ))}
                                </>
                            ) : 'Belum ada data ukuran'}
                        </div>
                        <span className="pcm-cell-sub">Excel mengikuti filter &amp; urutan aktif</span>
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
            )}

            {/* VIEW 2: TOTAL DI PER ISOMETRIC DIBAGI PER UKURAN */}
            {view === 'iso' && (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                        <span className="pcm-cell-sub">Rincian Dia-Inch aktual per Isometric dan ukuran (urut numerik inci)</span>
                        <span className="pcm-cell-sub">Klik &ldquo;Lihat Joint&rdquo; untuk langsung memfilter Daftar Joint</span>
                    </div>
                    <div className="table-responsive">
                        <table className="table pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th>Isometric / Sheet</th>
                                    <th>Line No</th>
                                    <th>Rincian per Ukuran</th>
                                    <th>Joint</th>
                                    <th>Total Dia-Inch</th>
                                    <th>Aksi</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="6"><span role="status">Memuat ringkasan Isometric...</span></td></tr>
                                ) : !isoSizeSummary.length ? (
                                    <tr><td colSpan="6">Belum ada data joint pada filter aktif.</td></tr>
                                ) : isoSizeSummary.map((row) => (
                                    <tr key={row.key}>
                                        <td>
                                            <span className="pcm-code fw-semibold">{row.iso_drawing_no}</span>
                                            <div className="pcm-cell-sub">{row.sheet}</div>
                                        </td>
                                        <td>{row.line_no}</td>
                                        <td>
                                            <div className="d-flex flex-wrap gap-2">
                                                {row.sizes.map((s) => (
                                                    <span key={s.size} className="pcm-chip pcm-chip--neutral" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                        <strong>{s.size}</strong>: {fmtDi(s.total_di)} DI ({s.joints}j)
                                                    </span>
                                                ))}
                                            </div>
                                        </td>
                                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{row.total_joints}</td>
                                        <td className="fw-semibold" style={{ fontVariantNumeric: 'tabular-nums', color: '#1e40af', whiteSpace: 'nowrap' }}>
                                            {fmtDi(row.total_di)} DI
                                        </td>
                                        <td>
                                            {row.drawing_id ? (
                                                <button
                                                    type="button"
                                                    className="btn btn-outline-primary btn-sm"
                                                    onClick={() => openIsoJoints(row.drawing_id)}
                                                >
                                                    Lihat Joint
                                                </button>
                                            ) : (
                                                <span className="pcm-cell-sub">-</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* VIEW 3: TOTAL DI PER SPECS MATERIAL YANG DIGUNAKAN */}
            {view === 'specs' && (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                        <div className="pcm-cell-sub">
                            Perhitungan TDI ujung las berdasarkan material &amp; specs BOM yang digunakan (terpisah dari DI joint).
                        </div>
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                className={`btn btn-sm ${onlyWeldedSpecs ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => setOnlyWeldedSpecs((v) => !v)}
                            >
                                {onlyWeldedSpecs ? 'Hanya TDI > 0 (Aktif)' : 'Tampilkan Hanya TDI > 0'}
                            </button>
                            <button
                                type="button"
                                className="btn btn-outline-primary btn-sm"
                                aria-expanded={showRules}
                                onClick={() => setShowRules((v) => !v)}
                            >
                                {showRules ? 'Tutup Rumus' : 'Lihat Rumus TDI'}
                            </button>
                        </div>
                    </div>

                    {showRules && (
                        <div className="p-3 border-bottom" style={{ background: '#f8fafc' }}>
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

                    <div className="table-responsive">
                        <table className="table pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th>Material</th>
                                    <th>Specs &amp; Sch / Class</th>
                                    <th>Ukuran</th>
                                    <th>Rumus TDI</th>
                                    <th>Qty</th>
                                    <th>Total Dia-Inch</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="6"><span role="status">Memuat specs material...</span></td></tr>
                                ) : !visibleSpecs.length ? (
                                    <tr><td colSpan="6">Belum ada specs material pada filter aktif.</td></tr>
                                ) : visibleSpecs.map((r) => (
                                    <tr key={r.key}>
                                        <td className="fw-medium">{r.component_type}</td>
                                        <td>
                                            <div>{r.material_spec}</div>
                                            {(r.rating_sch || r.material_class) && (
                                                <div className="pcm-cell-sub">
                                                    {[r.rating_sch, r.material_class].filter(Boolean).join(' · ')}
                                                </div>
                                            )}
                                        </td>
                                        <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{r.size}</td>
                                        <td className="pcm-code" style={{ color: '#1e40af', whiteSpace: 'nowrap' }}>{r.formula}</td>
                                        <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                            {r.qty > 0 ? `${fmtQty(r.qty)} ${r.unit}`.trim() : <span className="text-muted">Belum diisi</span>}
                                        </td>
                                        <td className="fw-semibold" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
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
