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
    const [search, setSearch] = useState('');
    const [drawing, setDrawing] = useState('');
    const [location, setLocation] = useState('');
    const [sortBy, setSortBy] = useState('iso'); // 'iso' | 'size_asc' | 'size_desc'
    const [showTdiRef, setShowTdiRef] = useState(false);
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
            && (!term || [m.iso_drawing_no, m.joint_no, m.line_no, m.spool_no, m.size]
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

    const bomTdiRows = useMemo(() => {
        const scoped = drawing ? boms.filter((b) => String(b.drawing_id) === drawing) : boms;
        const drawingLookup = new Map(projectDrawings.map((d) => [String(d.id), d]));
        return scoped.map((b) => {
            const calc = calculateMaterialTdi({
                category: b.component_type,
                component_type: b.component_type || b.description,
                schedule: b.rating_sch,
                size: b.size,
                qty: b.qty,
            });
            const dwg = drawingLookup.get(String(b.drawing_id));
            return {
                id: b.id,
                drawing_no: dwg?.drawing_no || b.iso_drawing_no || '-',
                sheet: dwg?.sheet || '-',
                component_type: b.component_type || '-',
                material_spec: b.material_spec || '-',
                size: b.size || '-',
                rating_sch: b.rating_sch || '',
                qty: calc.qty,
                unit: b.unit || '',
                ...calc,
            };
        }).sort((a, b) => (
            naturalCompare(a.drawing_no, b.drawing_no)
            || (sizeSortValue(a.size) - sizeSortValue(b.size))
            || naturalCompare(a.component_type, b.component_type)
        ));
    }, [boms, drawing, projectDrawings]);

    const totalSpecTdi = useMemo(
        () => Math.round(bomTdiRows.reduce((n, r) => n + r.totalDi, 0) * 100) / 100,
        [bomTdiRows]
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
                note="Joint berasal dari Isometric. Total Dia-Inch aktual dihitung per titik las untuk mencegah double-counting."
            />

            <div className="pcm-toolbar mb-3" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.625rem' }}>
                <div className="pcm-register-search" style={{ flex: '1 1 180px', minWidth: 160 }}>
                    <label className="form-label" htmlFor="wm-search">Cari joint, ISO, atau ukuran</label>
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

            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <p className="pcm-cell-sub mb-0">
                    <strong>{sorted.length}</strong> joint · <strong>{isoSizeSummary.length}</strong> isometric · Total DI Aktual: <strong>{fmtDi(totalActualDi)} DI</strong>. Excel mengikuti filter dan urutan aktif.
                </p>
                <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    aria-expanded={showTdiRef}
                    onClick={() => setShowTdiRef((v) => !v)}
                >
                    {showTdiRef ? 'Tutup Referensi TDI per Specs' : `Referensi TDI per Specs (BOM: ${fmtDi(totalSpecTdi)} DI)`}
                </button>
            </div>

            {/* Ringkasan Total DI per Isometric dibagi per Ukuran */}
            <div className="pcm-card mb-3">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                    <div>
                        <h3 className="h6 mb-0 fw-semibold">Total DI per Isometric per Ukuran</h3>
                        <div className="pcm-cell-sub">Urutan ukuran otomatis numerik (contoh: 1/8" → 1/4" → 2" → 3" → 4" → 10"). Klik baris ISO untuk memfilter tabel joint.</div>
                    </div>
                    {drawing && (
                        <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm"
                            onClick={() => { setDrawing(''); setPage(1); }}
                        >
                            Tampilkan Semua ISO
                        </button>
                    )}
                </div>
                <div className="table-responsive">
                    <table className="table pcm-table mb-0">
                        <thead>
                            <tr>
                                <th style={{ minWidth: 210 }}>Isometric / Sheet</th>
                                <th style={{ minWidth: 110 }}>Line No</th>
                                <th>Rincian Ukuran &amp; Dia-Inch</th>
                                <th className="text-end" style={{ width: 96 }}>Joint</th>
                                <th className="text-end" style={{ width: 136 }}>Total Dia-Inch</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr><td colSpan="5"><span role="status">Memuat ringkasan DI...</span></td></tr>
                            ) : !isoSizeSummary.length ? (
                                <tr><td colSpan="5" className="pcm-cell-sub">Belum ada data joint untuk diringkas per ukuran.</td></tr>
                            ) : isoSizeSummary.map((row) => {
                                const isSelected = row.drawing_id && String(row.drawing_id) === drawing;
                                return (
                                    <tr
                                        key={row.key}
                                        style={isSelected ? { background: '#f8fafc' } : undefined}
                                    >
                                        <td>
                                            {row.drawing_id ? (
                                                <button
                                                    type="button"
                                                    className="pcm-code fw-semibold text-start d-block"
                                                    style={{ padding: 0, margin: 0, background: 'transparent', border: 0, color: '#1e40af', cursor: 'pointer', lineHeight: 1.3 }}
                                                    onClick={() => {
                                                        setDrawing(isSelected ? '' : String(row.drawing_id));
                                                        setPage(1);
                                                    }}
                                                >
                                                    {row.iso_drawing_no}
                                                </button>
                                            ) : (
                                                <span className="pcm-code">{row.iso_drawing_no}</span>
                                            )}
                                            <div className="pcm-cell-sub">{row.sheet}</div>
                                        </td>
                                        <td>{row.line_no}</td>
                                        <td>
                                            <div className="d-flex flex-wrap gap-2">
                                                {row.sizes.map((s) => (
                                                    <span
                                                        key={s.size}
                                                        className="pcm-chip pcm-chip--neutral"
                                                        style={{ fontVariantNumeric: 'tabular-nums' }}
                                                        title={`${s.joints} joint pada ukuran ${s.size}`}
                                                    >
                                                        <strong>{s.size}</strong>: {fmtDi(s.total_di)} DI
                                                        <span className="ms-1 text-muted">({s.joints}j)</span>
                                                    </span>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="text-end" style={{ fontVariantNumeric: 'tabular-nums' }}>{row.total_joints}</td>
                                        <td className="text-end fw-semibold" style={{ fontVariantNumeric: 'tabular-nums', color: '#1e40af' }}>
                                            {fmtDi(row.total_di)} DI
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Referensi Perhitungan TDI per Specs / Komponen BOM (tanpa double-count) */}
            {showTdiRef && (
                <div className="pcm-card mb-3">
                    <div className="px-3 py-2 border-bottom">
                        <h3 className="h6 mb-0 fw-semibold">Aturan &amp; Estimasi TDI per Specs (Komponen BOM)</h3>
                        <div className="pcm-cell-sub">
                            Referensi estimasi berdasarkan jumlah ujung las nyata setiap komponen. <strong>Tidak dijumlahkan ke Total DI aktual joint</strong> agar tidak terjadi double-counting.
                        </div>
                    </div>
                    <div className="p-3 border-bottom">
                        <div className="table-responsive">
                            <table className="table table-sm pcm-table mb-0">
                                <thead>
                                    <tr>
                                        <th style={{ minWidth: 230 }}>Kategori Material</th>
                                        <th style={{ minWidth: 155 }}>Rumus TDI / Unit</th>
                                        <th>Keterangan</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {TDI_RULES_REFERENCE.map((rule) => (
                                        <tr key={rule.category}>
                                            <td className="fw-medium">{rule.category}</td>
                                            <td className="pcm-code" style={{ color: '#1e40af' }}>{rule.formula}</td>
                                            <td className="pcm-cell-sub">{rule.note}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className="p-3">
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                            <span className="fw-semibold small">Estimasi dari Data BOM {drawing ? 'Isometric Terpilih' : 'Project Aktif'} ({bomTdiRows.length} item)</span>
                            <span className="small fw-semibold" style={{ color: '#1e40af', fontVariantNumeric: 'tabular-nums' }}>
                                Total Estimasi Komponen: {fmtDi(totalSpecTdi)} DI
                            </span>
                        </div>
                        <div className="table-responsive" style={{ maxHeight: 360, overflowY: 'auto' }}>
                            <table className="table table-sm pcm-table mb-0">
                                <thead>
                                    <tr>
                                        <th style={{ minWidth: 170, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Isometric</th>
                                        <th style={{ minWidth: 150, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Material</th>
                                        <th style={{ width: 96, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Ukuran</th>
                                        <th style={{ minWidth: 130, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Rumus</th>
                                        <th className="text-end" style={{ width: 100, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Qty</th>
                                        <th className="text-end" style={{ width: 96, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>DI / Unit</th>
                                        <th className="text-end" style={{ width: 120, position: 'sticky', top: 0, background: '#f8fafc', zIndex: 1 }}>Est. TDI</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {!bomTdiRows.length ? (
                                        <tr><td colSpan="7" className="pcm-cell-sub">Belum ada item BOM pada filter aktif.</td></tr>
                                    ) : bomTdiRows.slice(0, 50).map((r) => (
                                        <tr key={r.id}>
                                            <td>
                                                <span className="pcm-code">{r.drawing_no}</span>
                                                <div className="pcm-cell-sub">{r.sheet}</div>
                                            </td>
                                            <td>
                                                {r.component_type}
                                                <div className="pcm-cell-sub">{r.material_spec}{r.rating_sch ? ` · ${r.rating_sch}` : ''}</div>
                                            </td>
                                            <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.size}</td>
                                            <td className="pcm-cell-sub">{r.formula}</td>
                                            <td className="text-end" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                {r.qty > 0 ? `${fmtQty(r.qty)} ${r.unit}`.trim() : <span className="text-muted">Belum diisi</span>}
                                            </td>
                                            <td className="text-end" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtDi(r.unitDi)}</td>
                                            <td className="text-end fw-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtDi(r.totalDi)} DI</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {bomTdiRows.length > 50 && (
                            <div className="pcm-cell-sub mt-2">Menampilkan 50 dari {bomTdiRows.length} item BOM. Filter per Isometric untuk melihat lebih spesifik.</div>
                        )}
                    </div>
                </div>
            )}

            {/* Tabel Detail Welding Map dengan kolom Ukuran dan Total Dia-Inch terpisah */}
            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table pcm-table">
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
                                <th className="text-end">Total Dia-Inch</th>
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
                                    <td className="text-end fw-semibold" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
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
