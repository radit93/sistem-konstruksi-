import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { localDate } from '../../dates';
import { confirmDelete } from '../../confirm';
import { formatRupiah } from '../../currency';
import { defaultProjectId, isProjectLocked, scopeRows, useProjectFilter } from './projectScope';
import { PcmSelect, SearchSelect } from '../SearchSelect';
import { ActionGroup, DeleteAction, EditAction } from '../ActionIcons';
import { drawingLabel } from '../drawingRef';
import { SHOW_ENGINEERING_COST } from './featureFlags';
import { buildFlangeClassOptions, hasClassItem, withCurrent } from './DrawingJointSheet';
import { QuickMasterDialog } from './QuickMasterDialog';
import { naturalCompare, parseInch } from './materialCascade';

const UNIT_ORDER = ['meter', 'pcs', 'set', 'kg', 'box', 'drum'];

const FALLBACK_UNITS = [
    { code: 'meter', name: 'Meter' },
    { code: 'pcs', name: 'Pieces' },
    { code: 'kg', name: 'Kilogram' },
    { code: 'set', name: 'Set' },
    { code: 'box', name: 'Box' },
    { code: 'drum', name: 'Drum' },
];

const UNIT_ALIASES = {
    pcs: 'pcs',
    pc: 'pcs',
    buah: 'pcs',
    bh: 'pcs',
    ea: 'pcs',
    each: 'pcs',
    piece: 'pcs',
    pieces: 'pcs',
    m: 'meter',
    mtr: 'meter',
    meter: 'meter',
    meters: 'meter',
    metre: 'meter',
    kg: 'kg',
    kgs: 'kg',
    kilogram: 'kg',
    kilograms: 'kg',
    kilo: 'kg',
    set: 'set',
    sets: 'set',
    box: 'box',
    boxes: 'box',
    drum: 'drum',
    drums: 'drum',
};

const normalizeUnitCode = (raw) => {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return '';
    return UNIT_ALIASES[text] || text;
};

const fmtBomNum = (val) => Number((Number(val) || 0).toFixed(2)).toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
});

const matchOptionValue = (raw, options) => {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return '';
    return options.find((opt) => String(opt.value || '').trim().toLowerCase() === text)?.value || '';
};

const defaultUnitForCategory = (category, unitOptions) => {
    const c = String(category || '').toLowerCase();
    let preferred = 'pcs';
    if (c.includes('pipe')) preferred = 'meter';
    else if (c.includes('gasket') || c.includes('fastener') || c.includes('bolt')) preferred = 'set';
    return matchOptionValue(preferred, unitOptions) || unitOptions[0]?.value || preferred;
};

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

const computeBomStats = (rows = []) => {
    const totalItems = rows.length;
    const totalPipe = rows
        .filter((b) => (b.component_type || '').toLowerCase().includes('pipe'))
        .reduce((acc, b) => acc + (parseFloat(b.qty) || 0), 0);
    const totalFittings = rows
        .filter((b) => ['elbow', 'tee', 'reducer', 'flange'].some((t) => (b.component_type || '').toLowerCase().includes(t)))
        .reduce((acc, b) => acc + (parseFloat(b.qty) || 0), 0);
    const totalValves = rows
        .filter((b) => (b.component_type || '').toLowerCase().includes('valve'))
        .reduce((acc, b) => acc + (parseFloat(b.qty) || 0), 0);
    const totalAmount = rows.reduce((acc, b) => acc + (parseFloat(b.total_price) || 0), 0);
    return { totalItems, totalPipe, totalFittings, totalValves, totalAmount };
};

const aggregateProjectBom = (rows = [], drawingById = new Map()) => {
    const groups = new Map();
    rows.forEach((b) => {
        const componentType = String(b.component_type || b.description || '').trim();
        const size = String(b.size || '').trim();
        const ratingSch = String(b.rating_sch || '').trim();
        const cls = String(b.class || '').trim();
        const materialSpec = String(b.material_spec || '').trim();
        const specKey = [componentType, size, ratingSch, cls, materialSpec]
            .map((v) => v.toLowerCase())
            .join('|');
        if (!groups.has(specKey)) {
            groups.set(specKey, {
                specKey,
                component_type: componentType,
                size,
                rating_sch: ratingSch,
                class: cls,
                material_spec: materialSpec,
                unitBuckets: new Map(),
                pendingCount: 0,
                drawingIds: new Set(),
                drawingLabels: new Set(),
            });
        }
        const g = groups.get(specKey);
        const drawing = b.drawing || (b.drawing_id ? drawingById.get(String(b.drawing_id)) : null);
        if (b.drawing_id) g.drawingIds.add(String(b.drawing_id));
        if (drawing) {
            const isoLbl = drawingLabel(drawing);
            if (isoLbl) g.drawingLabels.add(isoLbl);
        }
        const qtyNum = parseFloat(b.qty) || 0;
        const unitKey = normalizeUnitCode(b.unit);
        if (qtyNum <= 0 || !unitKey) {
            g.pendingCount += 1;
        }
        if (!unitKey) return;
        if (!g.unitBuckets.has(unitKey)) {
            g.unitBuckets.set(unitKey, {
                unit: unitKey,
                totalQty: 0,
                totalWeight: null,
                totalPrice: 0,
            });
        }
        const bucket = g.unitBuckets.get(unitKey);
        bucket.totalQty += qtyNum;
        if (b.weight_kg != null && b.weight_kg !== '') {
            bucket.totalWeight = (bucket.totalWeight ?? 0) + (parseFloat(b.weight_kg) || 0);
        }
        bucket.totalPrice += parseFloat(b.total_price) || (qtyNum * (parseFloat(b.unit_price) || 0));
    });

    const result = [];
    groups.forEach((g) => {
        const sortedLabels = Array.from(g.drawingLabels).sort(naturalCompare);
        const isometricSortKey = sortedLabels[0] || '';
        const isometricSummary = sortedLabels.join(', ');
        if (g.unitBuckets.size === 0) {
            result.push({
                key: `${g.specKey}|`,
                component_type: g.component_type,
                size: g.size,
                rating_sch: g.rating_sch,
                class: g.class,
                material_spec: g.material_spec,
                totalQty: 0,
                unit: '',
                totalWeight: null,
                totalPrice: 0,
                pendingCount: g.pendingCount,
                drawingCount: g.drawingIds.size,
                drawingLabels: sortedLabels,
                isometricSortKey,
                isometricSummary,
            });
            return;
        }
        let attachedPending = false;
        g.unitBuckets.forEach((bucket, unitKey) => {
            result.push({
                key: `${g.specKey}|${unitKey}`,
                component_type: g.component_type,
                size: g.size,
                rating_sch: g.rating_sch,
                class: g.class,
                material_spec: g.material_spec,
                totalQty: bucket.totalQty,
                unit: bucket.unit,
                totalWeight: bucket.totalWeight,
                totalPrice: bucket.totalPrice,
                pendingCount: attachedPending ? 0 : g.pendingCount,
                drawingCount: g.drawingIds.size,
                drawingLabels: sortedLabels,
                isometricSortKey,
                isometricSummary,
            });
            attachedPending = true;
        });
    });

    return result.sort((a, b) => (
        naturalCompare(a.component_type, b.component_type)
        || ((parseInch(a.size) ?? Number.MAX_SAFE_INTEGER) - (parseInch(b.size) ?? Number.MAX_SAFE_INTEGER))
        || naturalCompare(a.size, b.size)
        || naturalCompare(a.rating_sch, b.rating_sch)
        || naturalCompare(a.class, b.class)
        || naturalCompare(a.material_spec, b.material_spec)
    ));
};

const compareSizeValues = (aSize, bSize) => (
    ((parseInch(aSize) ?? Number.MAX_SAFE_INTEGER) - (parseInch(bSize) ?? Number.MAX_SAFE_INTEGER))
    || naturalCompare(aSize, bSize)
);

const sortBomRows = (rows, sortState, getIsoText) => {
    if (!sortState || sortState.key === 'default') return rows;
    const factor = sortState.dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
        let cmp = 0;
        if (sortState.key === 'isometric') {
            cmp = naturalCompare(getIsoText(a), getIsoText(b));
        } else if (sortState.key === 'item') {
            cmp = naturalCompare(a.component_type || a.description, b.component_type || b.description);
        } else if (sortState.key === 'size') {
            cmp = compareSizeValues(a.size, b.size);
        } else if (sortState.key === 'sch') {
            cmp = naturalCompare(a.rating_sch, b.rating_sch);
        } else if (sortState.key === 'class') {
            cmp = naturalCompare(a.class, b.class);
        } else if (sortState.key === 'specs') {
            cmp = naturalCompare(a.material_spec, b.material_spec);
        } else if (sortState.key === 'qty') {
            const qa = parseFloat(a.totalQty ?? a.qty) || 0;
            const qb = parseFloat(b.totalQty ?? b.qty) || 0;
            cmp = (qa - qb) || naturalCompare(normalizeUnitCode(a.unit), normalizeUnitCode(b.unit));
        }
        if (cmp !== 0) return cmp * factor;
        return (
            naturalCompare(a.component_type || a.description, b.component_type || b.description)
            || compareSizeValues(a.size, b.size)
            || naturalCompare(a.rating_sch, b.rating_sch)
        );
    });
};

const summarizeQtyTotals = (rows, isProjectView) => {
    const byUnit = new Map();
    let totalWeight = null;
    let totalPrice = 0;
    let pendingRows = 0;

    rows.forEach((row) => {
        const qty = parseFloat(isProjectView ? row.totalQty : row.qty) || 0;
        const unit = normalizeUnitCode(row.unit);
        const w = isProjectView ? row.totalWeight : row.weight_kg;
        if (w != null && w !== '') {
            totalWeight = (totalWeight ?? 0) + (parseFloat(w) || 0);
        }
        const price = isProjectView
            ? (parseFloat(row.totalPrice) || 0)
            : (parseFloat(row.total_price) || (qty * (parseFloat(row.unit_price) || 0)));
        totalPrice += price;

        if (qty <= 0 || !unit) {
            pendingRows += 1;
            return;
        }
        byUnit.set(unit, (byUnit.get(unit) || 0) + qty);
    });

    const unitTotals = Array.from(byUnit.entries())
        .map(([unit, qty]) => ({ unit, qty }))
        .sort((a, b) => {
            const ia = UNIT_ORDER.indexOf(a.unit);
            const ib = UNIT_ORDER.indexOf(b.unit);
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia !== -1) return -1;
            if (ib !== -1) return 1;
            return naturalCompare(a.unit, b.unit);
        });

    return { unitTotals, totalWeight, totalPrice, pendingRows };
};

function ColumnFilterHeader({
    label,
    colKey,
    sortKey,
    sortState,
    onSetSort,
    filterValue,
    onChangeFilter,
    options = [],
    ascLabel = 'Urutkan A → Z',
    descLabel = 'Urutkan Z → A',
    openMenuKey,
    setOpenMenuKey,
}) {
    const btnRef = useRef(null);
    const menuRef = useRef(null);
    const [menuQuery, setMenuQuery] = useState('');
    const [rect, setRect] = useState(null);

    const isOpen = openMenuKey === colKey;
    const isSorted = sortState.key === sortKey;
    const isFiltered = options.length > 0 && filterValue !== 'ALL';
    const isActive = isSorted || isFiltered;

    const positionMenu = useCallback(() => {
        const el = btnRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const width = 236;
        const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
        const spaceBelow = window.innerHeight - r.bottom;
        const openUp = spaceBelow < 240 && r.top > 240;
        setRect({
            left,
            width,
            top: openUp ? undefined : r.bottom + 6,
            bottom: openUp ? window.innerHeight - r.top + 6 : undefined,
        });
    }, []);

    useEffect(() => {
        if (!isOpen) return undefined;
        positionMenu();
        setMenuQuery('');
        const onMove = () => positionMenu();
        const onDocDown = (e) => {
            if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
            setOpenMenuKey(null);
        };
        const onKeyDown = (e) => {
            if (e.key === 'Escape') setOpenMenuKey(null);
        };
        window.addEventListener('scroll', onMove, true);
        window.addEventListener('resize', onMove);
        document.addEventListener('mousedown', onDocDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('scroll', onMove, true);
            window.removeEventListener('resize', onMove);
            document.removeEventListener('mousedown', onDocDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [isOpen, positionMenu, setOpenMenuKey]);

    const visibleOptions = useMemo(() => {
        const q = menuQuery.trim().toLowerCase();
        if (!q) return options;
        return options.filter((o) => String(o).toLowerCase().includes(q));
    }, [options, menuQuery]);

    const indicator = isSorted ? (sortState.dir === 'asc' ? '▲' : '▼') : '▾';

    return (
        <span className="d-inline-flex align-items-center gap-1" style={{ fontSize: '0.95rem', fontWeight: 700 }}>
            <span>{label}</span>
            <button
                ref={btnRef}
                type="button"
                onClick={() => setOpenMenuKey(isOpen ? null : colKey)}
                aria-label={`Filter & Sort ${label}`}
                aria-expanded={isOpen}
                aria-haspopup="menu"
                title={isFiltered ? `${label}: ${filterValue}` : `Filter & urutkan ${label}`}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 20,
                    height: 20,
                    padding: 0,
                    margin: 0,
                    borderRadius: 4,
                    border: `1px solid ${isActive ? '#1e3a8a' : '#cbd5e1'}`,
                    background: isActive ? '#1e3a8a' : '#ffffff',
                    color: isActive ? '#ffffff' : '#475569',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    lineHeight: 1,
                    cursor: 'pointer',
                }}
            >
                {indicator}
            </button>
            {isOpen && rect && createPortal(
                <div
                    ref={menuRef}
                    role="menu"
                    style={{
                        position: 'fixed',
                        top: rect.top,
                        bottom: rect.bottom,
                        left: rect.left,
                        width: rect.width,
                        zIndex: 2000,
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: 8,
                        boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                        padding: '6px',
                        fontFamily: 'inherit',
                        fontSize: '0.85rem',
                        color: '#0f172a',
                        textAlign: 'left',
                    }}
                >
                    <div className="d-flex flex-column gap-1 pb-1">
                        <button
                            type="button"
                            onClick={() => {
                                onSetSort(isSorted && sortState.dir === 'asc' ? { key: 'default', dir: 'asc' } : { key: sortKey, dir: 'asc' });
                                setOpenMenuKey(null);
                            }}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                width: '100%',
                                padding: '6px 8px',
                                border: 0,
                                borderRadius: 5,
                                background: isSorted && sortState.dir === 'asc' ? '#eff6ff' : 'transparent',
                                color: isSorted && sortState.dir === 'asc' ? '#1e3a8a' : '#0f172a',
                                fontWeight: isSorted && sortState.dir === 'asc' ? 700 : 500,
                                cursor: 'pointer',
                                textAlign: 'left',
                            }}
                        >
                            <span>↑ {ascLabel}</span>
                            {isSorted && sortState.dir === 'asc' && <span>✓</span>}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                onSetSort(isSorted && sortState.dir === 'desc' ? { key: 'default', dir: 'asc' } : { key: sortKey, dir: 'desc' });
                                setOpenMenuKey(null);
                            }}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                width: '100%',
                                padding: '6px 8px',
                                border: 0,
                                borderRadius: 5,
                                background: isSorted && sortState.dir === 'desc' ? '#eff6ff' : 'transparent',
                                color: isSorted && sortState.dir === 'desc' ? '#1e3a8a' : '#0f172a',
                                fontWeight: isSorted && sortState.dir === 'desc' ? 700 : 500,
                                cursor: 'pointer',
                                textAlign: 'left',
                            }}
                        >
                            <span>↓ {descLabel}</span>
                            {isSorted && sortState.dir === 'desc' && <span>✓</span>}
                        </button>
                    </div>
                    {options.length > 0 && (
                        <>
                            <div style={{ borderTop: '1px solid #e2e8f0', margin: '4px 0 6px' }} />
                            {options.length > 5 && (
                                <div className="mb-1">
                                    <input
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder={`Cari ${label}...`}
                                        value={menuQuery}
                                        onChange={(e) => setMenuQuery(e.target.value)}
                                        autoFocus
                                    />
                                </div>
                            )}
                            <div style={{ maxHeight: 210, overflowY: 'auto' }} className="d-flex flex-column gap-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        onChangeFilter('ALL');
                                        setOpenMenuKey(null);
                                    }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        width: '100%',
                                        padding: '5px 8px',
                                        border: 0,
                                        borderRadius: 5,
                                        background: filterValue === 'ALL' ? '#eff6ff' : 'transparent',
                                        color: filterValue === 'ALL' ? '#1e3a8a' : '#0f172a',
                                        fontWeight: filterValue === 'ALL' ? 700 : 500,
                                        cursor: 'pointer',
                                        textAlign: 'left',
                                    }}
                                >
                                    <span>Semua {label}</span>
                                    {filterValue === 'ALL' && <span>✓</span>}
                                </button>
                                {visibleOptions.length === 0 ? (
                                    <div className="text-muted px-2 py-1" style={{ fontSize: '0.8rem' }}>
                                        Tidak ada hasil
                                    </div>
                                ) : visibleOptions.map((opt) => {
                                    const selected = filterValue === opt;
                                    return (
                                        <button
                                            key={opt}
                                            type="button"
                                            onClick={() => {
                                                onChangeFilter(opt);
                                                setOpenMenuKey(null);
                                            }}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                width: '100%',
                                                padding: '5px 8px',
                                                border: 0,
                                                borderRadius: 5,
                                                background: selected ? '#eff6ff' : 'transparent',
                                                color: selected ? '#1e3a8a' : '#0f172a',
                                                fontWeight: selected ? 700 : 500,
                                                cursor: 'pointer',
                                                textAlign: 'left',
                                            }}
                                        >
                                            <span className="text-truncate">{opt}</span>
                                            {selected && <span>✓</span>}
                                        </button>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </div>,
                document.body
            )}
        </span>
    );
}

const buildBomDesc = (componentType, materialSpec, size) => [componentType, materialSpec, size]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');

/* Palet warna solid master komponen perpipaan standar industri (R-01, R-29) */
export const getComponentBadgeStyle = (compType) => {
    const t = String(compType || '').toLowerCase();
    if (t.includes('pipe')) {
        return { backgroundColor: '#1e3a8a', borderColor: '#1e3a8a', color: '#ffffff' }; // Deep Navy Blue
    }
    if (t.includes('elbow') || t.includes('tee') || t.includes('reducer') || t.includes('fitting') || t.includes('olet') || t.includes('cap')) {
        return { backgroundColor: '#b45309', borderColor: '#92400e', color: '#ffffff' }; // Warm Amber Gold
    }
    if (t.includes('flange')) {
        return { backgroundColor: '#0f766e', borderColor: '#115e59', color: '#ffffff' }; // Deep Teal Ocean
    }
    if (t.includes('valve')) {
        return { backgroundColor: '#15803d', borderColor: '#166534', color: '#ffffff' }; // Forest Green
    }
    if (t.includes('gasket')) {
        return { backgroundColor: '#6b21a8', borderColor: '#581c87', color: '#ffffff' }; // Rich Purple
    }
    if (t.includes('bolt') || t.includes('nut') || t.includes('fastener') || t.includes('stud')) {
        return { backgroundColor: '#475569', borderColor: '#334155', color: '#ffffff' }; // Steel Slate Gray
    }
    if (t.includes('instrument') || t.includes('gauge') || t.includes('meter')) {
        return { backgroundColor: '#0369a1', borderColor: '#075985', color: '#ffffff' }; // Ocean Blue
    }
    return { backgroundColor: '#334155', borderColor: '#1e293b', color: '#ffffff' }; // Neutral Dark Slate
};

export function BomSection({
    onOpenDrawing,
    user,
    projects = [],
    drawings = [],
    pipeStandards: pipeStandardsProp = [],
    systemParameters: systemParametersProp = [],
    onMasterAdded,
    activeProjectId = '',
    onToast,
}) {
    const [bomList, setBomList] = useState([]);
    const [standards, setStandards] = useState([]);
    const [localPipeStandards, setLocalPipeStandards] = useState([]);
    const [localSystemParams, setLocalSystemParams] = useState([]);
    const [masterDialog, setMasterDialog] = useState(null); // { kind: 'item'|'size'|'schedule', nps }
    const pipeStandards = pipeStandardsProp.length ? pipeStandardsProp : localPipeStandards;
    const systemParameters = systemParametersProp.length ? systemParametersProp : localSystemParams;
    const [loading, setLoading] = useState(false);
    const [view, setView] = useState('project'); // 'project' | 'iso'
    const [search, setSearch] = useState('');
    const [filterProject, setFilterProject] = useProjectFilter(activeProjectId);
    const [filterDrawing, setFilterDrawing] = useState('ALL');
    const [filterType, setFilterType] = useState('ALL');
    const [filterSize, setFilterSize] = useState('ALL');
    const [filterSch, setFilterSch] = useState('ALL');
    const [filterClass, setFilterClass] = useState('ALL');
    const [filterSpecs, setFilterSpecs] = useState('ALL');
    const [sortState, setSortState] = useState({ key: 'default', dir: 'asc' });
    const [openHeaderMenu, setOpenHeaderMenu] = useState(null);
    const [showModal, setShowModal] = useState(false);
    const [editingItem, setEditingItem] = useState(null);
    const [generating, setGenerating] = useState(false);
    const [selectedGenDrawingId, setSelectedGenDrawingId] = useState('');
    const [showGenModal, setShowGenModal] = useState(false);
    const [showClassModal, setShowClassModal] = useState(false);
    const [templates, setTemplates] = useState([]);
    const [templateLoading, setTemplateLoading] = useState(false);
    const [templateError, setTemplateError] = useState('');
    const [templateForm, setTemplateForm] = useState({
        piping_class: 'A1A',
        component_type: 'Pipe',
        description: '',
        default_rating_sch: '',
        material_spec: '',
        material_standard_id: '',
        unit: 'pcs',
        ratio_formula: 1,
        basis: 'PER_JOINT',
    });
    const [formLoading, setFormLoading] = useState(false);
    const [formError, setFormError] = useState('');
    const [deleteError, setDeleteError] = useState('');
    const [fittingPreview, setFittingPreview] = useState(null);

    const [form, setForm] = useState({
        spool_no: 'SP-01',
        item_no: '1',
        component_type: 'Pipe',
        description: 'Pipe Seamless BE ASTM A106 Gr. B',
        size: '4"',
        rating_sch: 'Sch 40',
        class: '',
        material_spec: 'ASTM A106 Gr. B',
        material_standard_id: '',
        qty: 6.0,
        unit: 'meter',
        unit_price: 0,
        total_price: 0,
        tag_number: '',
        drawing_id: '',
        project_id: ''
    });

    const canEdit = can(user, 'drawing.write');

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (activeProjectId && activeProjectId !== 'ALL') {
                params.append('project_id', activeProjectId);
            }
            const url = params.toString() ? `/bill-of-materials?${params.toString()}` : '/bill-of-materials';
            const data = await api.get(url);
            setBomList(Array.isArray(data) ? data : []);
        } catch (err) {
            notify(err.message || 'Gagal memuat BOM.');
        } finally {
            setLoading(false);
        }
    }, [activeProjectId]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        setFilterDrawing('ALL');
        setFilterType('ALL');
        setFilterSize('ALL');
        setFilterSch('ALL');
        setFilterClass('ALL');
        setFilterSpecs('ALL');
        setSortState({ key: 'default', dir: 'asc' });
    }, [activeProjectId]);

    useEffect(() => {
        setFilterType('ALL');
        setFilterSize('ALL');
        setFilterSch('ALL');
        setFilterClass('ALL');
        setFilterSpecs('ALL');
    }, [filterDrawing]);

    useEffect(() => {
        let active = true;

        api.get('/material-standards')
            .then((data) => {
                if (active) setStandards(Array.isArray(data) ? data : []);
            })
            .catch((err) => notify(err.message || 'Gagal memuat master material.'));

        if (!pipeStandardsProp.length) {
            api.get('/pipe-standards')
                .then((data) => { if (active) setLocalPipeStandards(Array.isArray(data) ? data : []); })
                .catch(() => {});
        }
        if (!systemParametersProp.length) {
            api.get('/system-parameters')
                .then((data) => { if (active) setLocalSystemParams(Array.isArray(data) ? data : []); })
                .catch(() => {});
        }

        return () => {
            active = false;
        };
    }, [pipeStandardsProp.length, systemParametersProp.length]);

    const standardOptions = useMemo(() => (
        (standards || [])
            .map((s) => ({
                value: String(s.id),
                label: [
                    s.category,
                    s.specification,
                    hasClassItem(s.category) && s.class && s.class !== 'N/A' ? s.class : '',
                    s.code ? `(${s.code})` : '',
                ].filter(Boolean).join(' · '),
            }))
            .sort((a, b) => naturalCompare(a.label, b.label))
    ), [standards]);

    const sizeOptions = useMemo(() => (
        Array.from(new Set((pipeStandards || []).map((p) => String(p.nps || '').trim()).filter(Boolean)))
            .sort((a, b) => ((parseInch(a) ?? Number.MAX_SAFE_INTEGER) - (parseInch(b) ?? Number.MAX_SAFE_INTEGER)) || naturalCompare(a, b))
            .map((value) => ({ value, label: value }))
    ), [pipeStandards]);

    const allSchedules = useMemo(() => (
        Array.from(new Set((pipeStandards || []).map((p) => String(p.schedule || '').trim()).filter((s) => s && s !== 'N/A')))
            .sort(naturalCompare)
            .map((value) => ({ value, label: value }))
    ), [pipeStandards]);

    const schedulesForSize = useCallback((size) => {
        const clean = String(size || '').trim().toLowerCase();
        if (!clean) return allSchedules;
        const matched = Array.from(new Set(
            (pipeStandards || [])
                .filter((p) => String(p.nps || '').trim().toLowerCase() === clean)
                .map((p) => String(p.schedule || '').trim())
                .filter((s) => s && s !== 'N/A'),
        )).sort(naturalCompare);
        return matched.length ? matched.map((value) => ({ value, label: value })) : allSchedules;
    }, [pipeStandards, allSchedules]);

    const flangeClasses = useMemo(() => buildFlangeClassOptions(systemParameters), [systemParameters]);

    const unitOptions = useMemo(() => {
        const seen = new Map();
        (systemParameters || [])
            .filter((p) => p.category === 'material_unit' && p.is_active !== false && p.is_active !== 0)
            .sort((a, b) => ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || naturalCompare(a.code || a.name, b.code || b.name))
            .forEach((p) => {
                const code = normalizeUnitCode(p.code || p.name);
                if (!code || seen.has(code)) return;
                seen.set(code, {
                    value: code,
                    label: code,
                    hint: p.name && p.name.toLowerCase() !== code ? p.name : undefined,
                });
            });
        if (seen.size > 0) return Array.from(seen.values());
        return FALLBACK_UNITS.map((u) => ({
            value: u.code,
            label: u.code,
            hint: u.name.toLowerCase() !== u.code ? u.name : undefined,
        }));
    }, [systemParameters]);

    useEffect(() => {
        if (!showModal) {
            setFittingPreview(null);
            return;
        }

        const comp = (form.component_type || '').toLowerCase();
        if (!comp || comp.includes('pipe') || comp.includes('valve') || comp.includes('gasket') || comp.includes('bolt')) {
            setFittingPreview(null);
            return;
        }

        if (!form.size) {
            setFittingPreview(null);
            return;
        }

        let active = true;
        const params = new URLSearchParams({
            component_type: form.component_type,
            size: form.size,
            rating_sch: form.rating_sch || '',
            material_spec: form.material_spec || '',
            description: form.description || ''
        });

        api.get(`/fitting-standards/lookup?${params.toString()}`)
            .then((res) => {
                if (active && res && res.found) {
                    setFittingPreview(res);
                } else if (active) {
                    setFittingPreview(null);
                }
            })
            .catch(() => {
                if (active) setFittingPreview(null);
            });

        return () => {
            active = false;
        };
    }, [showModal, form.component_type, form.size, form.rating_sch, form.material_spec, form.description]);

    const scopedBom = useMemo(
        () => scopeRows(bomList, activeProjectId, filterProject),
        [bomList, activeProjectId, filterProject]
    );

    const scopedDrawings = useMemo(
        () => scopeRows(drawings, activeProjectId, filterProject).filter((d) => !d.drawing_type || d.drawing_type === 'ISOMETRIC'),
        [drawings, activeProjectId, filterProject]
    );

    const drawingById = useMemo(() => {
        const map = new Map();
        (drawings || []).forEach((d) => {
            if (d?.id) map.set(String(d.id), d);
        });
        return map;
    }, [drawings]);

    const drawingOptions = useMemo(() => {
        const map = new Map();
        scopedBom.forEach((b) => {
            if (b.drawing_id && b.drawing) {
                map.set(String(b.drawing_id), b.drawing);
            }
        });
        scopedDrawings.forEach((d) => {
            if (d.id && !map.has(String(d.id))) {
                map.set(String(d.id), d);
            }
        });
        return Array.from(map.values()).sort((a, b) =>
            String(a.drawing_no || '').localeCompare(String(b.drawing_no || ''), undefined, { numeric: true })
        );
    }, [scopedBom, scopedDrawings]);

    useEffect(() => {
        if (filterDrawing === 'ALL') return;
        const stillValid = drawingOptions.some((d) => String(d.id) === String(filterDrawing));
        if (!stillValid) setFilterDrawing('ALL');
    }, [drawingOptions, filterDrawing]);

    const selectedDrawing = useMemo(
        () => (filterDrawing && filterDrawing !== 'ALL'
            ? drawingOptions.find((d) => String(d.id) === String(filterDrawing)) || null
            : null),
        [drawingOptions, filterDrawing]
    );

    // BOM selalu menampilkan seluruh Isometric pada project aktif secara default,
    // dan dapat difilter atau diurutkan per Isometric maupun atribut item.
    const scopedIsoBom = useMemo(
        () => scopedBom.filter((b) => !b.drawing || !b.drawing.drawing_type || b.drawing.drawing_type === 'ISOMETRIC'),
        [scopedBom]
    );

    const drawingScopedIsoBom = useMemo(
        () => (filterDrawing && filterDrawing !== 'ALL'
            ? scopedIsoBom.filter((b) => String(b.drawing_id) === String(filterDrawing))
            : scopedIsoBom),
        [scopedIsoBom, filterDrawing]
    );

    const isoBom = useMemo(
        () => drawingScopedIsoBom.map((b) => {
            const drawing = b.drawing || (b.drawing_id ? drawingById.get(String(b.drawing_id)) : null);
            const isoLabel = drawing ? drawingLabel(drawing) : (b.drawing_id ? `ISO #${b.drawing_id}` : '-');
            return { ...b, _drawing: drawing, _isoLabel: isoLabel };
        }),
        [drawingScopedIsoBom, drawingById]
    );

    const projectBomRows = useMemo(
        () => aggregateProjectBom(drawingScopedIsoBom, drawingById),
        [drawingScopedIsoBom, drawingById]
    );

    const typeOptions = useMemo(() => {
        const source = view === 'project' ? projectBomRows : isoBom;
        return Array.from(new Set(source.map((b) => b.component_type).filter(Boolean))).sort(naturalCompare);
    }, [view, projectBomRows, isoBom]);

    const filterSizeOptions = useMemo(() => {
        const source = view === 'project' ? projectBomRows : isoBom;
        return Array.from(new Set(source.map((b) => String(b.size || '').trim()).filter(Boolean)))
            .sort(compareSizeValues);
    }, [view, projectBomRows, isoBom]);

    const filterSchOptions = useMemo(() => {
        const source = view === 'project' ? projectBomRows : isoBom;
        return Array.from(new Set(source.map((b) => String(b.rating_sch || '').trim()).filter(Boolean)))
            .sort(naturalCompare);
    }, [view, projectBomRows, isoBom]);

    const filterClassOptions = useMemo(() => {
        const source = view === 'project' ? projectBomRows : isoBom;
        return Array.from(new Set(source.map((b) => String(b.class || '').trim()).filter(Boolean)))
            .sort(naturalCompare);
    }, [view, projectBomRows, isoBom]);

    const filterSpecsOptions = useMemo(() => {
        const source = view === 'project' ? projectBomRows : isoBom;
        return Array.from(new Set(source.map((b) => String(b.material_spec || '').trim()).filter(Boolean)))
            .sort(naturalCompare);
    }, [view, projectBomRows, isoBom]);

    const bomDrawingOptions = useMemo(() => {
        if (!form.project_id) return drawings;

        return drawings.filter((drawing) => String(drawing.project_id) === String(form.project_id));
    }, [drawings, form.project_id]);

    const stats = useMemo(() => {
        if (view === 'project') {
            const base = computeBomStats(drawingScopedIsoBom);
            return { ...base, totalItems: projectBomRows.length };
        }
        return computeBomStats(isoBom);
    }, [view, drawingScopedIsoBom, projectBomRows.length, isoBom]);

    const filteredProjectBom = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = projectBomRows.filter((b) => {
            const matchType = filterType === 'ALL' || b.component_type === filterType;
            const matchSize = filterSize === 'ALL' || String(b.size || '').trim() === filterSize;
            const matchSch = filterSch === 'ALL' || String(b.rating_sch || '').trim() === filterSch;
            const matchClass = filterClass === 'ALL' || String(b.class || '').trim() === filterClass;
            const matchSpecs = filterSpecs === 'ALL' || String(b.material_spec || '').trim() === filterSpecs;
            const matchSearch = !q
                || (b.component_type || '').toLowerCase().includes(q)
                || (b.material_spec || '').toLowerCase().includes(q)
                || (b.size || '').toLowerCase().includes(q)
                || (b.rating_sch || '').toLowerCase().includes(q)
                || (b.class || '').toLowerCase().includes(q)
                || (b.isometricSummary || '').toLowerCase().includes(q);
            return matchType && matchSize && matchSch && matchClass && matchSpecs && matchSearch;
        });
        return sortBomRows(filtered, sortState, (row) => row.isometricSortKey || row.isometricSummary || '');
    }, [projectBomRows, search, filterType, filterSize, filterSch, filterClass, filterSpecs, sortState]);

    const filteredBom = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = isoBom.filter((b) => {
            const matchType = filterType === 'ALL' || b.component_type === filterType;
            const matchSize = filterSize === 'ALL' || String(b.size || '').trim() === filterSize;
            const matchSch = filterSch === 'ALL' || String(b.rating_sch || '').trim() === filterSch;
            const matchClass = filterClass === 'ALL' || String(b.class || '').trim() === filterClass;
            const matchSpecs = filterSpecs === 'ALL' || String(b.material_spec || '').trim() === filterSpecs;
            const matchSearch = !q
                || (b.description || '').toLowerCase().includes(q)
                || (b.component_type || '').toLowerCase().includes(q)
                || (b.material_spec || '').toLowerCase().includes(q)
                || (b.size || '').toLowerCase().includes(q)
                || (b.rating_sch || '').toLowerCase().includes(q)
                || (b.class || '').toLowerCase().includes(q)
                || (b._isoLabel || '').toLowerCase().includes(q)
                || (b.material_standard?.code || '').toLowerCase().includes(q)
                || (b.tag_number || '').toLowerCase().includes(q);
            return matchType && matchSize && matchSch && matchClass && matchSpecs && matchSearch;
        });
        return sortBomRows(filtered, sortState, (row) => row._isoLabel || '');
    }, [isoBom, search, filterType, filterSize, filterSch, filterClass, filterSpecs, sortState]);

    const projectQtyTotals = useMemo(
        () => summarizeQtyTotals(filteredProjectBom, true),
        [filteredProjectBom]
    );

    const isoQtyTotals = useMemo(
        () => summarizeQtyTotals(filteredBom, false),
        [filteredBom]
    );

    const hasActiveFilterOrSort = (
        Boolean(search.trim())
        || filterDrawing !== 'ALL'
        || filterType !== 'ALL'
        || filterSize !== 'ALL'
        || filterSch !== 'ALL'
        || filterClass !== 'ALL'
        || filterSpecs !== 'ALL'
        || sortState.key !== 'default'
    );

    const resetAllFilters = () => {
        setSearch('');
        setFilterDrawing('ALL');
        setFilterType('ALL');
        setFilterSize('ALL');
        setFilterSch('ALL');
        setFilterClass('ALL');
        setFilterSpecs('ALL');
        setSortState({ key: 'default', dir: 'asc' });
    };

    const activeFilterLabel = useMemo(() => {
        const parts = [];
        if (selectedDrawing) parts.push(drawingLabel(selectedDrawing));
        if (filterType !== 'ALL') parts.push(filterType);
        if (filterSize !== 'ALL') parts.push(filterSize);
        if (filterSch !== 'ALL') parts.push(filterSch);
        if (filterClass !== 'ALL') parts.push(filterClass);
        if (filterSpecs !== 'ALL') parts.push(filterSpecs);
        if (sortState.key !== 'default') {
            const labels = {
                isometric: 'Isometric',
                item: 'Item',
                size: 'Size',
                sch: 'Sch',
                class: 'Class',
                specs: 'Specs',
                qty: 'Qty',
            };
            parts.push(`Sort ${labels[sortState.key] || sortState.key} ${sortState.dir === 'asc' ? '↑' : '↓'}`);
        }
        return parts.join(' · ');
    }, [selectedDrawing, filterType, filterSize, filterSch, filterClass, filterSpecs, sortState]);

    const activeProjectObj = useMemo(() => {
        const targetId = isProjectLocked(activeProjectId) ? activeProjectId : filterProject;
        if (!targetId || targetId === 'ALL') return null;
        return projects.find((p) => String(p.id) === String(targetId)) || null;
    }, [projects, activeProjectId, filterProject]);

    const exportCsvMto = () => {
        if (view === 'project') {
            if (filteredProjectBom.length === 0) {
                alert('Belum ada data komponen BOM untuk project ini.');
                return;
            }
            const headers = [
                'Isometric', 'Item', 'Size', 'Sch', 'Class', 'Specs', 'Total Qty', 'Unit', 'Jumlah Drawing', 'Weight (kg)',
                ...(SHOW_ENGINEERING_COST ? ['Total Amount (IDR)'] : []),
            ];
            const rows = filteredProjectBom.map((b) => [
                `"${(b.isometricSummary || '').replace(/"/g, '""')}"`,
                `"${(b.component_type || '').replace(/"/g, '""')}"`,
                `"${b.size || ''}"`,
                b.rating_sch || '',
                b.class || '',
                `"${(b.material_spec || '').replace(/"/g, '""')}"`,
                Number((b.totalQty || 0).toFixed(2)),
                b.unit || '',
                b.drawingCount || 0,
                b.totalWeight != null ? Number(b.totalWeight.toFixed(2)) : '',
                ...(SHOW_ENGINEERING_COST ? [b.totalPrice || 0] : []),
            ]);
            const safeProj = String(activeProjectObj?.job_no || activeProjectObj?.name || 'PROJECT').replace(/[^A-Za-z0-9_-]+/g, '_');
            const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
            const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.setAttribute('href', url);
            link.setAttribute('download', `MTO_BOM_PROJECT_${safeProj}_${localDate()}.csv`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            return;
        }

        if (filteredBom.length === 0) {
            alert('Belum ada data BOM untuk diekspor.');
            return;
        }

        const headers = [
            'Isometric', 'Desc Item', 'Type', 'Size', 'Sch', 'Class', 'Specs', 'Std Code', 'Qty', 'Unit', 'Weight (kg)',
            ...(SHOW_ENGINEERING_COST ? ['Unit Price (IDR)', 'Total Amount (IDR)'] : []),
            'Tag No',
        ];
        const rows = filteredBom.map((b) => [
            `"${(b._isoLabel || '').replace(/"/g, '""')}"`,
            `"${(b.description || '').replace(/"/g, '""')}"`,
            b.component_type || '',
            `"${b.size || ''}"`,
            b.rating_sch || '',
            b.class || '',
            `"${b.material_spec || ''}"`,
            b.material_standard?.code || '',
            b.qty || 0,
            normalizeUnitCode(b.unit || ''),
            b.weight_kg != null ? b.weight_kg : '',
            ...(SHOW_ENGINEERING_COST ? [b.unit_price || 0, b.total_price || 0] : []),
            b.tag_number || ''
        ]);

        const safeName = String(selectedDrawing?.drawing_no || activeProjectObj?.job_no || 'ALL_ISO').replace(/[^A-Za-z0-9_-]+/g, '_');
        const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `MTO_BOM_${safeName}_${localDate()}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleOpenModal = (item = null) => {
        setFormError('');
        if (item) {
            setEditingItem(item);
            setForm({
                spool_no: item.spool_no || 'SP-01',
                item_no: item.item_no || '1',
                component_type: item.component_type || 'Pipe',
                description: item.description || '',
                size: item.size || '4"',
                rating_sch: item.rating_sch || 'Sch 40',
                class: item.class || '',
                material_spec: item.material_spec || 'ASTM A106 Gr. B',
                material_standard_id: item.material_standard_id || '',
                qty: item.qty !== null && item.qty !== undefined && Number(item.qty) > 0 ? String(Number(item.qty)) : '',
                unit: normalizeUnitCode(item.unit || ''),
                unit_price: item.unit_price || 0,
                total_price: item.total_price || 0,
                tag_number: item.tag_number || '',
                drawing_id: item.drawing_id || '',
                project_id: item.project_id || ''
            });
        } else {
            setEditingItem(null);
            setForm({
                spool_no: 'SP-01',
                item_no: String(bomList.length + 1),
                component_type: 'Pipe',
                description: 'Pipe Seamless BE ASTM A106 Gr. B',
                size: '4"',
                rating_sch: 'Sch 40',
                class: '',
                material_spec: 'ASTM A106 Gr. B',
                material_standard_id: '',
                qty: 6.0,
                unit: 'meter',
                unit_price: 0,
                total_price: 0,
                tag_number: '',
                drawing_id: scopedDrawings[0]?.id || '',
                project_id: defaultProjectId(activeProjectId, filterProject, projects)
            });
        }
        setShowModal(true);
    };

    const applyBomStandard = (standard) => {
        if (!standard) {
            setForm((prev) => ({ ...prev, material_standard_id: '' }));
            return;
        }
        const isClassed = hasClassItem(standard.category);
        setForm((prev) => {
            const schedulePool = schedulesForSize(prev.size);
            const autoSchedule = matchOptionValue(standard.schedule, schedulePool) || matchOptionValue(standard.schedule, allSchedules);
            const nextComponent = standard.category || prev.component_type;
            const nextSpec = standard.specification || standard.code || prev.material_spec;
            return {
                ...prev,
                material_standard_id: standard.id,
                component_type: nextComponent,
                material_spec: nextSpec,
                rating_sch: autoSchedule || prev.rating_sch,
                class: isClassed ? matchOptionValue(standard.class, flangeClasses) : '',
                unit: defaultUnitForCategory(nextComponent, unitOptions) || prev.unit,
                description: buildBomDesc(nextComponent, nextSpec, prev.size) || prev.description,
            };
        });
    };

    const handleMasterSaved = (saved, created) => {
        if (!masterDialog) return;
        if (masterDialog.kind === 'size' || masterDialog.kind === 'schedule') {
            if (created) {
                setLocalPipeStandards((prev) => [...prev, saved]);
                onMasterAdded?.('pipe', saved);
            }
            setForm((prev) => {
                const nextSize = saved.nps || prev.size;
                const nextSch = saved.schedule && saved.schedule !== 'N/A' ? saved.schedule : prev.rating_sch;
                return {
                    ...prev,
                    size: nextSize,
                    rating_sch: nextSch,
                    description: buildBomDesc(prev.component_type, prev.material_spec, nextSize) || prev.description,
                };
            });
        } else {
            if (created) {
                setStandards((prev) => [...prev, saved]);
                onMasterAdded?.('material', saved);
            }
            applyBomStandard(saved);
        }
        setMasterDialog(null);
    };

    const handleSave = async (e) => {
        e.preventDefault();
        setFormError('');
        const computedDesc = buildBomDesc(form.component_type, form.material_spec, form.size) || form.description;
        if (!String(computedDesc || '').trim() || !String(form.component_type || '').trim()) {
            setFormError('Pilih Material Standard terlebih dahulu.');
            return;
        }
        if (!String(form.size || '').trim()) {
            setFormError('Size (NPS) wajib dipilih.');
            return;
        }
        const parsedQty = parseFloat(form.qty);
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
            setFormError('Qty wajib diisi dan lebih dari 0.');
            return;
        }
        if (!String(form.unit || '').trim()) {
            setFormError('Satuan wajib dipilih.');
            return;
        }

        const payload = editingItem?.iso_material_key
            ? {
                qty: parsedQty,
                unit: normalizeUnitCode(form.unit),
                tag_number: form.tag_number || null,
                ...(SHOW_ENGINEERING_COST ? {
                    unit_price: form.unit_price || 0,
                    total_price: form.total_price || Math.round(parsedQty * (form.unit_price || 0)),
                } : {}),
            }
            : {
                ...form,
                qty: parsedQty,
                unit: normalizeUnitCode(form.unit),
                description: computedDesc,
                class: hasClassItem(form.component_type) ? (form.class || null) : null,
                total_price: form.total_price || Math.round(parsedQty * (form.unit_price || 0)),
                material_standard_id: form.material_standard_id || null,
                drawing_id: form.drawing_id || null,
                project_id: form.project_id || null,
            };

        setFormLoading(true);
        try {
            if (editingItem) {
                await api.put(`/bill-of-materials/${editingItem.id}`, payload);
                if (onToast) onToast('Item BOM / MTO berhasil diperbarui.');
            } else {
                await api.post('/bill-of-materials', payload);
                if (onToast) onToast('Item BOM / MTO berhasil ditambahkan.');
            }
            setShowModal(false);
            loadData();
        } catch (err) {
            setFormError(err.message || 'Gagal menyimpan data BOM.');
        } finally {
            setFormLoading(false);
        }
    };

    const handleDelete = async (id) => {
        if (!(await confirmDelete('Hapus item material ini dari BOM?'))) return;
        setDeleteError('');
        try {
            await api.del(`/bill-of-materials/${id}`);
            if (onToast) onToast('Item BOM berhasil dihapus.');
            loadData();
        } catch (err) {
            setDeleteError(err.message || 'Gagal menghapus data.');
        }
    };

    const handleGenerateBom = async (e) => {
        e.preventDefault();
        if (!selectedGenDrawingId) {
            alert('Pilih drawing isometrik terlebih dahulu.');
            return;
        }
        setGenerating(true);
        try {
            // Preview dulu: tampilkan berapa baris dibuat dan berapa baris auto
            // lama yang akan diganti, supaya user tahu dampaknya sebelum commit.
            const preview = await api.post(`/drawings/${selectedGenDrawingId}/generate-bom?preview=1`, {});
            const proceed = window.confirm(
                `${preview.message || 'Preview generate BOM siap.'}\n\nLanjutkan generate? Baris auto lama akan diganti.`
            );
            if (!proceed) return;

            const res = await api.post(`/drawings/${selectedGenDrawingId}/generate-bom`, {});
            if (onToast) onToast(res.message || 'BOM berhasil dibuat otomatis.');
            setShowGenModal(false);
            loadData();
        } catch (err) {
            alert(err.message || 'Gagal membuat BOM otomatis.');
        } finally {
            setGenerating(false);
        }
    };

    const loadTemplates = useCallback(async () => {
        setTemplateLoading(true);
        try {
            const data = await api.get('/piping-class-templates');
            setTemplates(Array.isArray(data) ? data : []);
        } catch (err) {
            notify(err.message || 'Gagal memuat template piping class.');
        } finally {
            setTemplateLoading(false);
        }
    }, []);

    const handleSaveTemplate = async (e) => {
        e.preventDefault();
        setTemplateError('');

        if (!templateForm.piping_class.trim() || !templateForm.component_type.trim() || !templateForm.description.trim()) {
            setTemplateError('Piping class, jenis komponen, dan deskripsi wajib diisi.');
            return;
        }

        try {
            await api.post('/piping-class-templates', {
                ...templateForm,
                material_standard_id: templateForm.material_standard_id || null,
                ratio_formula: parseFloat(templateForm.ratio_formula) || 0,
            });
            if (onToast) onToast('Template komponen piping class berhasil ditambahkan.');
            setTemplateForm((prev) => ({ ...prev, description: '', material_spec: '', default_rating_sch: '' }));
            loadTemplates();
        } catch (err) {
            setTemplateError(err.message || 'Gagal menyimpan template komponen.');
        }
    };

    const handleDeleteTemplate = async (id) => {
        if (!window.confirm('Hapus template komponen ini dari piping class?')) return;
        try {
            await api.del(`/piping-class-templates/${id}`);
            if (onToast) onToast('Template komponen berhasil dihapus.');
            loadTemplates();
        } catch (err) {
            alert(err.message || 'Gagal menghapus template komponen.');
        }
    };

    const handleOpenClassModal = () => {
        setTemplateError('');
        setShowClassModal(true);
        loadTemplates();
    };

    return (
        <div>
            {/* Header & Action Toolbar */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                <div>
                    <h2 className="h4 fw-bold text-dark mb-1">Bill of Material (BOM / MTO)</h2>
                    <p className="pcm-cell-sub mb-0">
                        Daftar rincian kebutuhan material (Material Take Off) per spool dan isometrik: pipa, fitting, flange, valve, baut, dan gasket.
                    </p>
                </div>
                {canEdit && (
                    <div className="d-flex flex-wrap gap-2">
                        <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2"
                            style={{ borderRadius: '6px' }}
                            onClick={handleOpenClassModal}
                        >
                            Master Piping Class
                        </button>
                        <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1.5"
                            style={{ borderRadius: '6px' }}
                            onClick={exportCsvMto}
                            title="Ekspor daftar kebutuhan material ke CSV untuk Purchasing"
                        >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="7 10 12 15 17 10" />
                                <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                            Ekspor MTO (CSV)
                        </button>
                        <button
                            type="button"
                            className="btn btn-primary btn-sm fw-bold px-3 py-2"
                            style={{ borderRadius: '6px' }}
                            onClick={() => {
                                if (view === 'project') {
                                    setView('iso');
                                    setSortState({ key: 'default', dir: 'asc' });
                                    return;
                                }
                                const drawing = selectedDrawing || (drawingOptions.length === 1 ? drawingOptions[0] : null);
                                if (drawing) onOpenDrawing?.(drawing);
                                else notify('Pilih satu Isometric pada filter terlebih dahulu.');
                            }}
                        >
                            {view === 'project' ? 'Lihat BOM per Isometric' : 'Kelola material di Isometric'}
                        </button>
                    </div>
                )}
            </div>

            {/* Navigasi 2 Tab: Rekap BOM Project (Semua Isometric) | BOM per Isometric */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex flex-wrap align-items-center gap-2" role="tablist" aria-label="Tampilan Bill of Materials">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'project'}
                        style={tabButtonStyle(view === 'project')}
                        onClick={() => {
                            setView('project');
                            setFilterType('ALL');
                            setFilterSize('ALL');
                            setFilterSch('ALL');
                            setFilterClass('ALL');
                            setFilterSpecs('ALL');
                            setSortState({ key: 'default', dir: 'asc' });
                        }}
                    >
                        Rekap BOM Project ({projectBomRows.length})
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={view === 'iso'}
                        style={tabButtonStyle(view === 'iso')}
                        onClick={() => {
                            setView('iso');
                            setFilterType('ALL');
                            setFilterSize('ALL');
                            setFilterSch('ALL');
                            setFilterClass('ALL');
                            setFilterSpecs('ALL');
                            setSortState({ key: 'default', dir: 'asc' });
                        }}
                    >
                        BOM per Isometric ({isoBom.length})
                    </button>
                </div>
            </div>

            {view === 'iso' && isoBom.some((b) => b.needs_review) && <div className="alert alert-warning">Kebutuhan ISO berubah pada material yang sudah dikeluarkan gudang. BOM lama dipertahankan. Tinjau pengeluaran terkait sebelum menyinkronkan kembali lewat Isometric.</div>}
            {(() => {
                const targetRows = view === 'project' ? scopedIsoBom : isoBom;
                const pendingCount = targetRows.filter((b) => Number(b.qty || 0) <= 0 || !String(b.unit || '').trim()).length;
                return pendingCount > 0 ? (
                    <div className="alert alert-warning py-2 small mb-3" role="status">
                        {view === 'project'
                            ? <>Ada <strong>{pendingCount} baris material</strong> di project ini yang <strong>Qty &amp; Satuannya belum diisi</strong> pada BOM per Drawing.</>
                            : <>Ada <strong>{pendingCount} item</strong> dari Isometric yang <strong>Qty &amp; Satuannya belum diisi</strong>. Klik ikon edit pada baris terkait untuk melengkapi.</>}
                    </div>
                ) : null;
            })()}
            {deleteError && (
                <div role="alert" className="alert alert-danger py-2 small mb-3">{deleteError}</div>
            )}

            {/* Metric Summary Cards */}
            <div className="row g-3 mb-4">
                <div className={SHOW_ENGINEERING_COST ? 'col-6 col-md-2' : 'col-6 col-md-3'} style={SHOW_ENGINEERING_COST ? { flex: '1 1 20%' } : undefined}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">{view === 'project' ? 'Total Komponen Project' : 'Total BOM Parts'}</span>
                        <strong className="pcm-tile__value pcm-tile__value--primary">{stats.totalItems}</strong>
                        <span className="pcm-tile__unit">{view === 'project' ? 'unique items' : 'registered items'}</span>
                    </div>
                </div>
                <div className={SHOW_ENGINEERING_COST ? 'col-6 col-md-2' : 'col-6 col-md-3'} style={SHOW_ENGINEERING_COST ? { flex: '1 1 20%' } : undefined}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Total Pipe Length</span>
                        <strong className="pcm-tile__value text-success">{stats.totalPipe.toFixed(1)}</strong>
                        <span className="pcm-tile__unit">meters</span>
                    </div>
                </div>
                <div className={SHOW_ENGINEERING_COST ? 'col-6 col-md-2' : 'col-6 col-md-3'} style={SHOW_ENGINEERING_COST ? { flex: '1 1 20%' } : undefined}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Fitting &amp; Flange</span>
                        <strong className="pcm-tile__value">{stats.totalFittings}</strong>
                        <span className="pcm-tile__unit">pcs</span>
                    </div>
                </div>
                <div className={SHOW_ENGINEERING_COST ? 'col-6 col-md-2' : 'col-6 col-md-3'} style={SHOW_ENGINEERING_COST ? { flex: '1 1 20%' } : undefined}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">Valve &amp; Accessories</span>
                        <strong className="pcm-tile__value text-dark">{stats.totalValves}</strong>
                        <span className="pcm-tile__unit">units</span>
                    </div>
                </div>
                {SHOW_ENGINEERING_COST && (
                    <div className="col-12 col-md-3" style={{ flex: '1 1 20%' }}>
                        <div className="pcm-tile">
                            <span className="pcm-tile__label">Total Material Cost</span>
                            <strong className="pcm-tile__value text-primary">{formatRupiah(stats.totalAmount)}</strong>
                            <span className="pcm-tile__unit">MTO estimate</span>
                        </div>
                    </div>
                )}
            </div>

            {/* Filter Toolbar */}
            <div className="pcm-filter-bar">
                <div className="pcm-filter-search">
                    <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="Cari komponen, deskripsi, spesifikasi, tag number..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                {!isProjectLocked(activeProjectId) && (
                    <PcmSelect
                        value={filterProject}
                        onChange={(e) => setFilterProject(e.target.value)}
                        style={{ width: 'auto' }}
                        searchable={false}
                    >
                        <option value="ALL">Project</option>
                        {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.client ? `[${p.client}] ` : ''}{p.name} (JOB: {p.job_no || '-'})
                            </option>
                        ))}
                    </PcmSelect>
                )}
                {/* Filter Isometric Drawing (aktif di Rekap BOM Project maupun BOM per Isometric) */}
                <PcmSelect
                    value={filterDrawing}
                    onChange={(e) => setFilterDrawing(e.target.value)}
                    style={{ width: 'auto', minWidth: 200 }}
                    ariaLabel="Filter Isometric Drawing"
                    searchable
                    menuAlign="right"
                    menuWidth={340}
                >
                    <option value="ALL">Semua Isometric</option>
                    {drawingOptions.map((d) => (
                        <option key={d.id} value={d.id}>
                            {drawingLabel(d)}
                        </option>
                    ))}
                </PcmSelect>
                {hasActiveFilterOrSort && (
                    <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm fw-semibold"
                        onClick={resetAllFilters}
                        title="Reset semua filter dan urutan"
                    >
                        Reset
                    </button>
                )}
            </div>

            {/* Table */}
            {view === 'project' ? (
                <div className="pcm-card">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom bg-light" style={{ fontSize: '0.9375rem' }}>
                        <div className="text-muted">
                            Project:{' '}
                            <span className="fw-bold text-dark">
                                {activeProjectObj ? `${activeProjectObj.job_no ? `${activeProjectObj.job_no} · ` : ''}${activeProjectObj.name}` : 'Semua Project'}
                            </span>
                            {selectedDrawing ? ` · Isometric ${drawingLabel(selectedDrawing)}` : ' · Rekap total komponen seluruh Isometric Drawing'}
                        </div>
                        <div className="d-flex flex-wrap align-items-center gap-2 text-muted fw-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                            <span>{filteredProjectBom.length} komponen</span>
                            {projectQtyTotals.unitTotals.length > 0 && (
                                <span>
                                    · Total QTY:{' '}
                                    <strong className="text-dark">
                                        {projectQtyTotals.unitTotals.map((t) => `${fmtBomNum(t.qty)} ${t.unit}`).join(' · ')}
                                    </strong>
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: SHOW_ENGINEERING_COST ? '960px' : '820px', fontSize: '0.975rem' }}>
                            <thead>
                                <tr>
                                    <th className="ps-3 py-3" style={{ width: SHOW_ENGINEERING_COST ? '22%' : '26%' }}>
                                        <ColumnFilterHeader label="Item" colKey="p-item" sortKey="item" sortState={sortState} onSetSort={setSortState} filterValue={filterType} onChangeFilter={setFilterType} options={typeOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '9%' : '10%' }}>
                                        <ColumnFilterHeader label="Size" colKey="p-size" sortKey="size" sortState={sortState} onSetSort={setSortState} filterValue={filterSize} onChangeFilter={setFilterSize} options={filterSizeOptions} ascLabel="Kecil → Besar" descLabel="Besar → Kecil" openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '10%' : '11%' }}>
                                        <ColumnFilterHeader label="Sch" colKey="p-sch" sortKey="sch" sortState={sortState} onSetSort={setSortState} filterValue={filterSch} onChangeFilter={setFilterSch} options={filterSchOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '11%' : '12%' }}>
                                        <ColumnFilterHeader label="Class" colKey="p-class" sortKey="class" sortState={sortState} onSetSort={setSortState} filterValue={filterClass} onChangeFilter={setFilterClass} options={filterClassOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    <th className="py-3" style={{ width: SHOW_ENGINEERING_COST ? '21%' : '26%' }}>
                                        <ColumnFilterHeader label="Specs" colKey="p-specs" sortKey="specs" sortState={sortState} onSetSort={setSortState} filterValue={filterSpecs} onChangeFilter={setFilterSpecs} options={filterSpecsOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    <th className="py-3 text-start" style={{ width: SHOW_ENGINEERING_COST ? '13%' : '15%' }}>
                                        <ColumnFilterHeader label="Qty" colKey="p-qty" sortKey="qty" sortState={sortState} onSetSort={setSortState} ascLabel="Terkecil → Terbesar" descLabel="Terbesar → Terkecil" openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                    </th>
                                    {SHOW_ENGINEERING_COST && <th className="py-3 text-end" style={{ width: '14%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Estimated Cost</span></th>}
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={SHOW_ENGINEERING_COST ? 7 : 6} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Memuat data Bill of Materials...
                                        </td>
                                    </tr>
                                ) : filteredProjectBom.length === 0 ? (
                                    <tr>
                                        <td colSpan={SHOW_ENGINEERING_COST ? 7 : 6} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                            Belum ada komponen BOM yang cocok dengan filter ini.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredProjectBom.map((row) => (
                                        <tr key={row.key}>
                                            <td className="ps-3 py-2">
                                                <div className="fw-semibold text-dark" style={{ fontSize: '0.975rem' }}>
                                                    {row.component_type || '-'}
                                                </div>
                                                {row.drawingCount > 0 && (
                                                    <div className="text-muted text-truncate" style={{ fontSize: '0.8rem', maxWidth: 260 }} title={row.isometricSummary}>
                                                        {row.drawingCount === 1
                                                            ? (row.isometricSortKey || '1 ISO')
                                                            : `${row.drawingCount} Isometric${row.isometricSummary ? ` · ${row.isometricSummary}` : ''}`}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="text-center fw-bold text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                                {row.size || '-'}
                                            </td>
                                            <td className="text-center text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                                {row.rating_sch || <span className="text-muted">-</span>}
                                            </td>
                                            <td className="text-center text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                                {row.class || <span className="text-muted">-</span>}
                                            </td>
                                            <td>
                                                <div className="fw-semibold text-dark" style={{ fontSize: '0.975rem' }}>
                                                    {row.material_spec || '-'}
                                                </div>
                                            </td>
                                            <td className="text-start" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                {row.totalQty > 0 && row.unit ? (
                                                    <div className="fw-bold text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                        {fmtBomNum(row.totalQty)} {row.unit}
                                                    </div>
                                                ) : (
                                                    <span className="text-muted" style={{ fontSize: '0.925rem' }}>Belum diisi</span>
                                                )}
                                                {row.pendingCount > 0 && (
                                                    <div className="text-muted" style={{ fontSize: '0.825rem' }}>
                                                        {row.pendingCount} drawing belum isi qty
                                                    </div>
                                                )}
                                                {row.totalWeight != null && (
                                                    <div className="text-muted" style={{ fontSize: '0.825rem' }}>
                                                        {row.totalWeight.toFixed(1)} kg
                                                    </div>
                                                )}
                                            </td>
                                            {SHOW_ENGINEERING_COST && (
                                                <td className="text-end" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                    <div className="fw-bold text-primary" style={{ fontSize: '0.975rem' }}>
                                                        {row.totalPrice ? formatRupiah(row.totalPrice) : '-'}
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                    ))
                                )}
                            </tbody>
                            {!loading && filteredProjectBom.length > 0 && (
                                <tfoot>
                                    <tr className="bg-light fw-bold" style={{ borderTop: '2px solid #cbd5e1', fontVariantNumeric: 'tabular-nums' }}>
                                        <td className="pe-3 py-3 text-end text-dark" colSpan={5} style={{ fontSize: '0.975rem' }}>
                                            TOTAL QTY{activeFilterLabel ? ` (${activeFilterLabel})` : ''} :
                                        </td>
                                        <td className="py-3 text-start text-primary" style={{ fontSize: '0.975rem' }}>
                                            {projectQtyTotals.unitTotals.length > 0 ? (
                                                projectQtyTotals.unitTotals.map((t) => (
                                                    <div key={t.unit} className="text-nowrap">
                                                        {fmtBomNum(t.qty)} {t.unit}
                                                    </div>
                                                ))
                                            ) : (
                                                <span className="text-muted fw-normal">Belum ada qty terisi</span>
                                            )}
                                            {projectQtyTotals.totalWeight != null && (
                                                <div className="text-muted fw-semibold" style={{ fontSize: '0.825rem' }}>
                                                    {projectQtyTotals.totalWeight.toFixed(1)} kg
                                                </div>
                                            )}
                                        </td>
                                        {SHOW_ENGINEERING_COST && (
                                            <td className="py-3 text-end text-primary text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                {projectQtyTotals.totalPrice ? formatRupiah(projectQtyTotals.totalPrice) : '-'}
                                            </td>
                                        )}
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
                        {selectedDrawing ? (
                            <>
                                Isometric:{' '}
                                <span className="fw-bold text-dark">{drawingLabel(selectedDrawing)}</span>
                                {selectedDrawing.line_no ? ` · ${selectedDrawing.line_no}` : ''}
                                {selectedDrawing.title ? ` — ${selectedDrawing.title}` : ''}
                            </>
                        ) : (
                            <>
                                Project:{' '}
                                <span className="fw-bold text-dark">
                                    {activeProjectObj ? `${activeProjectObj.job_no ? `${activeProjectObj.job_no} · ` : ''}${activeProjectObj.name}` : 'Semua Project'}
                                </span>
                                {' · Detail BOM seluruh Isometric Drawing'}
                            </>
                        )}
                    </div>
                    <div className="d-flex flex-wrap align-items-center gap-2 text-muted fw-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        <span>{filteredBom.length} item</span>
                        {isoQtyTotals.unitTotals.length > 0 && (
                            <span>
                                · Total QTY:{' '}
                                <strong className="text-dark">
                                    {isoQtyTotals.unitTotals.map((t) => `${fmtBomNum(t.qty)} ${t.unit}`).join(' · ')}
                                </strong>
                            </span>
                        )}
                    </div>
                </div>
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: SHOW_ENGINEERING_COST ? '960px' : '820px', fontSize: '0.975rem' }}>
                        <thead>
                            <tr>
                                <th className="ps-3 py-3" style={{ width: SHOW_ENGINEERING_COST ? '20%' : '23%' }}>
                                    <ColumnFilterHeader label="Item" colKey="i-item" sortKey="item" sortState={sortState} onSetSort={setSortState} filterValue={filterType} onChangeFilter={setFilterType} options={typeOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '8%' : '9%' }}>
                                    <ColumnFilterHeader label="Size" colKey="i-size" sortKey="size" sortState={sortState} onSetSort={setSortState} filterValue={filterSize} onChangeFilter={setFilterSize} options={filterSizeOptions} ascLabel="Kecil → Besar" descLabel="Besar → Kecil" openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '9%' : '10%' }}>
                                    <ColumnFilterHeader label="Sch" colKey="i-sch" sortKey="sch" sortState={sortState} onSetSort={setSortState} filterValue={filterSch} onChangeFilter={setFilterSch} options={filterSchOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                <th className="py-3 text-center" style={{ width: SHOW_ENGINEERING_COST ? '10%' : '11%' }}>
                                    <ColumnFilterHeader label="Class" colKey="i-class" sortKey="class" sortState={sortState} onSetSort={setSortState} filterValue={filterClass} onChangeFilter={setFilterClass} options={filterClassOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                <th className="py-3" style={{ width: SHOW_ENGINEERING_COST ? '19%' : '24%' }}>
                                    <ColumnFilterHeader label="Specs" colKey="i-specs" sortKey="specs" sortState={sortState} onSetSort={setSortState} filterValue={filterSpecs} onChangeFilter={setFilterSpecs} options={filterSpecsOptions} openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                <th className="py-3 text-start" style={{ width: SHOW_ENGINEERING_COST ? '11%' : '13%' }}>
                                    <ColumnFilterHeader label="Qty" colKey="i-qty" sortKey="qty" sortState={sortState} onSetSort={setSortState} ascLabel="Terkecil → Terbesar" descLabel="Terbesar → Terkecil" openMenuKey={openHeaderMenu} setOpenMenuKey={setOpenHeaderMenu} />
                                </th>
                                {SHOW_ENGINEERING_COST && <th className="py-3 text-end" style={{ width: '13%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Estimated Cost</span></th>}
                                {canEdit && <th className="py-3 text-center" style={{ width: '10%' }}><span style={{ fontSize: '0.95rem', fontWeight: 700 }}>Aksi</span></th>}
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={(SHOW_ENGINEERING_COST ? 7 : 6) + (canEdit ? 1 : 0)} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                        Memuat data Bill of Materials...
                                    </td>
                                </tr>
                            ) : filteredBom.length === 0 ? (
                                <tr>
                                    <td colSpan={(SHOW_ENGINEERING_COST ? 7 : 6) + (canEdit ? 1 : 0)} className="text-center py-4 text-muted" style={{ fontSize: '0.975rem' }}>
                                        Belum ada item BOM yang cocok dengan filter ini.
                                    </td>
                                </tr>
                            ) : (
                                filteredBom.map((b) => {
                                    const canonicalUnit = normalizeUnitCode(b.unit);
                                    return (
                                    <tr key={b.id}>
                                        <td className="ps-3 py-2">
                                            <div className="fw-semibold text-dark" style={{ fontSize: '0.975rem' }}>
                                                {b.component_type || b.description || '-'}
                                            </div>
                                            {!selectedDrawing && b._isoLabel && (
                                                <div className="text-muted" style={{ fontSize: '0.8rem' }}>
                                                    {[b._isoLabel, b.spool_no].filter(Boolean).join(' · ')}
                                                </div>
                                            )}
                                            {b.needs_review && (
                                                <div className="mt-0.5">
                                                    <span
                                                        className="pcm-chip fw-semibold border"
                                                        style={{ backgroundColor: '#fef3c7', borderColor: '#fcd34d', color: '#92400e', fontSize: '0.75rem', padding: '0.15rem 0.5rem' }}
                                                        title="Kebutuhan ISO berubah setelah pengeluaran gudang"
                                                    >
                                                        Perlu tinjau
                                                    </span>
                                                </div>
                                            )}
                                        </td>
                                        <td className="text-center fw-bold text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                            {b.size || '-'}
                                        </td>
                                        <td className="text-center text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                            {b.rating_sch || <span className="text-muted">-</span>}
                                        </td>
                                        <td className="text-center text-dark text-nowrap" style={{ fontSize: '0.975rem', fontVariantNumeric: 'tabular-nums' }}>
                                            {b.class || <span className="text-muted">-</span>}
                                        </td>
                                        <td>
                                            <div className="fw-semibold text-dark" style={{ fontSize: '0.975rem' }}>
                                                {b.material_spec || '-'}
                                            </div>
                                        </td>
                                        <td className="text-start" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                            {(Number(b.qty || 0) <= 0 || !canonicalUnit) ? (
                                                <button
                                                    type="button"
                                                    className="btn btn-primary btn-sm fw-semibold py-1 px-2"
                                                    style={{ fontSize: '0.85rem' }}
                                                    onClick={() => handleOpenModal(b)}
                                                    disabled={!canEdit}
                                                >
                                                    Isi Qty
                                                </button>
                                            ) : (
                                                <div className="fw-bold text-dark text-nowrap" style={{ fontSize: '0.975rem' }}>
                                                    {fmtBomNum(b.qty)} {canonicalUnit}
                                                </div>
                                            )}
                                            {b.weight_kg != null && (
                                                <div className="text-muted" style={{ fontSize: '0.825rem' }}>
                                                    {parseFloat(b.weight_kg).toFixed(1)} kg
                                                    {b.od_mm != null && b.wall_mm != null && ` (Ø${b.od_mm})`}
                                                </div>
                                            )}
                                        </td>
                                        {SHOW_ENGINEERING_COST && (
                                            <td className="text-end" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                <div className="fw-bold text-primary" style={{ fontSize: '0.975rem' }}>
                                                    {b.total_price ? formatRupiah(b.total_price) : (b.unit_price ? formatRupiah(parseFloat(b.qty || 1) * parseFloat(b.unit_price)) : '-')}
                                                </div>
                                                {b.unit_price > 0 && (
                                                    <div className="text-muted" style={{ fontSize: '0.825rem' }}>
                                                        @{formatRupiah(b.unit_price)}/{canonicalUnit}
                                                    </div>
                                                )}
                                            </td>
                                        )}
                                        {canEdit && (
                                            <td className="text-center text-nowrap pcm-action-cell">
                                                <ActionGroup>
                                                    <EditAction onClick={() => handleOpenModal(b)} title={b.iso_material_key ? 'Isi Qty & Satuan / Ubah' : 'Ubah'} />
                                                    {!b.iso_material_key && <DeleteAction onClick={() => handleDelete(b.id)} title="Hapus" />}
                                                </ActionGroup>
                                            </td>
                                        )}
                                    </tr>
                                    );
                                })
                            )}
                        </tbody>
                        {!loading && filteredBom.length > 0 && (
                            <tfoot>
                                <tr className="bg-light fw-bold" style={{ borderTop: '2px solid #cbd5e1', fontVariantNumeric: 'tabular-nums' }}>
                                    <td className="pe-3 py-3 text-end text-dark" colSpan={5} style={{ fontSize: '0.975rem' }}>
                                        TOTAL QTY{activeFilterLabel ? ` (${activeFilterLabel})` : ''} :
                                    </td>
                                    <td className="py-3 text-start text-primary" style={{ fontSize: '0.975rem' }}>
                                        {isoQtyTotals.unitTotals.length > 0 ? (
                                            isoQtyTotals.unitTotals.map((t) => (
                                                <div key={t.unit} className="text-nowrap">
                                                    {fmtBomNum(t.qty)} {t.unit}
                                                </div>
                                            ))
                                        ) : (
                                            <span className="text-muted fw-normal">Belum ada qty terisi</span>
                                        )}
                                        {isoQtyTotals.totalWeight != null && (
                                            <div className="text-muted fw-semibold" style={{ fontSize: '0.825rem' }}>
                                                {isoQtyTotals.totalWeight.toFixed(1)} kg
                                            </div>
                                        )}
                                    </td>
                                    {SHOW_ENGINEERING_COST && (
                                        <td className="py-3 text-end text-primary text-nowrap" style={{ fontSize: '0.975rem' }}>
                                            {isoQtyTotals.totalPrice ? formatRupiah(isoQtyTotals.totalPrice) : '-'}
                                        </td>
                                    )}
                                    {canEdit && <td />}
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            </div>
            )}

            {/* Modal Master Piping Class */}
            {showClassModal && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
                    <div className="modal-dialog modal-dialog-centered modal-xl">
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header">
                                <div>
                                    <h5 className="modal-title fw-bold">Master Komponen Piping Class</h5>
                                    <div className="text-muted small">
                                        Template ini menjadi dasar perhitungan otomatis BOM/MTO dari isometrik drawing.
                                    </div>
                                </div>
                                <button type="button" className="btn-close" onClick={() => setShowClassModal(false)}></button>
                            </div>
                            <div className="modal-body">
                                {templateError && (
                                    <div className="alert alert-danger py-2 small mb-3">{templateError}</div>
                                )}

                                <form onSubmit={handleSaveTemplate} className="row g-2 align-items-end mb-4">
                                    <div className="col-6 col-md-2">
                                        <label className="form-label small fw-bold mb-1">Piping Class *</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="A1A"
                                            value={templateForm.piping_class}
                                            onChange={(e) => setTemplateForm({ ...templateForm, piping_class: e.target.value })}
                                            required
                                        />
                                    </div>
                                    <div className="col-6 col-md-3">
                                        <label className="form-label small fw-bold mb-1">Component Type *</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="Elbow 90 LR"
                                            value={templateForm.component_type}
                                            onChange={(e) => setTemplateForm({ ...templateForm, component_type: e.target.value })}
                                            required
                                        />
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <label className="form-label small fw-bold mb-1">Description *</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="Elbow 90 Deg Long Radius BW ASTM A234 WPB"
                                            value={templateForm.description}
                                            onChange={(e) => setTemplateForm({ ...templateForm, description: e.target.value })}
                                            required
                                        />
                                    </div>
                                    <div className="col-6 col-md-2">
                                        <label className="form-label small fw-bold mb-1">Rating / Sch</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="Sch 40"
                                            value={templateForm.default_rating_sch}
                                            onChange={(e) => setTemplateForm({ ...templateForm, default_rating_sch: e.target.value })}
                                        />
                                    </div>
                                    <div className="col-6 col-md-3">
                                        <label className="form-label small fw-bold mb-1">Material Spec</label>
                                        <input
                                            type="text"
                                            className="form-control form-control-sm"
                                            placeholder="ASTM A234 WPB"
                                            value={templateForm.material_spec}
                                            onChange={(e) => setTemplateForm({ ...templateForm, material_spec: e.target.value })}
                                        />
                                    </div>
                                    <div className="col-12 col-md-3">
                                        <label className="form-label small fw-bold mb-1">Material Standard Code</label>
                                        <PcmSelect
                                            value={templateForm.material_standard_id}
                                            onChange={(e) => setTemplateForm({ ...templateForm, material_standard_id: e.target.value })}
                                        >
                                            <option value="">Tanpa kode standar</option>
                                            {standards.map((standard) => (
                                                <option key={standard.id} value={standard.id}>
                                                    {standard.code}
                                                </option>
                                            ))}
                                        </PcmSelect>
                                    </div>
                                    <div className="col-6 col-md-2">
                                        <label className="form-label small fw-bold mb-1">Unit</label>
                                        <PcmSelect
                                            value={templateForm.unit}
                                            onChange={(e) => setTemplateForm({ ...templateForm, unit: e.target.value })}
                                        >
                                            {unitOptions.map((u) => (
                                                <option key={u.value} value={u.value}>{u.label}</option>
                                            ))}
                                        </PcmSelect>
                                    </div>
                                    <div className="col-6 col-md-2">
                                        <label className="form-label small fw-bold mb-1">Calculation Basis</label>
                                        <PcmSelect
                                            value={templateForm.basis}
                                            onChange={(e) => setTemplateForm({ ...templateForm, basis: e.target.value })}
                                        >
                                            <option value="PER_JOINT">Per Joint</option>
                                            <option value="PER_DI">Per Dia-Inch</option>
                                            <option value="FIXED">Fixed</option>
                                        </PcmSelect>
                                    </div>
                                    <div className="col-6 col-md-2">
                                        <label className="form-label small fw-bold mb-1">Ratio</label>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            className="form-control form-control-sm"
                                            value={templateForm.ratio_formula}
                                            onChange={(e) => setTemplateForm({ ...templateForm, ratio_formula: e.target.value })}
                                        />
                                    </div>
                                    <div className="col-6 col-md-2">
                                        <button type="submit" className="btn btn-primary btn-sm fw-bold w-100">
                                            + Tambah
                                        </button>
                                    </div>
                                </form>

                                <div className="table-responsive" style={{ maxHeight: '320px' }}>
                                    <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: '0.82rem' }}>
                                        <thead className="table-light text-uppercase text-muted" style={{ fontSize: '0.7rem' }}>
                                            <tr>
                                                <th>Class</th>
                                                <th>Component</th>
                                                <th>Description</th>
                                                <th>Sch / Rating</th>
                                                <th>Material</th>
                                                <th>Unit</th>
                                                <th>Basis</th>
                                                <th>Ratio</th>
                                                <th className="text-center">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {templateLoading ? (
                                                <tr>
                                                    <td colSpan={9} className="text-center py-3 text-muted">Memuat template...</td>
                                                </tr>
                                            ) : templates.length === 0 ? (
                                                <tr>
                                                    <td colSpan={9} className="text-center py-3 text-muted">
                                                        Belum ada template. Tambahkan komponen di atas agar generate BOM memakai master ini.
                                                    </td>
                                                </tr>
                                            ) : (
                                                templates.map((template) => (
                                                    <tr key={template.id}>
                                                        <td className="font-monospace fw-semibold">{template.piping_class}</td>
                                                        <td>{template.component_type}</td>
                                                        <td className="small">{template.description}</td>
                                                        <td className="small">{template.default_rating_sch || '-'}</td>
                                                        <td className="small">{template.material_spec || '-'}</td>
                                                        <td>{template.unit}</td>
                                                        <td className="small">{template.basis}</td>
                                                        <td>{parseFloat(template.ratio_formula).toFixed(2)}</td>
                                                        <td className="text-center text-nowrap pcm-action-cell">
                                                            <ActionGroup>
                                                                <DeleteAction onClick={() => handleDeleteTemplate(template.id)} title="Hapus" />
                                                            </ActionGroup>
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowClassModal(false)}>
                                    Tutup
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Generate BOM Otomatis */}
            {showGenModal && (
                <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content border-0 shadow">
                            <form onSubmit={handleGenerateBom}>
                                <div className="modal-header">
                                    <h5 className="modal-title fw-bold">Generate BOM Otomatis dari Drawing</h5>
                                    <button type="button" className="btn-close" onClick={() => setShowGenModal(false)}></button>
                                </div>
                                <div className="modal-body">
                                    <p className="text-muted small">
                                        Sistem akan membaca nomor line dan piping class dari isometrik drawing yang dipilih, lalu menghitung kuantitas material (MTO) berdasarkan spesifikasi kelas pipa dan ukuran drawing.
                                    </p>
                                    <div className="mb-3">
                                        <label className="form-label small fw-bold">Pilih Isometrik Drawing *</label>
                                        <PcmSelect
                                            
                                            value={selectedGenDrawingId}
                                            onChange={(e) => setSelectedGenDrawingId(e.target.value)}
                                            required
                                        >
                                            <option value="">-- Pilih Drawing --</option>
                                            {drawings.map((d) => (
                                                <option key={d.id} value={d.id}>
                                                    {drawingLabel(d)} ({d.line_no || 'Tanpa Line'} - {d.size_range || 'Size N/A'})
                                                </option>
                                            ))}
                                        </PcmSelect>
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowGenModal(false)}>
                                        Batal
                                    </button>
                                    <button type="submit" className="btn btn-success btn-sm fw-bold" disabled={generating}>
                                        {generating ? 'Memproses MTO...' : 'Generate MTO Sekarang'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Add / Edit */}
            {showModal && (
                <div className="modal fade show d-block pcm-modal" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
                    <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                        <div className="modal-content border-0 shadow">
                            <form onSubmit={handleSave}>
                                <div className="modal-header">
                                    <h5 className="modal-title fw-bold">
                                        {editingItem?.iso_material_key ? 'Isi Qty & Satuan BOM' : (editingItem ? 'Ubah Item BOM' : 'Tambah Item BOM Baru')}
                                    </h5>
                                    <button type="button" className="btn-close" onClick={() => setShowModal(false)}></button>
                                </div>
                                <div className="modal-body">
                                    {formError && (
                                        <div className="alert alert-danger py-2 small mb-3">{formError}</div>
                                    )}
                                    {editingItem?.iso_material_key && (
                                        <div className="alert alert-info py-2 small mb-3">
                                            Spesifikasi teknis (Material, Size, Schedule, Class) terkunci mengikuti Isometric. Lengkapi <strong>Qty</strong>, <strong>Satuan</strong>, dan <strong>Tag Number</strong> di bawah ini.
                                        </div>
                                    )}
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label mb-1">Project</label>
                                            <PcmSelect
                                                value={form.project_id}
                                                disabled={Boolean(editingItem?.iso_material_key)}
                                                onChange={(e) => setForm({
                                                    ...form,
                                                    project_id: e.target.value,
                                                    drawing_id: '',
                                                })}
                                            >
                                                <option value="">Tanpa project</option>
                                                {projects.map((project) => (
                                                    <option key={project.id} value={project.id}>{project.name}</option>
                                                ))}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label mb-1">Drawing Isometrik</label>
                                            <PcmSelect
                                                value={form.drawing_id}
                                                disabled={Boolean(editingItem?.iso_material_key)}
                                                onChange={(e) => setForm({ ...form, drawing_id: e.target.value })}
                                            >
                                                <option value="">Tanpa drawing</option>
                                                {bomDrawingOptions.map((drawing) => (
                                                    <option key={drawing.id} value={drawing.id}>
                                                        {drawingLabel(drawing)} - {drawing.line_no || drawing.title || 'Tanpa line'}
                                                    </option>
                                                ))}
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                                                <label className="form-label pcm-form-label mb-0" htmlFor="bom-std">
                                                    Material Standard <span className="text-danger">*</span>
                                                </label>
                                                {canEdit && !editingItem?.iso_material_key && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-link p-0 fw-semibold text-decoration-none"
                                                        style={{ fontSize: '0.75rem', lineHeight: 1.2 }}
                                                        onClick={() => setMasterDialog({ kind: 'item', nps: '' })}
                                                    >
                                                        + Baru
                                                    </button>
                                                )}
                                            </div>
                                            <SearchSelect
                                                inputId="bom-std"
                                                value={form.material_standard_id ? String(form.material_standard_id) : ''}
                                                options={standardOptions}
                                                disabled={Boolean(editingItem?.iso_material_key)}
                                                ariaLabel="Material Standard BOM"
                                                placeholder="Cari atau Pilih Material Standard"
                                                emptyText={canEdit ? 'Belum ada di master. Klik + Baru di atas.' : 'Tidak ada di Master Material'}
                                                onChange={(id) => {
                                                    const std = standards.find((opt) => String(opt.id) === String(id));
                                                    applyBomStandard(std);
                                                }}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <label className="form-label pcm-form-label mb-1" htmlFor="bom-qty">
                                                Qty <span className="text-danger">*</span>
                                            </label>
                                            <input
                                                id="bom-qty"
                                                type="text"
                                                inputMode="decimal"
                                                autoComplete="off"
                                                placeholder="Isi Qty"
                                                className="form-control pcm-code"
                                                value={form.qty}
                                                onChange={(e) => {
                                                    const cleaned = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
                                                    const parsed = parseFloat(cleaned) || 0;
                                                    setForm((prev) => ({
                                                        ...prev,
                                                        qty: cleaned,
                                                        total_price: Number(prev.unit_price) > 0
                                                            ? Math.round(parsed * prev.unit_price)
                                                            : prev.total_price
                                                    }));
                                                }}
                                                required
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <label className="form-label pcm-form-label mb-1" htmlFor="bom-unit">
                                                Satuan <span className="text-danger">*</span>
                                            </label>
                                            <SearchSelect
                                                inputId="bom-unit"
                                                value={form.unit || ''}
                                                options={withCurrent(unitOptions, form.unit)}
                                                ariaLabel="Satuan BOM"
                                                placeholder="Pilih Satuan"
                                                emptyText="Belum ada di Master Parameter > Satuan Material"
                                                onChange={(val) => setForm((prev) => ({ ...prev, unit: val || '' }))}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                                                <label className="form-label pcm-form-label mb-0" htmlFor="bom-size">
                                                    Size (NPS) <span className="text-danger">*</span>
                                                </label>
                                                {canEdit && !editingItem?.iso_material_key && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-link p-0 fw-semibold text-decoration-none"
                                                        style={{ fontSize: '0.75rem', lineHeight: 1.2 }}
                                                        onClick={() => setMasterDialog({ kind: 'size', nps: '' })}
                                                    >
                                                        + Baru
                                                    </button>
                                                )}
                                            </div>
                                            <SearchSelect
                                                inputId="bom-size"
                                                value={form.size || ''}
                                                options={withCurrent(sizeOptions, form.size)}
                                                disabled={Boolean(editingItem?.iso_material_key)}
                                                ariaLabel="Size BOM"
                                                placeholder="Pilih Size"
                                                emptyText={canEdit ? 'Klik + Baru untuk tambah Size' : 'Belum ada di Master Diameter'}
                                                onChange={(val) => {
                                                    const nextSize = val || '';
                                                    setForm((prev) => ({
                                                        ...prev,
                                                        size: nextSize,
                                                        description: buildBomDesc(prev.component_type, prev.material_spec, nextSize) || prev.description,
                                                    }));
                                                }}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                                                <label className="form-label pcm-form-label mb-0" htmlFor="bom-sch">
                                                    Schedule
                                                </label>
                                                {canEdit && !editingItem?.iso_material_key && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-link p-0 fw-semibold text-decoration-none"
                                                        style={{ fontSize: '0.75rem', lineHeight: 1.2 }}
                                                        disabled={!form.size}
                                                        title={form.size ? `Tambah Schedule untuk ${form.size}` : 'Pilih Size terlebih dahulu'}
                                                        onClick={() => setMasterDialog({ kind: 'schedule', nps: form.size })}
                                                    >
                                                        + Baru
                                                    </button>
                                                )}
                                            </div>
                                            <SearchSelect
                                                inputId="bom-sch"
                                                value={form.rating_sch || ''}
                                                options={withCurrent(schedulesForSize(form.size), form.rating_sch)}
                                                disabled={Boolean(editingItem?.iso_material_key)}
                                                ariaLabel="Schedule BOM"
                                                placeholder="Pilih Schedule"
                                                emptyText={canEdit && form.size ? 'Klik + Baru untuk menambahkan Schedule' : 'Pilih Size terlebih dahulu'}
                                                onChange={(val) => setForm((prev) => ({ ...prev, rating_sch: val || '' }))}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <label className="form-label pcm-form-label mb-1" htmlFor="bom-class">Class</label>
                                            {hasClassItem(form.component_type) || Boolean(form.class) ? (
                                                <SearchSelect
                                                    inputId="bom-class"
                                                    value={form.class || ''}
                                                    options={withCurrent(flangeClasses, form.class)}
                                                    disabled={Boolean(editingItem?.iso_material_key)}
                                                    ariaLabel="Class BOM"
                                                    placeholder="Pilih Class"
                                                    emptyText="Belum ada di Master Parameter > Class Flange / Valve"
                                                    onChange={(val) => setForm((prev) => ({ ...prev, class: val || '' }))}
                                                />
                                            ) : (
                                                <input
                                                    id="bom-class"
                                                    type="text"
                                                    className="form-control bg-light text-muted"
                                                    value="-"
                                                    readOnly
                                                    tabIndex={-1}
                                                    disabled
                                                />
                                            )}
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <label className="form-label pcm-form-label mb-1" htmlFor="bom-tag">Tag Number</label>
                                            <input
                                                id="bom-tag"
                                                type="text"
                                                className="form-control"
                                                placeholder="Opsional"
                                                value={form.tag_number}
                                                onChange={(e) => setForm({ ...form, tag_number: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12">
                                            <div className="pcm-spec bg-light">
                                                <span className="pcm-spec__label">Otomatis dari Master (anti salah ketik)</span>
                                                <span className="pcm-spec__value">
                                                    {buildBomDesc(form.component_type, form.material_spec, form.size) || form.description || '-'}
                                                </span>
                                                <span className="pcm-cell-sub">
                                                    Komponen: {form.component_type || '-'} · Specs: {form.material_spec || '-'}
                                                </span>
                                            </div>
                                        </div>

                                        {fittingPreview && (
                                            <div className="col-12">
                                                <div className="p-2 rounded border small d-flex flex-wrap align-items-center justify-content-between gap-2" style={{ backgroundColor: '#f0fdf4', borderColor: '#bbf7d0', color: '#166534' }}>
                                                    <div className="d-flex align-items-center gap-2">
                                                        <span className="badge bg-success" style={{ fontSize: '0.7rem' }}>Master Fitting B16</span>
                                                        <strong>{fittingPreview.data?.item_code}</strong>
                                                        <span className="font-monospace text-muted">Ø{fittingPreview.od_mm} × {fittingPreview.wall_mm} mm</span>
                                                    </div>
                                                    <div>
                                                        <span className="fw-bold">{fittingPreview.unit_weight_kg} kg/{form.unit || 'pcs'}</span>
                                                        {form.qty > 0 && (
                                                            <span className="text-muted ms-1 font-monospace">
                                                                (Est. {(fittingPreview.unit_weight_kg * form.qty).toFixed(2)} kg)
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                        {SHOW_ENGINEERING_COST && (
                                            <>
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-bold">Unit Price (Rp)</label>
                                                    <input
                                                        type="number"
                                                        step="1000"
                                                        className="form-control pcm-code"
                                                        placeholder="0"
                                                        value={form.unit_price}
                                                        onChange={(e) => {
                                                            const p = parseFloat(e.target.value) || 0;
                                                            setForm((prev) => ({
                                                                ...prev,
                                                                unit_price: p,
                                                                total_price: Math.round((prev.qty || 0) * p)
                                                            }));
                                                        }}
                                                    />
                                                </div>
                                                <div className="col-12 col-md-6">
                                                    <label className="form-label small fw-bold">Total Material Cost (Rp)</label>
                                                    <input
                                                        type="number"
                                                        step="100"
                                                        className="form-control pcm-code fw-bold text-primary"
                                                        value={Math.round((form.qty || 0) * (form.unit_price || 0))}
                                                        readOnly
                                                        title="Dihitung server: qty × harga satuan"
                                                    />
                                                </div>
                                                {Number(form.unit_price) > 0 && (
                                                    <div className="col-12">
                                                        <div className="p-2.5 rounded d-flex align-items-center justify-content-between" style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                                                            <div className="small text-muted">
                                                                Calculation: <span className="font-monospace fw-semibold">{form.qty || 0} {form.unit} × {formatRupiah(form.unit_price || 0)}</span>
                                                            </div>
                                                            <span className="fw-bolder pcm-code text-success" style={{ fontSize: '0.95rem' }}>
                                                                = {formatRupiah(form.total_price || ((form.qty || 0) * (form.unit_price || 0)))}
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowModal(false)}>
                                        Batal
                                    </button>
                                    <button type="submit" className="btn btn-primary btn-sm fw-bold" disabled={formLoading}>
                                        {formLoading ? 'Menyimpan...' : 'Simpan Item BOM'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {masterDialog && (
                <QuickMasterDialog
                    kind={masterDialog.kind}
                    nps={masterDialog.nps}
                    materialStandards={standards}
                    pipeStandards={pipeStandards}
                    systemParameters={systemParameters}
                    onSaved={handleMasterSaved}
                    onClose={() => setMasterDialog(null)}
                />
            )}
        </div>
    );
}
