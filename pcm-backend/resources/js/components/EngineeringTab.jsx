/* Hallmark · macrostructure: Workbench · theme: Acorn-Blue · tone: utilitarian
 * module: Engineering · tokens: public/css/main.css (--pcm-*)
 * direction: DESIGN.md · dials: ENERGY 1 · RHYTHM 1 · MOTION 1
 * disciplines: honest-copy · locked-tokens · mobile-responsive · keyboard-a11y
 */
import React, { Suspense, lazy, useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { api, notify } from '../api';
import { compressImageFile } from '../fileCompress';
import { formatDateId, localDate, toDateInput } from '../dates';
import { can } from '../auth';
import { confirmDelete, showAlert } from '../confirm';
import { IsometricDetailSummary } from './engineering/IsometricDetailSummary';
import { AddLink, IsometricMaterials, findDuplicateIsoMaterials } from './engineering/IsometricMaterials';
import { LineServiceFormModal } from './engineering/LineServiceFormModal';
import { PipeScheduleSection } from './engineering/PipeScheduleSection';
import { FilePreviewModal } from './engineering/FilePreviewModal';
import {
    useDrawingDetail,
    DrawingDetailTabbar,
    DrawingSummaryExtra,
    DrawingJointsTab,
    DrawingMaterialTab,
    DrawingDocumentsTab,
} from './engineering/DrawingDetailTabs';

const lazyEng = (loader, exportName) => lazy(() => loader().then((m) => ({ default: m[exportName] })));

const LineServiceSection = lazyEng(() => import('./engineering/LineServiceSection'), 'LineServiceSection');
const WeldingMapSection = lazyEng(() => import('./engineering/WeldingMapSection'), 'WeldingMapSection');
const BoqSection = lazyEng(() => import('./engineering/BoqSection'), 'BoqSection');
const BomSection = lazyEng(() => import('./engineering/BomSection'), 'BomSection');
const MaterialStandardSection = lazyEng(() => import('./engineering/MaterialStandardSection'), 'MaterialStandardSection');
const DocumentControlSection = lazyEng(() => import('./engineering/DocumentControlSection'), 'DocumentControlSection');
const ReferenceDrawingSection = lazyEng(() => import('./engineering/ReferenceDrawingSection'), 'ReferenceDrawingSection');

const EngSubFallback = () => (
    <div className="d-flex align-items-center justify-content-center py-4">
        <div className="spinner-border spinner-border-sm text-primary me-2" role="status" />
        <span className="text-muted small">Memuat bagian...</span>
    </div>
);
import { DrawingJointSheet, jointSheetPayload, newSheetKey, syncJointMaterialsToPoint4, validateJointRows } from './engineering/DrawingJointSheet';
import { extractJointNpsOptions, needsManualJointSize } from './engineering/tdiCalculator';
import {
    buildAttributeLabels,
    buildMaterialIndex,
    naturalCompare,
    parseInch,
    resolveAttributeLabel,
    sizeWithinRange
} from './engineering/materialCascade';
import { getComponentBadgeStyle } from './engineering/BomSection';
import { fitupSpecKey } from './engineering/FitupSpecPicker';
import { SearchSelect, PcmSelect } from './SearchSelect';
import { buildPlantAreaOptions } from './masterParameters';
import { ProjectGuard } from './ProjectGuard';
import { ActionGroup, DeleteAction, EditAction, ViewAction } from './ActionIcons';
import { ProjectSummaryHeader } from './ui/PageLayout';

const mergeMasterList = (prev, saved) => {
    if (!saved) return prev;
    const idx = prev.findIndex((row) => saved.id && String(row.id) === String(saved.id));
    if (idx >= 0) return [...prev.slice(0, idx), saved, ...prev.slice(idx + 1)];
    return [...prev, saved];
};

const strcasecmp_clean = (str) => String(str || '').trim().toLowerCase();

export const ENG_SUB_TABS = [
    { id: 'project_list', label: 'Project List' },
    { id: 'isometric', label: 'Isometric Drawing' },
    { id: 'drawing_ga', label: 'General Arrangement' },
    { id: 'drawing_pid', label: 'P&ID' },
    { id: 'welding_map', label: 'Welding Map' },
    { id: 'line_service', label: 'Line Service' },
    { id: 'boq', label: 'Bill of Quantities' },
    { id: 'bom', label: 'Bill of Materials' },
    { id: 'material_standard', label: 'Material Standard' },
    { id: 'pipe_schedule', label: 'Master Diameter & Thickness' },
    { id: 'document_control', label: 'Document Control' },
];

/* -------------------------------------------------------------------------
 * Icon set. Heroicons outline paths, one stroke weight, one 24x24 grid, drawn
 * inline. No emoji, no icon font, no second library (R-04).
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

function IconFolder({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
        </svg>
    );
}

function IconBuilding({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
        </svg>
    );
}

function IconSearch({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
    );
}

function IconPlus({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M12 4v16m8-8H4" />
        </svg>
    );
}

function IconChevronRight({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M9 5l7 7-7 7" />
        </svg>
    );
}

function IconArrowLeft({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
    );
}

function IconFile({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
    );
}

/* -------------------------------------------------------------------------
 * Form defaults. Declared once so create and reset cannot drift apart.
 * ---------------------------------------------------------------------- */
/* Nilai yang diketik manual di dropdown master Parameter (Plant Area,
   Distribution Target): disamakan dengan nama master bila hanya beda huruf
   besar/kecil; selain itu dianggap baru dan ditambahkan server saat simpan. */
const findParamOption = (options, value) => {
    const key = String(value || '').trim().toLowerCase();
    return key ? options.find((o) => String(o.value).toLowerCase() === key) : undefined;
};
const isNewParamValue = (options, value) => Boolean(String(value || '').trim()) && !findParamOption(options, value);
const withNewParamOption = (options, value) => (
    isNewParamValue(options, value) ? [...options, { value: String(value).trim(), label: `${String(value).trim()} (baru)` }] : options
);

const emptyDrawingForm = () => ({
    drawing_no: '',
    title: '',
    line_no: '',
    line_service: '',
    line_service_id: '',
    // '1' = Line No diketik manual dan belum ada di master; server menambahkannya saat simpan.
    create_line_service: '',
    pid_drawing_id: '',
    ga_drawing_id: '',
    area: '',
    sheet_num: 1,
    sheet_total: 1,
    sheet: 'Sheet 1 of 1',
    rev: '',
    total_dia_inch: '',
    total_joints: 0,
    total_spools: 0,
    spool_data: [],
    fitup_specs: [],
    distributed_to: '',
    distribution_date: localDate(),
    status: 'active'
});

/** "Sheet 1 of 5" ditulis ringkas "1 of 5", sama dengan kolom Sheet di Excel Laporan Project. */
const sheetLabel = (sheet) => String(sheet || '').replace(/^\s*sheet\s*/i, '').trim();

export function EngineeringTab({
    currentSection = 'engineering',
    drawings = [],
    projects = [],
    activeProject: propActiveProject = null,
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    user,
    initialMasters = null,
    onReload,
    loading = false,
    error = ''
}) {
    // Navigasi: persistensi folder aktif ke localStorage agar tahan hard reload
    const [selectedProjectId, setSelectedProjectIdState] = useState(() => {
        return activeProjectId || localStorage.getItem('pcm_active_project_id') || localStorage.getItem('pcm_selected_folder_id') || null;
    });
    const activeEngTab = currentSection === 'engineering' ? 'isometric' : currentSection;

    const setSelectedProjectId = (id) => {
        const val = id && id !== 'unassigned' ? String(id) : (id === 'unassigned' ? 'unassigned' : null);
        setSelectedProjectIdState(val);
        if (val) {
            localStorage.setItem('pcm_selected_folder_id', val);
        } else {
            localStorage.removeItem('pcm_selected_folder_id');
        }
        if (onSetActiveProject) {
            onSetActiveProject(val && val !== 'unassigned' ? val : '');
        }
    };

    useEffect(() => {
        if (activeProjectId && activeProjectId !== selectedProjectId) {
            setSelectedProjectIdState(activeProjectId);
            localStorage.setItem('pcm_selected_folder_id', activeProjectId);
        }
    }, [activeProjectId]);

    const [lineServices, setLineServices] = useState(() => (Array.isArray(initialMasters?.line_services) ? initialMasters.line_services : []));
    const [materialStandards, setMaterialStandards] = useState(() => (Array.isArray(initialMasters?.material_standards) ? initialMasters.material_standards : []));
    const [pipeStandards, setPipeStandards] = useState(() => (Array.isArray(initialMasters?.pipe_standards) ? initialMasters.pipe_standards : []));
    const [systemParameters, setSystemParameters] = useState(() => (Array.isArray(initialMasters?.system_parameters) ? initialMasters.system_parameters : []));

    useEffect(() => {
        if (!initialMasters) return;
        if (Array.isArray(initialMasters.line_services)) setLineServices(initialMasters.line_services);
        if (Array.isArray(initialMasters.system_parameters)) setSystemParameters(initialMasters.system_parameters);
        if (Array.isArray(initialMasters.material_standards)) setMaterialStandards(initialMasters.material_standards);
        if (Array.isArray(initialMasters.pipe_standards)) setPipeStandards(initialMasters.pipe_standards);
    }, [initialMasters]);

    const lineServiceOptions = useMemo(() => {
        return (lineServices || []).map((s) => ({
            value: String(s.id),
            label: `${s.line_no} - ${s.service_name}${s.fluid_code ? ` (${s.fluid_code})` : ''}${s.piping_class ? ` · Class: ${s.piping_class}` : ''}`,
            line_no: s.line_no,
            service_name: s.service_name
        }));
    }, [lineServices]);

    const plantAreaOptions = useMemo(
        () => buildPlantAreaOptions(systemParameters),
        [systemParameters]
    );

    const distributionTargetOptions = useMemo(() => {
        const active = (systemParameters || []).filter(
            (p) => p.category === 'distribution_target' && p.is_active !== false
        );
        return active
            .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
            .map((p) => ({ value: p.name, label: p.description ? `${p.name} - ${p.description}` : p.name }));
    }, [systemParameters]);

    useEffect(() => {
        if (initialMasters) return;
        api.get('/line-services').then(res => {
            setLineServices(Array.isArray(res) ? res : []);
        }).catch((err) => notify(err.message || 'Gagal memuat line service.'));

        api.get('/system-parameters').then(res => {
            setSystemParameters(Array.isArray(res) ? res : []);
        }).catch((err) => notify(err.message || 'Gagal memuat master parameter.'));

        Promise.all([
            api.get('/material-standards').catch((err) => { notify(err.message || 'Gagal memuat master material.'); return []; }),
            api.get('/pipe-standards').catch((err) => { notify(err.message || 'Gagal memuat master pipa.'); return []; })
        ]).then(([matRes, pipeRes]) => {
            setMaterialStandards(Array.isArray(matRes) ? matRes : []);
            setPipeStandards(Array.isArray(pipeRes) ? pipeRes : []);
        });
    }, [Boolean(initialMasters)]);

    // Opsi di bawah dipakai modal Kelola Fit-Up Specs (daftar material drawing di tabel).
    const quickCompType = '';
    const quickMatSpec = '';

    const materialIndex = useMemo(() => buildMaterialIndex(materialStandards), [materialStandards]);

    const attributeLabels = useMemo(() => buildAttributeLabels(systemParameters), [systemParameters]);

    // Opsi Jenis Komponen murni dari Master Material
    const componentTypeOptions = useMemo(() => {
        const types = Array.from(new Set(materialStandards.map((std) => std.category).filter(Boolean)));
        return types.sort(naturalCompare).map((cat) => ({ value: cat, label: cat }));
    }, [materialStandards]);

    // Opsi Spesifikasi Material difilter berdasarkan Jenis Komponen yang dipilih
    const materialSpecOptions = useMemo(() => {
        const filtered = materialStandards.filter((std) =>
            !quickCompType || strcasecmp_clean(std.category) === strcasecmp_clean(quickCompType)
        );
        const seen = new Map();
        filtered.forEach((std) => {
            const spec = std.specification || std.code || '';
            if (!spec || seen.has(spec)) return;
            const hint = [std.material_group, std.size_range ? `Size ${std.size_range}` : '']
                .filter(Boolean)
                .join(' · ');
            seen.set(spec, { value: spec, label: spec, hint });
        });
        return Array.from(seen.values()).sort((a, b) => naturalCompare(a.label, b.label));
    }, [materialStandards, quickCompType]);

    // Opsi Size NPS difilter berdasarkan Jenis Komponen & Spec yang dipilih
    const npsSelectOptions = useMemo(() => {
        const matchingStandards = materialStandards.filter((std) => {
            const matchCat = !quickCompType || strcasecmp_clean(std.category) === strcasecmp_clean(quickCompType);
            const matchSpec = !quickMatSpec || std.specification === quickMatSpec || std.code === quickMatSpec;
            return matchCat && matchSpec;
        });

        const indexPool = buildMaterialIndex(matchingStandards.length ? matchingStandards : materialStandards);

        const seenNps = new Map();
        (pipeStandards || []).forEach((row) => {
            if (!row.nps || seenNps.has(row.nps)) return;
            const inch = parseInch(row.nps);
            if (!indexPool.some((r) => sizeWithinRange(inch, r))) return;
            const hint = [row.dn, row.outer_diameter_mm ? `OD ${row.outer_diameter_mm}mm` : '']
                .filter(Boolean)
                .join(' · ');
            seenNps.set(row.nps, { value: row.nps, label: row.nps, hint });
        });

        return Array.from(seenNps.values()).sort((a, b) => (
            (parseInch(a.value) - parseInch(b.value)) || naturalCompare(a.value, b.value)
        ));
    }, [materialStandards, pipeStandards, quickCompType, quickMatSpec]);

    // Opsi Schedule difilter berdasarkan Size & Spec yang dipilih
    const availableSchedulesFor = useCallback((npsVal, compType, specVal) => {
        if (!npsVal && !compType && !specVal) {
            const set = new Set();
            pipeStandards.forEach((p) => { if (p.schedule) set.add(p.schedule.trim()); });
            return Array.from(set).map((v) => ({ value: v, label: v }));
        }

        const matchingStandards = materialStandards.filter((std) => {
            const matchCat = !compType || strcasecmp_clean(std.category) === strcasecmp_clean(compType);
            const matchSpec = !specVal || std.specification === specVal || std.code === specVal;
            return matchCat && matchSpec;
        });

        const schedulesFromStd = new Set();
        matchingStandards.forEach((std) => {
            if (std.schedule) {
                std.schedule.split('/').forEach((s) => {
                    const clean = s.trim();
                    if (clean && clean !== 'N/A') schedulesFromStd.add(clean);
                });
            }
        });

        const filteredPipes = pipeStandards.filter((p) => (p.nps || '').trim() === (npsVal || '').trim());
        const schedulesFromPipe = new Set();
        filteredPipes.forEach((p) => { if (p.schedule) schedulesFromPipe.add(p.schedule.trim()); });

        const combined = Array.from(new Set([...schedulesFromStd, ...schedulesFromPipe])).filter(Boolean);
        return combined.sort(naturalCompare).map((s) => ({ value: s, label: s }));
    }, [materialStandards, pipeStandards]);

    /** Daftar material drawing (fitup_specs) diturunkan dari Material A/B semua joint, tanpa kembar. */
    const fitupSpecsFromJoints = (rows) => {
        const seen = new Map();
        rows.forEach((row) => ['a', 'b'].forEach((side) => {
            const spec = {
                component_type: row[`mat_${side}_item`] || '',
                material_spec: row[`mat_${side}_spec`] || '',
                size: row[`mat_${side}_size`] || '',
                schedule: row[`mat_${side}_sch`] || '',
            };
            if (!spec.component_type && !spec.material_spec && !spec.size) return;
            const key = fitupSpecKey(spec);
            if (!seen.has(key)) seen.set(key, spec);
        }));
        return Array.from(seen.values());
    };

    // Filter dan pencarian
    const [searchFolder, setSearchFolder] = useState('');
    const [clientFilter, setClientFilter] = useState('ALL');
    const [projectListPage, setProjectListPage] = useState(1);
    const [searchDrawing, setSearchDrawing] = useState('');

    // Modal Drawing
    const [showDrawingModal, setShowDrawingModal] = useState(false);
    const [showLineServiceModal, setShowLineServiceModal] = useState(false);
    useEffect(() => { if (!showDrawingModal) setShowLineServiceModal(false); }, [showDrawingModal]);
    const [selectedDrawing, setSelectedDrawing] = useState(null);
    // Modal detail isometrik: tab aktif + data terkait dari /drawings/{id}/detail.
    const [detailTab, setDetailTab] = useState('summary');
    const drawingDetail = useDrawingDetail(selectedDrawing?.id);
    useEffect(() => { setDetailTab('summary'); }, [selectedDrawing?.id]);

    // Modal Fit-Up Specs Terpisah (setelah drawing dibuat)
    const [fitupModalDrawing, setFitupModalDrawing] = useState(null);
    const [fitupList, setFitupList] = useState([]);
    const [fitupForm, setFitupForm] = useState({ component_type: 'Pipe', size: '', schedule: '', material_spec: '' });
    const [fitupSaving, setFitupSaving] = useState(false);
    const [fitupError, setFitupError] = useState('');

    // Form drawing baru / edit
    const [drawingForm, setDrawingForm] = useState(emptyDrawingForm);
    const [drawingFile, setDrawingFile] = useState(null);
    // Bagian 4 form drawing: baris Joint & Welding (disimpan ke /drawings/{id}/joint-sheet).
    const [jointRows, setJointRows] = useState([]);
    // Joint lapangan tanpa welding map yang dihapus dari form; server menghapusnya saat simpan.
    const [removedJointIds, setRemovedJointIds] = useState([]);
    const [sheetReady, setSheetReady] = useState(true);
    const [isoMaterials, setIsoMaterials] = useState([]);
    const [jointErrors, setJointErrors] = useState({});
    const [jointRowsLoading, setJointRowsLoading] = useState(false);
    const jointSheetRequest = useRef(0);

    const loadJointSheet = useCallback(async (drawingId) => {
        const requestId = ++jointSheetRequest.current;
        setJointRows([]);
        setIsoMaterials([]);
        setJointRowsLoading(false);
        setRemovedJointIds([]);
        setJointErrors({});
        setSheetReady(!drawingId);
        if (!drawingId) return;
        setJointRowsLoading(true);
        try {
            const [rows, drawingData, bom] = await Promise.all([api.get(`/drawings/${drawingId}/joint-sheet`), api.get(`/drawings/${drawingId}`), api.get(`/bill-of-materials?drawing_id=${drawingId}`)]);
            const rowList = Array.isArray(rows) ? rows : [];
            const findJointClass = (b) => {
                for (const r of rowList) {
                    for (const side of ['a', 'b']) {
                        if (r[`mat_${side}_item`] === b.component_type && r[`mat_${side}_spec`] === b.material_spec && r[`mat_${side}_size`] === b.size && r[`mat_${side}_class`]) {
                            return r[`mat_${side}_class`];
                        }
                    }
                }
                return '';
            };
            const materials = drawingData.material_items ?? bom.map((b) => {
                const matchedStd = (materialStandards || []).find((s) => String(s.id) === String(b.material_standard_id));
                const rawGroup = b.materialStandard?.material_group || b.material_standard?.material_group || matchedStd?.material_group || '';
                const specUpper = String(b.material_spec || '').toUpperCase();
                const inferredGroup = rawGroup || ((specUpper.includes('304') || specUpper.includes('316') || specUpper.includes('A312') || specUpper.includes('A403') || specUpper.includes('A182 F3')) ? 'Stainless Steel' : 'Carbon Steel');
                return {
                    key: `bom-${b.id}`,
                    bom_id: b.id,
                    material_standard_id: b.material_standard_id,
                    component_type: b.component_type || '',
                    category: b.component_type || '',
                    material_spec: b.material_spec || '',
                    material_group: inferredGroup,
                    size: b.size || '',
                    schedule: b.rating_sch || '',
                    class: b.class || findJointClass(b),
                    qty: Number(b.qty) > 0 ? b.qty : '',
                    unit: b.unit || '',
                    spool_no: b.spool_no || '',
                };
            });
            if (requestId !== jointSheetRequest.current) return;
            setSheetReady(true);
            setIsoMaterials(materials);
            setJointRows(rowList.map((row) => {
                const clean = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v ?? '']));
                ['a','b'].forEach((side) => {
                    if (!clean[`mat_${side}_key`]) {
                        const same = materials.filter((m) => m.component_type === clean[`mat_${side}_item`] && m.material_spec === clean[`mat_${side}_spec`] && m.size === clean[`mat_${side}_size`]);
                        const exact = same.find((m) => (m.class || '') === (clean[`mat_${side}_class`] || ''));
                        clean[`mat_${side}_key`] = (exact || same[0])?.key || '';
                    }
                });
                if (!clean.joint_size) {
                    const opts = extractJointNpsOptions(clean);
                    if (!needsManualJointSize(clean) && opts.length === 1) {
                        clean.joint_size = opts[0];
                    }
                }
                return { ...clean, _key: newSheetKey(), id: row.id, joint_locked: Boolean(row.joint_locked), collapsed: true };
            }));
        } catch (err) {
            if (requestId === jointSheetRequest.current) setDrawingError(err.message || 'Gagal memuat joint drawing.');
        } finally {
            if (requestId === jointSheetRequest.current) setJointRowsLoading(false);
        }
    }, [materialStandards]);
    const [drawingLoading, setDrawingLoading] = useState(false);
    const [drawingError, setDrawingError] = useState('');
    const [editingDrawing, setEditingDrawing] = useState(null);
    const [targetProjectId, setTargetProjectId] = useState('');

    const canEdit = can(user, 'drawing.write');

    // Preview CAD/PDF di dalam halaman. PDF dan gambar ditampilkan; tipe lain
    // (DWG, DXF, XLS, ZIP, ...) tetap diunduh karena browser tidak bisa menampilkannya.
    const [filePreview, setFilePreview] = useState(null);
    const [isoReportBusy, setIsoReportBusy] = useState(false);

    // Link "Lihat Drawing" dari laporan ISO (#engineering?drawing=ID): buka detail drawing-nya.
    useEffect(() => {
        let pending = null;
        try { pending = window.sessionStorage.getItem('pcm_open_drawing'); } catch (e) { pending = null; }
        if (!pending || !Array.isArray(drawings) || drawings.length === 0) return;
        const target = drawings.find((d) => String(d.id) === String(pending));
        try { window.sessionStorage.removeItem('pcm_open_drawing'); } catch (e) { /* abaikan */ }
        if (!target) {
            notify('Drawing dari link tidak ditemukan atau Anda tidak punya akses.');
            return;
        }
        if (target.project_id) setSelectedProjectId(String(target.project_id));
        setSelectedDrawing(target);
    }, [drawings]); // eslint-disable-line react-hooks/exhaustive-deps
    const filePreviewRequest = useRef(0);
    const filePreviewBlob = useRef(null);

    const closeFilePreview = useCallback(() => {
        filePreviewRequest.current += 1;
        filePreviewBlob.current = null;
        setFilePreview((current) => {
            if (current?.url) URL.revokeObjectURL(current.url);
            return null;
        });
    }, []);

    /** Laporan project per ISO: langsung diunduh sebagai Excel, tanpa halaman preview. */
    const downloadIsoReport = useCallback(async () => {
        if (!selectedProjectId || selectedProjectId === 'unassigned') return;
        setIsoReportBusy(true);
        try {
            const { blob, filename } = await api.fetchFile(`/projects/${selectedProjectId}/iso-report/excel`, `ISO_Report_${selectedProjectId}.xlsx`);
            api.saveBlob(blob, filename);
        } catch (err) {
            notify(err.message || 'Gagal membuat laporan Excel project.');
        } finally {
            setIsoReportBusy(false);
        }
    }, [selectedProjectId]);


    const openDrawingFile = useCallback(async (drawing) => {
        const title = drawing.drawing_no || `drawing-${drawing.id}`;
        const requestId = ++filePreviewRequest.current;
        setFilePreview({ title, loading: true });
        try {
            const { blob, filename } = await api.fetchFile(`/drawings/${drawing.id}/file`, title);
            if (requestId !== filePreviewRequest.current) return;
            const type = (blob.type || '').split(';')[0];
            if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(type)) {
                setFilePreview(null);
                api.saveBlob(blob, filename);
                notify('Berkas ini tidak bisa dipreview di browser, jadi diunduh.');
                return;
            }
            filePreviewBlob.current = { blob, filename };
            setFilePreview({ title, filename, type, url: URL.createObjectURL(blob) });
        } catch (err) {
            if (requestId !== filePreviewRequest.current) return;
            setFilePreview({ title, error: err.message || 'Gagal membuka berkas drawing.' });
        }
    }, []);

    const downloadPreviewFile = () => {
        if (filePreviewBlob.current) api.saveBlob(filePreviewBlob.current.blob, filePreviewBlob.current.filename);
    };

    // Escape menutup modal yang sedang terbuka (R-32), yang paling atas dulu
    const anyModalOpen = showDrawingModal || Boolean(selectedDrawing) || Boolean(fitupModalDrawing) || Boolean(filePreview);
    useEffect(() => {
        if (!anyModalOpen) return undefined;
        const onKeyDown = (event) => {
            // Esc yang sudah dipakai komponen lain (mis. menutup daftar SearchSelect) tidak menutup modal.
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            // Tandai sudah ditangani supaya Esc global (modalEscape.js) tidak ikut menutup modal di bawahnya.
            event.preventDefault();
            if (filePreview) closeFilePreview();
            else if (fitupModalDrawing) setFitupModalDrawing(null);
            else if (selectedDrawing) setSelectedDrawing(null);
            else if (showDrawingModal) setShowDrawingModal(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [anyModalOpen, selectedDrawing, showDrawingModal, fitupModalDrawing, filePreview, closeFilePreview]);

    // Fit-Up Modal Handlers
    const handleOpenFitupModal = (drawing) => {
        setFitupModalDrawing(drawing);
        let specs = [];
        if (Array.isArray(drawing.fitup_specs)) {
            specs = drawing.fitup_specs;
        } else if (typeof drawing.fitup_specs === 'string') {
            try { specs = JSON.parse(drawing.fitup_specs); } catch (e) { specs = []; }
        }
        setFitupList(specs);
        setFitupForm({ component_type: 'Pipe', size: '', schedule: '', material_spec: '' });
        setFitupError('');
    };

    const handleAddFitupRow = (e) => {
        e.preventDefault();
        if (!fitupForm.size.trim() || !fitupForm.schedule.trim()) {
            setFitupError('Ukuran Size (NPS) dan Schedule / Rating wajib diisi.');
            return;
        }
        setFitupError('');
        setFitupList([...fitupList, { ...fitupForm, component_type: fitupForm.component_type || 'Pipe' }]);
        setFitupForm({ component_type: 'Pipe', size: '', schedule: '', material_spec: '' });
    };

    const handleRemoveFitupRow = (index) => {
        setFitupList(fitupList.filter((_, i) => i !== index));
    };

    const handleSaveFitupModal = async () => {
        if (!fitupModalDrawing) return;
        setFitupSaving(true);
        setFitupError('');
        try {
            await api.put(`/drawings/${fitupModalDrawing.id}`, {
                fitup_specs: fitupList,
                material_spec: fitupList.map(s => s.material_spec).filter(Boolean).join(', '),
                size_range: fitupList.map(s => s.size).filter(Boolean).join(', ')
            });
            setFitupModalDrawing(null);
            if (onReload) await onReload();
        } catch (err) {
            setFitupError(err.message || 'Gagal menyimpan spesifikasi fit-up.');
        } finally {
            setFitupSaving(false);
        }
    };

    // Klik backdrop menutup modal (R-26)
    const closeOnBackdrop = (setter) => (event) => {
        if (event.target === event.currentTarget) setter(false);
    };

    // Statistik folder dan drawing
    const { folderList, unassignedDrawings, clientOptions, projectMap } = useMemo(() => {
        const pList = projects || [];
        const dList = (drawings || []).filter((d) => !d.drawing_type || d.drawing_type === 'ISOMETRIC');

        const enrichedProjects = pList.map((proj) => {
            const projDrawings = dList.filter((d) => Number(d.project_id) === Number(proj.id));
            const totalDia = projDrawings.reduce((sum, d) => sum + (parseFloat(d.total_dia_inch) || 0), 0);
            const totalJoints = projDrawings.reduce((sum, d) => sum + (parseInt(d.total_joints, 10) || 0), 0);

            return {
                ...proj,
                drawings_count: projDrawings.length || proj.drawings_count || 0,
                total_dia_inch: totalDia,
                total_joints: totalJoints,
                drawings: projDrawings
            };
        });

        const validProjIds = new Set(pList.map((p) => Number(p.id)));
        const unassigned = dList.filter((d) => !d.project_id || !validProjIds.has(Number(d.project_id)));

        const clients = Array.from(
            new Set(pList.map((p) => (p.client || '').trim()).filter(Boolean))
        ).sort();

        const pMap = {};
        pList.forEach(p => { pMap[p.id] = p; });

        return { folderList: enrichedProjects, unassignedDrawings: unassigned, clientOptions: clients, projectMap: pMap };
    }, [projects, drawings]);

    const activeProject = useMemo(() => {
        if (!selectedProjectId) return null;
        if (selectedProjectId === 'unassigned') {
            return {
                id: 'unassigned',
                name: 'Unassigned Drawings / General',
                client: 'General (Unassigned)',
                job_no: 'N/A',
                drawings_count: unassignedDrawings.length,
                total_dia_inch: unassignedDrawings.reduce((sum, d) => sum + (parseFloat(d.total_dia_inch) || 0), 0),
                total_joints: unassignedDrawings.reduce((sum, d) => sum + (parseInt(d.total_joints, 10) || 0), 0)
            };
        }
        return folderList.find((p) => Number(p.id) === Number(selectedProjectId)) || null;
    }, [selectedProjectId, folderList, unassignedDrawings]);

    const filteredFolders = useMemo(() => folderList.filter((f) => {
        const matchClient = clientFilter === 'ALL'
            || (f.client || '').toLowerCase() === clientFilter.toLowerCase();
        const q = searchFolder.toLowerCase();
        const matchSearch = !q
            || (f.name || '').toLowerCase().includes(q)
            || (f.client || '').toLowerCase().includes(q)
            || (f.job_no || '').toLowerCase().includes(q);
        return matchClient && matchSearch;
    }), [folderList, clientFilter, searchFolder]);

    const projectListPageSize = 10;
    const projectListRows = useMemo(() => {
        const rows = filteredFolders.map((folder) => ({
            ...folder,
            _isUnassigned: false
        }));
        if (unassignedDrawings.length > 0) {
            const q = searchFolder.trim().toLowerCase();
            if (!q || 'unassigned drawings'.includes(q) || 'general'.includes(q)) {
                rows.push({
                    id: 'unassigned',
                    job_no: 'UNASSIGNED',
                    name: 'Unassigned Drawings',
                    client: 'General (Unassigned)',
                    drawings_count: unassignedDrawings.length,
                    total_joints: unassignedDrawings.reduce((sum, d) => sum + (parseInt(d.total_joints, 10) || 0), 0),
                    _isUnassigned: true
                });
            }
        }
        return rows;
    }, [filteredFolders, unassignedDrawings, searchFolder]);

    const totalProjectPages = Math.max(1, Math.ceil(projectListRows.length / projectListPageSize));
    const safeProjectPage = Math.min(projectListPage, totalProjectPages);
    const paginatedProjectRows = useMemo(() => {
        const start = (safeProjectPage - 1) * projectListPageSize;
        return projectListRows.slice(start, start + projectListPageSize);
    }, [projectListRows, safeProjectPage]);

    const activeFolderDrawings = useMemo(() => {
        const list = !selectedProjectId
            ? (drawings || [])
            : (selectedProjectId === 'unassigned'
                ? unassignedDrawings
                : (drawings || []).filter((d) => Number(d.project_id) === Number(selectedProjectId)));

        const q = searchDrawing.toLowerCase();
        if (!q) return list;
        return list.filter((d) => (
            (d.drawing_no || '').toLowerCase().includes(q)
            || (d.line_no || '').toLowerCase().includes(q)
            || (d.area || '').toLowerCase().includes(q)
            || (d.title || '').toLowerCase().includes(q)
            || (d.material_spec || '').toLowerCase().includes(q)
        ));
    }, [selectedProjectId, drawings, unassignedDrawings, searchDrawing]);

    const [autoGenerateRemainingSheets, setAutoGenerateRemainingSheets] = useState(true);

    // Buka modal untuk input drawing baru
    const handleOpenCreateDrawing = (projectId = null) => {
        setEditingDrawing(null);
        setDrawingForm(emptyDrawingForm());
        setDrawingFile(null);
        setDrawingError('');
        loadJointSheet(null);
        setAutoGenerateRemainingSheets(true);
        const chosenId = projectId || (selectedProjectId && selectedProjectId !== 'unassigned' ? selectedProjectId : '') || (projects[0]?.id ? String(projects[0].id) : '');
        setTargetProjectId(chosenId ? String(chosenId) : '');
        setShowDrawingModal(true);
    };

    // Buka modal untuk edit drawing
    const handleOpenEditDrawing = (drawing) => {
        setEditingDrawing(drawing);
        let specs = [];
        if (Array.isArray(drawing.fitup_specs)) {
            specs = drawing.fitup_specs;
        } else if (typeof drawing.fitup_specs === 'string') {
            try { specs = JSON.parse(drawing.fitup_specs); } catch (e) { specs = []; }
        }
        if (specs.length === 0 && (drawing.material_spec || drawing.size_range)) {
            specs = [{ size: drawing.size_range || '', schedule: '', material_spec: drawing.material_spec || '' }];
        }
        if (specs.length === 0) {
            specs = [{ size: '', schedule: '', material_spec: '' }];
        }

        let sNum = 1;
        let sTot = 1;
        if (drawing.sheet) {
            const m = drawing.sheet.match(/Sheet\s+(\d+)\s+of\s+(\d+)/i);
            if (m) {
                sNum = parseInt(m[1], 10) || 1;
                sTot = parseInt(m[2], 10) || 1;
            }
        }

        const matchedService = lineServices.find(s => s.line_no === drawing.line_no);

        let rawSpoolData = drawing.spool_data;
        if (typeof rawSpoolData === 'string') {
            try { rawSpoolData = JSON.parse(rawSpoolData); } catch (e) { rawSpoolData = []; }
        }
        if (!Array.isArray(rawSpoolData) || rawSpoolData.length === 0) {
            rawSpoolData = [
                {
                    spool_no: 'SP-01',
                    joints_count: Math.max(parseInt(drawing.total_joints, 10) || 1, 1)
                }
            ];
        }

        const calculatedTotalJoints = rawSpoolData.reduce((acc, sp) => acc + (parseInt(sp.joints_count, 10) || 0), 0);

        setDrawingForm({
            drawing_no: drawing.drawing_no || '',
            title: drawing.title || '',
            line_no: drawing.line_no || '',
            line_service: drawing.line_service || '',
            line_service_id: matchedService ? String(matchedService.id) : '',
            create_line_service: '',
            pid_drawing_id: drawing.pid_drawing_id ? String(drawing.pid_drawing_id) : '',
            ga_drawing_id: drawing.ga_drawing_id ? String(drawing.ga_drawing_id) : '',
            area: drawing.area || '',
            sheet_num: sNum,
            sheet_total: sTot,
            sheet: drawing.sheet || `Sheet ${sNum} of ${sTot}`,
            rev: drawing.rev || '0',
            material_spec: drawing.material_spec || '',
            size_range: drawing.size_range || '',
            total_dia_inch: drawing.total_dia_inch || '',
            total_joints: calculatedTotalJoints || drawing.total_joints || 1,
            total_spools: rawSpoolData.length,
            spool_data: rawSpoolData,
            fitup_specs: specs,
            distributed_to: drawing.distributed_to || '',
            distribution_date: toDateInput(drawing.distribution_date),
            status: drawing.status || 'active'
        });
        setDrawingFile(null);
        setDrawingError('');
        loadJointSheet(drawing.id);
        setTargetProjectId(drawing.project_id ? String(drawing.project_id) : '');
        setShowDrawingModal(true);
    };

    // Delete drawing
    const handleDeleteDrawing = async (drawingId) => {
        if (!(await confirmDelete('Hapus drawing ini?'))) return;
        try {
            await api.del(`/drawings/${drawingId}`);
            if (selectedDrawing && selectedDrawing.id === drawingId) {
                setSelectedDrawing(null);
            }
            if (onReload) await onReload();
        } catch (err) {
            alert(err.message || 'Gagal menghapus drawing');
        }
    };

    // Handler: save or update drawing
    const handleSaveDrawing = async (event) => {
        event.preventDefault();
        setDrawingError('');
        if (!sheetReady || jointRowsLoading) { setDrawingError('Data joint/material belum berhasil dimuat. Tutup dan buka kembali drawing sebelum menyimpan.'); return; }
        if (!targetProjectId) {
            setDrawingError('Pilih project terlebih dahulu.');
            return;
        }
        if (!String(drawingForm.line_no || '').trim()) {
            setDrawingError('Pilih Line Service dari master atau ketik Line No baru; Line Number terisi otomatis.');
            return;
        }
        if (drawingForm.create_line_service && !String(drawingForm.line_service || '').trim()) {
            setDrawingError('Isi Service Name untuk line baru.');
            return;
        }
        const dupIsoGroups = findDuplicateIsoMaterials(isoMaterials);
        if (dupIsoGroups.length > 0) {
            const first = dupIsoGroups[0][0].item;
            const msg = `Item "${first.component_type}${first.material_spec ? ` · ${first.material_spec}` : ''}" dengan ukuran (${first.size}) dan schedule (${first.schedule || '-'}) yang sama diinput lebih dari 1x di 4. Material Isometric.`;
            setDrawingError(`${msg} Hapus atau ubah salah satu sebelum menyimpan.`);
            showAlert(msg, {
                title: 'Duplikasi Data Material',
                tone: 'warning',
                hint: 'Hapus atau ubah ukuran/schedule salah satu item sebelum menyimpan.',
            });
            return;
        }
        // Isian wajib joint dicek sebelum drawing disimpan agar tidak tersimpan setengah.
        const jointCheck = validateJointRows(jointRows);
        if (Object.keys(jointCheck).length > 0) {
            setJointErrors(jointCheck);
            setJointRows((prev) => prev.map((row, idx) => (
                Object.keys(jointCheck).some((key) => key.startsWith(`joints.${idx}.`)) ? { ...row, collapsed: false } : row
            )));
            setDrawingError('Lengkapi isian joint yang ditandai merah di bagian 4.');
            return;
        }
        setDrawingLoading(true);
        try {
            const data = new FormData();
            // Saat edit, kolom opsional yang dikosongkan harus ikut terkirim agar terhapus di server.
            const clearable = ['title', 'line_no', 'line_service', 'area', 'total_dia_inch', 'distributed_to', 'distribution_date', 'pid_drawing_id', 'ga_drawing_id'];
            data.append('drawing_type', 'ISOMETRIC');
            Object.keys(drawingForm).forEach((key) => {
                if (key === 'material_spec' || key === 'size_range' || key === 'fitup_specs') return; // diturunkan dari fitup_specs
                if (key === 'fitup_specs') {
                    // Joint yang sudah dimuat jadi sumber; drawing lama tanpa joint tetap memakai daftar tersimpan.
                    const fromJoints = fitupSpecsFromJoints(jointRows);
                    const validSpecs = (fromJoints.length ? fromJoints : (drawingForm.fitup_specs || []))
                        .filter(s => s.size || s.schedule || s.material_spec);
                    data.append('fitup_specs', JSON.stringify(validSpecs));
                    if (validSpecs.length > 0 || editingDrawing) {
                        data.append('material_spec', validSpecs.map(s => s.material_spec).filter(Boolean).join(', '));
                        data.append('size_range', validSpecs.map(s => s.size).filter(Boolean).join(', '));
                    }
                } else if (['spool_data', 'total_spools', 'total_joints', 'total_dia_inch'].includes(key)) {
                    // Dihitung server dari joint bagian 4 setelah joint disimpan.
                } else if ((drawingForm[key] !== '' && drawingForm[key] !== null) || (editingDrawing && clearable.includes(key))) {
                    data.append(key, drawingForm[key] ?? '');
                }
            });
            data.append('project_id', targetProjectId);
            // Nilai lama (data sebelum dropdown master) tidak ikut didaftarkan saat sekadar diedit.
            const newParam = (options, field) => isNewParamValue(options, drawingForm[field])
                && (!editingDrawing || String(drawingForm[field]).trim() !== String(editingDrawing[field] || '').trim());
            const addPlantArea = newParam(plantAreaOptions, 'area');
            const addDistribution = newParam(distributionTargetOptions, 'distributed_to');
            if (addPlantArea) data.append('create_plant_area', '1');
            if (addDistribution) data.append('create_distribution_target', '1');
            if (drawingFile) data.append('file', await compressImageFile(drawingFile));

            const token = api.getToken();
            const url = editingDrawing ? `/api/drawings/${editingDrawing.id}` : '/api/drawings';
            if (editingDrawing) {
                data.append('_method', 'PUT');
            }

            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: data
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.message || 'Gagal menyimpan berkas drawing');
            }
            const savedDrawing = await res.json().catch(() => null);

            const failedSheets = [];
            // Automasi Opsi B: Buat lembar berikutnya (Sheet 2..N) sebagai draft bersih jika checkbox aktif
            if (!editingDrawing && autoGenerateRemainingSheets && Number(drawingForm.sheet_num) === 1 && Number(drawingForm.sheet_total) > 1) {
                const totalSheets = Number(drawingForm.sheet_total);
                const baseDrawingNo = drawingForm.drawing_no.trim();

                // Semua sheet memakai nomor drawing yang sama; pembedanya kolom Sheet ("2 of 3").
                for (let s = 2; s <= totalSheets; s++) {
                    const sheetData = new FormData();
                    sheetData.append('project_id', targetProjectId);
                    sheetData.append('drawing_no', baseDrawingNo);
                    sheetData.append('line_no', drawingForm.line_no || '');
                    sheetData.append('line_service', drawingForm.line_service || '');
                    if (drawingForm.line_service_id) {
                        sheetData.append('line_service_id', drawingForm.line_service_id);
                    }
                    sheetData.append('area', drawingForm.area || '');
                    sheetData.append('sheet', `Sheet ${s} of ${totalSheets}`);
                    sheetData.append('rev', drawingForm.rev || '0');
                    sheetData.append('title', `${drawingForm.title || 'Isometric Drawing'} (Sheet ${s})`);
                    sheetData.append('distributed_to', drawingForm.distributed_to || '');
                    sheetData.append('distribution_date', drawingForm.distribution_date || '');
                    sheetData.append('status', drawingForm.status || 'active');

                    // Sesuai Opsi B: Spesifikasi material, total_joints, total_dia_inch, dan berkas file dikosongkan
                    sheetData.append('fitup_specs', JSON.stringify([]));
                    sheetData.append('material_spec', '');
                    sheetData.append('size_range', '');
                    sheetData.append('total_dia_inch', '0');
                    // Sheet baru belum punya joint; total diisi server saat joint-nya disimpan.
                    sheetData.append('total_joints', '0');
                    sheetData.append('total_spools', '0');
                    sheetData.append('spool_data', JSON.stringify([]));

                    try {
                        const sheetRes = await fetch('/api/drawings', {
                            method: 'POST',
                            headers: {
                                Accept: 'application/json',
                                ...(token ? { Authorization: `Bearer ${token}` } : {})
                            },
                            body: sheetData
                        });
                        if (!sheetRes.ok) {
                            const sheetErr = await sheetRes.json().catch(() => ({}));
                            throw new Error(sheetErr.message || `HTTP ${sheetRes.status}`);
                        }
                    } catch (err) {
                        failedSheets.push(`Sheet ${s}: ${err.message}`);
                    }
                }
            }

            // Bagian 4: joint & welding disimpan setelah drawing punya id (satu transaksi di server).
            setJointErrors({});
            const savedId = savedDrawing?.id || editingDrawing?.id;
            if (savedId) {
                try {
                    const synced = syncJointMaterialsToPoint4(jointRows, isoMaterials);
                    if (synced.materials !== isoMaterials) setIsoMaterials(synced.materials);
                    if (synced.joints !== jointRows) setJointRows(synced.joints);
                    await api.put(`/drawings/${savedId}/joint-sheet`, {
                        joints: jointSheetPayload(synced.joints),
                        materials: synced.materials,
                        removed_joint_ids: removedJointIds,
                    });
                } catch (err) {
                    // Drawing sudah tersimpan: form beralih ke mode ubah agar joint bisa diperbaiki lalu disimpan ulang.
                    if (!editingDrawing && savedDrawing) setEditingDrawing(savedDrawing);
                    setJointErrors(err.errors || {});
                    setJointRows((prev) => prev.map((row, idx) => (
                        Object.keys(err.errors || {}).some((key) => key.startsWith(`joints.${idx}.`)) ? { ...row, collapsed: false } : row
                    )));
                    setDrawingError(`Data drawing tersimpan, tetapi joint belum tersimpan: ${err.message}`);
                    if (failedSheets.length > 0) alert(`Sheet 1 tersimpan, tetapi sheet berikut gagal dibuat:\n${failedSheets.join('\n')}`);
                    return;
                }
            }

            if (drawingForm.create_line_service) {
                api.get('/line-services')
                    .then((res) => setLineServices(Array.isArray(res) ? res : []))
                    .catch(() => {});
            }
            if (addPlantArea || addDistribution) {
                api.get('/system-parameters')
                    .then((res) => setSystemParameters(Array.isArray(res) ? res : []))
                    .catch(() => {});
            }
            setShowDrawingModal(false);
            setEditingDrawing(null);
            setDrawingFile(null);
            setDrawingForm(emptyDrawingForm());
            // Tutup modal segera lalu segarkan daftar di latar belakang agar simpan terasa responsif.
            if (onReload) void onReload(editingDrawing ? 'Drawing berhasil diperbarui.' : 'Drawing baru berhasil ditambahkan.');
            if (failedSheets.length > 0) {
                alert(`Sheet 1 tersimpan, tetapi sheet berikut gagal dibuat:\n${failedSheets.join('\n')}`);
            }
        } catch (err) {
            setDrawingError(err.message || 'Gagal menyimpan drawing isometrik');
        } finally {
            setDrawingLoading(false);
        }
    };

    const showDirectoryEmpty = !loading
        && filteredFolders.length === 0
        && unassignedDrawings.length === 0;

    /* Modul engineering yang datanya terisolasi per project. Master data
       (Material Standard, Diameter & Thickness) tidak ikut dijaga karena
       isinya katalog global, bukan data project. */
    const PROJECT_SCOPED_TABS = ['isometric', 'drawing_ga', 'drawing_pid', 'welding_map', 'line_service', 'boq', 'bom', 'document_control'];
    const isProjectMissing = PROJECT_SCOPED_TABS.includes(activeEngTab) && !selectedProjectId;
    const guardedSectionLabel = ENG_SUB_TABS.find((tab) => tab.id === activeEngTab)?.label || 'Modul engineering';

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">

            {error && (
                <div className="alert alert-danger py-2 mb-4" role="alert">
                    <strong className="fw-bold">Gagal memuat data.</strong> {error}
                </div>
            )}

            {/* ============================================================
                GUARD: modul per-project tidak memuat data sebelum project dipilih
                ============================================================ */}
            {isProjectMissing && (
                <ProjectGuard
                    sectionLabel={guardedSectionLabel}
                    projects={folderList}
                    activeProjectId={selectedProjectId || ''}
                    loading={loading}
                    onSelectProject={(id) => setSelectedProjectId(id || null)}
                    onOpenProjectList={() => {
                        if (onSelectTab) onSelectTab('project_list');
                    }}
                />
            )}

            {/* ============================================================
                MODUL 0: Project List (Table / List View)
                ============================================================ */}
            {activeEngTab === 'project_list' && (
                <div>
                    <div className="mb-4">
                        <h2 className="h3 fw-bolder text-dark mb-0" style={{ letterSpacing: '-0.02em' }}>
                            Project List
                        </h2>
                    </div>

                    {/* Empat hitungan dari satu kumpulan data, diperlakukan setara (R-14) */}
                    <div className="row g-3 mb-4">
                        <div className="col-6 col-lg-3">
                            <div className="pcm-tile">
                                <span className="pcm-tile__label">Total Projects</span>
                                <strong className="pcm-tile__value">
                                    {folderList.length}
                                    <span className="pcm-tile__unit">projects</span>
                                </strong>
                            </div>
                        </div>
                        <div className="col-6 col-lg-3">
                            <div className="pcm-tile">
                                <span className="pcm-tile__label">Active Clients</span>
                                <strong className="pcm-tile__value">
                                    {clientOptions.length}
                                    <span className="pcm-tile__unit">clients</span>
                                </strong>
                            </div>
                        </div>
                        <div className="col-6 col-lg-3">
                            <div className="pcm-tile">
                                <span className="pcm-tile__label">Total Drawings</span>
                                <strong className="pcm-tile__value pcm-tile__value--primary">
                                    {drawings.length}
                                    <span className="pcm-tile__unit">drawings</span>
                                </strong>
                            </div>
                        </div>
                        <div className="col-6 col-lg-3">
                            <div className="pcm-tile">
                                <span className="pcm-tile__label">Unassigned</span>
                                <strong
                                    className={`pcm-tile__value${unassignedDrawings.length > 0 ? ' pcm-tile__value--warning' : ''}`}
                                >
                                    {unassignedDrawings.length}
                                    <span className="pcm-tile__unit">files</span>
                                </strong>
                            </div>
                        </div>
                    </div>

                    {/* Search Bar Tunggal & Bersih */}
                    <div className="mb-4">
                        <div className="pcm-search w-100" style={{ maxWidth: '100%' }}>
                            <span className="pcm-search__icon"><IconSearch size="sm" /></span>
                            <input
                                type="text"
                                className="form-control form-control-sm pcm-filter-input w-100"
                                placeholder="Cari nama project, client, job no..."
                                aria-label="Cari project"
                                value={searchFolder}
                                onChange={(e) => {
                                    setSearchFolder(e.target.value);
                                    setProjectListPage(1);
                                }}
                            />
                        </div>
                    </div>

                    {loading && folderList.length === 0 && (
                        <div className="pcm-state" role="status" aria-live="polite">
                            <span className="spinner-border spinner-border-sm text-primary mb-2" aria-hidden="true" />
                            <p className="pcm-state__title">Memuat daftar project</p>
                            <p className="pcm-state__text">Fetching projects and drawing registers from server.</p>
                        </div>
                    )}

                    {showDirectoryEmpty && (
                        <div className="pcm-state">
                            <span className="pcm-state__icon"><IconFile size="lg" /></span>
                            <h2 className="pcm-state__title">Belum ada project terdaftar</h2>
                            <p className="pcm-state__text">
                                Projects are created and managed via Admin or Progress Control modules.
                            </p>
                        </div>
                    )}

                    {!showDirectoryEmpty && (!loading || folderList.length > 0) && (
                        <div className="pcm-card">
                            <div className="table-responsive">
                                <table className="table table-hover align-middle pcm-table mb-0">
                                    <thead>
                                        <tr>
                                            <th scope="col" className="text-center" style={{ width: '140px' }}>
                                                <span className="pcm-th-title">Job No</span>
                                            </th>
                                            <th scope="col" className="text-start ps-3" style={{ minWidth: '260px' }}>
                                                <span className="pcm-th-title">Project Name</span>
                                            </th>
                                            <th scope="col" className="text-start ps-3" style={{ minWidth: '200px' }}>
                                                <span className="pcm-th-title">Client</span>
                                            </th>
                                            <th scope="col" className="text-center" style={{ width: '115px' }}>
                                                <span className="pcm-th-title">Drawings</span>
                                            </th>
                                            <th scope="col" className="text-center" style={{ width: '105px' }}>
                                                <span className="pcm-th-title">Joints</span>
                                            </th>
                                            <th scope="col" className="text-center" style={{ width: '125px' }}>
                                                <span className="pcm-th-title">Aksi</span>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paginatedProjectRows.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} className="py-5 text-center">
                                                    <div className="pcm-state border-0 bg-transparent py-3">
                                                        <p className="pcm-state__title">Tidak ada project yang cocok dengan filter</p>
                                                        <p className="pcm-state__text mb-3">
                                                            Try adjusting or clearing your search query.
                                                        </p>
                                                        {searchFolder && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-sm btn-outline-secondary"
                                                                onClick={() => {
                                                                    setSearchFolder('');
                                                                    setProjectListPage(1);
                                                                }}
                                                            >
                                                                Hapus pencarian
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ) : (
                                            paginatedProjectRows.map((row) => (
                                                <tr
                                                    key={row.id}
                                                    onClick={() => {
                                                        setSelectedProjectId(row.id);
                                                        if (onSelectTab) onSelectTab('engineering');
                                                    }}
                                                    style={{
                                                        cursor: 'pointer',
                                                        backgroundColor: row._isUnassigned ? '#fffdfa' : undefined
                                                    }}
                                                >
                                                    <td className="text-center">
                                                        <span
                                                            className={`pcm-chip ${row._isUnassigned ? 'pcm-chip--warning' : 'pcm-chip--neutral'} pcm-code`}
                                                            style={{ fontSize: '0.75rem', padding: '0.18rem 0.55rem' }}
                                                        >
                                                            {row.job_no || 'NO JOB'}
                                                        </span>
                                                    </td>
                                                    <td className="text-start ps-3">
                                                        <div
                                                            className="fw-bold"
                                                            style={{ fontSize: '0.9rem', color: '#0f172a' }}
                                                        >
                                                            {row.name}
                                                        </div>
                                                    </td>
                                                    <td className="text-start ps-3">
                                                        <span className="fw-semibold" style={{ fontSize: '0.84rem', color: '#0f172a' }}>
                                                            {row.client || 'General Client'}
                                                        </span>
                                                    </td>
                                                    <td className="text-center">
                                                        <span className="fw-bold pcm-code" style={{ color: '#0f172a' }}>
                                                            {row.drawings_count || 0}
                                                        </span>
                                                    </td>
                                                    <td className="text-center">
                                                        <span className="fw-bold pcm-code" style={{ color: '#0f172a' }}>
                                                            {row.total_joints || 0}
                                                        </span>
                                                    </td>
                                                    <td className="text-center">
                                                        <button
                                                            type="button"
                                                            className="btn btn-sm fw-bold px-3 py-1 d-inline-flex align-items-center gap-1"
                                                            style={{
                                                                backgroundColor: '#1e3a8a',
                                                                borderColor: '#1e3a8a',
                                                                color: '#ffffff',
                                                                fontSize: '0.78rem'
                                                            }}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setSelectedProjectId(row.id);
                                                                if (onSelectTab) onSelectTab('engineering');
                                                            }}
                                                        >
                                                            <span>Open</span>
                                                            <IconChevronRight size="sm" />
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {projectListRows.length > projectListPageSize && (
                                <div
                                    className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-top bg-white"
                                    style={{
                                        borderBottomLeftRadius: 'var(--pcm-radius-card)',
                                        borderBottomRightRadius: 'var(--pcm-radius-card)'
                                    }}
                                >
                                    <div className="pcm-cell-sub" style={{ fontSize: '0.8125rem', color: '#1e293b' }}>
                                        Showing <strong>{(safeProjectPage - 1) * projectListPageSize + 1}</strong> &ndash;{' '}
                                        <strong>{Math.min(safeProjectPage * projectListPageSize, projectListRows.length)}</strong> of{' '}
                                        <strong>{projectListRows.length}</strong> projects
                                        <span className="ms-2 text-muted fw-normal">
                                            (Page <strong>{safeProjectPage}</strong> of <strong>{totalProjectPages}</strong>)
                                        </span>
                                    </div>
                                    <div className="d-flex align-items-center gap-1.5">
                                        <button
                                            type="button"
                                            className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center"
                                            disabled={safeProjectPage <= 1}
                                            onClick={() => setProjectListPage(Math.max(1, safeProjectPage - 1))}
                                            title="Previous page"
                                            aria-label="Previous page"
                                        >
                                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                <polyline points="15 18 9 12 15 6" />
                                            </svg>
                                        </button>
                                        <button
                                            type="button"
                                            className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center"
                                            disabled={safeProjectPage >= totalProjectPages}
                                            onClick={() => setProjectListPage(Math.min(totalProjectPages, safeProjectPage + 1))}
                                            title="Next page"
                                            aria-label="Next page"
                                        >
                                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                <polyline points="9 18 15 12 9 6" />
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ============================================================
                MODUL 1: Isometric Drawing Register (Table View)
                ============================================================ */}
            {activeEngTab === 'isometric' && !isProjectMissing && (
                <div>
                    {/* Header Banner: Tergantung apakah Project Terkunci (Strict) atau Mode Global */}
                    {selectedProjectId && activeProject ? (
                        <ProjectSummaryHeader
                            project={activeProject}
                            badge="Isometric Drawing"
                            onBack={() => {
                                setSelectedProjectId(null);
                                if (onSelectTab) onSelectTab('project_list');
                            }}
                            stats={[
                                { label: 'Drawing', value: activeProject.drawings_count ?? 0 },
                                { label: 'Joints', value: activeProject.total_joints ?? 0 },
                            ]}
                        />
                    ) : (
                        <div className="bg-white border rounded p-4 mb-4 shadow-sm">
                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
                                <div className="min-w-0">
                                    <h1 className="h3 fw-bolder text-dark mb-1 text-truncate" style={{ letterSpacing: '-0.02em' }}>
                                        Isometric Drawing Register
                                    </h1>
                                    <p className="text-muted small mb-0">
                                        Displaying all isometric drawings. Select a project in <strong>Project List</strong> or dropdown to lock into strict project mode.
                                    </p>
                                </div>
                                <div className="d-flex align-items-center gap-2">
                                    <button
                                        type="button"
                                        className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2"
                                        style={{ borderRadius: '6px' }}
                                        onClick={() => { if (onSelectTab) onSelectTab('project_list'); }}
                                    >
                                        Open Project List
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Toolbar: Search, Lock Project (if not strict), and Add Drawing */}
                    <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                        <div className="pcm-register-search">
                            <div className="pcm-search w-100" style={{ maxWidth: '100%' }}>
                                <span className="pcm-search__icon"><IconSearch size="sm" /></span>
                                <input
                                    type="text"
                                    className="form-control form-control-sm pcm-filter-input w-100"
                                    placeholder="Cari nomor drawing, line no, area, judul..."
                                    aria-label="Cari drawing"
                                    value={searchDrawing}
                                    onChange={(e) => setSearchDrawing(e.target.value)}
                                />
                            </div>
                        </div>

                        {/* Jika belum strict, sediakan dropdown kunci proyek langsung di baris search */}
                        {!selectedProjectId && (
                            <PcmSelect
                                value=""
                                onChange={(e) => {
                                    if (e.target.value) {
                                        setSelectedProjectId(e.target.value);
                                    }
                                }}
                                style={{ width: 'auto', minWidth: '220px' }}
                                aria-label="Lock to Project"
                            >
                                <option value="">-- Lock to Specific Project --</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.client ? `[${p.client}] ` : ''}{p.name} ({p.job_no || 'NO JOB'})
                                    </option>
                                ))}
                            </PcmSelect>
                        )}

                        {selectedProjectId && selectedProjectId !== 'unassigned' && (
                            <button
                                type="button"
                                className="btn btn-success btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-2 pcm-btn-export"
                                onClick={downloadIsoReport}
                                disabled={isoReportBusy}
                                title="Unduh laporan ISO project ke Excel"
                            >
                                {isoReportBusy && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
                                {isoReportBusy ? 'Membuat Excel...' : 'Laporan Project'}
                            </button>
                        )}

                        {canEdit && (
                            <button
                                type="button"
                                className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-1.5"
                                style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a', color: '#ffffff' }}
                                onClick={() => handleOpenCreateDrawing(selectedProjectId)}
                            >
                                <IconPlus size="sm" />
                                <span>Tambah Drawing</span>
                            </button>
                        )}
                    </div>

                    <div className="pcm-card">
                        <div className="table-responsive">
                            <table className="table table-hover align-middle pcm-table mb-0">
                                <thead>
                                    <tr>
                                        <th scope="col" className="text-center" style={{ width: canEdit ? '42%' : '50%' }}>
                                            <span className="pcm-th-title">Drawing Number</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ width: canEdit ? '16%' : '20%' }}>
                                            <span className="pcm-th-title">Sheet</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ width: canEdit ? '21%' : '30%' }}>
                                            <span className="pcm-th-title">File PDF</span>
                                        </th>
                                        {canEdit && (
                                            <th scope="col" className="text-center" style={{ width: '21%' }}>
                                                <span className="pcm-th-title">Aksi</span>
                                            </th>
                                        )}
                                    </tr>
                                </thead>
                                <tbody>
                                    {activeFolderDrawings.length === 0 ? (
                                        <tr>
                                            <td colSpan={canEdit ? 4 : 3} className="py-5 text-center">
                                                <div className="pcm-state border-0 bg-transparent py-4">
                                                    <span className="pcm-state__icon"><IconFile size="lg" /></span>
                                                    <p className="pcm-state__title">Belum ada drawing di project ini</p>
                                                    <p className="pcm-state__text">
                                                        Gunakan tombol Tambah Drawing untuk menambahkan drawing isometrik pertama.
                                                    </p>
                                                </div>
                                            </td>
                                        </tr>
                                    ) : (
                                        activeFolderDrawings.map((d, idx) => (
                                            /* Tabel ringkas: detail lengkap (revisi, line, fit-up, joint, status, Excel)
                                               ada di modal yang terbuka saat baris diklik. */
                                            <tr
                                                key={d.id || idx}
                                                className="pcm-row-link"
                                                onClick={() => setSelectedDrawing(d)}
                                                title="Klik untuk melihat detail isometrik"
                                            >
                                                <td className="text-center">
                                                    <div className="fw-bold pcm-code" style={{ fontSize: '0.875rem', color: '#0f172a' }}>
                                                        {d.drawing_no}
                                                    </div>
                                                    {!selectedProjectId && (
                                                        <div className="mt-1">
                                                            <span className="pcm-chip pcm-chip--neutral pcm-code" style={{ fontSize: '0.6875rem', padding: '0.1rem 0.4rem', border: '1px solid #cbd5e1', backgroundColor: '#ffffff' }}>
                                                                {projectMap[d.project_id]?.name || (d.project_id ? `Project #${d.project_id}` : 'Unassigned')}
                                                            </span>
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="text-center">
                                                    {sheetLabel(d.sheet) ? (
                                                        <span className="fw-semibold text-nowrap" style={{ color: '#0f172a' }}>{sheetLabel(d.sheet)}</span>
                                                    ) : (
                                                        <span className="pcm-cell-sub" title="Sheet belum diisi di form drawing">-</span>
                                                    )}
                                                </td>
                                                <td className="text-center" onClick={(e) => e.stopPropagation()}>
                                                    {d.scan_path ? (
                                                        <ViewAction
                                                            label="Lihat File"
                                                            title="Lihat File"
                                                            onClick={() => openDrawingFile(d)}
                                                        />
                                                    ) : (
                                                        <span className="pcm-cell-sub">Tanpa file</span>
                                                    )}
                                                </td>
                                                {canEdit && (
                                                    <td className="text-center text-nowrap pcm-action-cell" onClick={(e) => e.stopPropagation()}>
                                                        <ActionGroup>
                                                            <EditAction onClick={() => handleOpenEditDrawing(d)} title="Edit Drawing" />
                                                            <DeleteAction onClick={() => handleDeleteDrawing(d.id)} title="Hapus Drawing" />
                                                        </ActionGroup>
                                                    </td>
                                                )}
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ============================================================
                MODUL 2: Line Service (ENG-001 / ENG-008)
                ============================================================ */}
            <Suspense fallback={<EngSubFallback />}>
            {activeEngTab === 'line_service' && !isProjectMissing && (
                <LineServiceSection
                    user={user}
                    projects={projects}
                    activeProject={activeProject}
                    activeProjectId={selectedProjectId}
                    initialLines={lineServices}
                    onLinesChange={setLineServices}
                    onToast={notify}
                />
            )}

            {activeEngTab === 'drawing_ga' && !isProjectMissing && (
                <ReferenceDrawingSection
                    drawingType="GA"
                    user={user}
                    projects={projects}
                    drawings={drawings}
                    systemParameters={systemParameters}
                    activeProjectId={selectedProjectId}
                    onBack={() => {
                        setSelectedProjectId(null);
                        if (onSelectTab) onSelectTab('project_list');
                    }}
                    onReload={onReload}
                />
            )}

            {activeEngTab === 'drawing_pid' && !isProjectMissing && (
                <ReferenceDrawingSection
                    drawingType="PID"
                    user={user}
                    projects={projects}
                    drawings={drawings}
                    systemParameters={systemParameters}
                    activeProjectId={selectedProjectId}
                    onBack={() => {
                        setSelectedProjectId(null);
                        if (onSelectTab) onSelectTab('project_list');
                    }}
                    onReload={onReload}
                />
            )}

            {/* ============================================================
                MODUL 3: Welding Map (ENG-002 / ENG-009)
                ============================================================ */}
            {activeEngTab === 'welding_map' && !isProjectMissing && (
                <WeldingMapSection onOpenDrawing={handleOpenEditDrawing} user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={notify} />
            )}

            {/* ============================================================
                MODUL 4: Bill of Quantity / BOQ (ENG-003 / ENG-010)
                ============================================================ */}
            {activeEngTab === 'boq' && !isProjectMissing && (
                <BoqSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={notify} />
            )}

            {/* ============================================================
                MODUL 5: Bill of Material / BOM / MTO (ENG-004 / ENG-011)
                ============================================================ */}
            {activeEngTab === 'bom' && !isProjectMissing && (
                <BomSection
                    onOpenDrawing={handleOpenEditDrawing}
                    user={user}
                    projects={projects}
                    drawings={drawings}
                    materialStandards={materialStandards}
                    pipeStandards={pipeStandards}
                    systemParameters={systemParameters}
                    onMasterAdded={(kind, saved) => (kind === 'material'
                        ? setMaterialStandards((prev) => [...prev, saved])
                        : setPipeStandards((prev) => [...prev, saved]))}
                    activeProject={activeProject}
                    activeProjectId={selectedProjectId}
                    onToast={notify}
                />
            )}

            {/* ============================================================
                MODUL 6: Material Standart (ENG-005 / ENG-012)
                ============================================================ */}
            {(activeEngTab === 'material_standard' || activeEngTab === 'material_pipe' || activeEngTab === 'material_fitting' || activeEngTab === 'material_additional' || activeEngTab === 'pipe_standard' || activeEngTab === 'pipe_schedule' || activeEngTab === 'pipe_table' || activeEngTab === 'fitting_table') && (
                <MaterialStandardSection
                    user={user}
                    onToast={(msg) => onReload?.(msg, { withMasters: true })}
                    initialView={['material_standard', 'material_pipe', 'material_fitting', 'material_additional'].includes(activeEngTab) ? 'material' : 'pipe'}
                    activeSection={activeEngTab}
                />
            )}

            {/* ============================================================
                MODUL 7: Document Control (ENG-006 / ENG-013)
                ============================================================ */}
            {activeEngTab === 'document_control' && !isProjectMissing && (
                <DocumentControlSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={notify} />
            )}
            </Suspense>

            {/* ============================================================
                MODAL 2: input / edit drawing isometrik
                ============================================================ */}
            {showDrawingModal && (
                <div
                    className="modal show d-block pcm-modal"
                    tabIndex="-1"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pcm-drawing-modal-title"
                    onMouseDown={closeOnBackdrop(setShowDrawingModal)}
                >
                    <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                        <form className="modal-content border-0" onSubmit={handleSaveDrawing}>
                            <div className="modal-header py-3 px-4">
                                <div>
                                    <h2 className="h4 fw-bold text-dark mb-0" id="pcm-drawing-modal-title">
                                        {editingDrawing ? 'Edit Drawing Isometrik' : 'Tambah Drawing Isometrik'}
                                    </h2>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    aria-label="Tutup"
                                    onClick={() => setShowDrawingModal(false)}
                                />
                            </div>

                            <div className="modal-body p-4">
                                {drawingError && (
                                    <div className="alert alert-danger py-2 mb-3" role="alert">{drawingError}</div>
                                )}

                                {/* Bagian 1: Berkas CAD/PDF (diisi pertama). Spool & joint diisi langsung di bagian 4. */}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">1. CAD/PDF File</div>
                                    {/* Upload Berkas Drawing CAD / PDF */}
                                    <div>
                                        <label className="form-label pcm-form-label mb-1" htmlFor="pcm-dwg-file">
                                            Berkas Drawing (CAD / PDF)
                                        </label>
                                        <input
                                            id="pcm-dwg-file"
                                            type="file"
                                            accept=".pdf,.dwg,.dxf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.doc,.docx,.zip"
                                            className="form-control form-control-sm"
                                            onChange={(e) => setDrawingFile(e.target.files[0])}
                                        />
                                        {editingDrawing && editingDrawing.scan_path && (
                                            <small className="text-muted d-block mt-1 text-truncate">
                                                Active file: <strong>{editingDrawing.scan_path.split('/').pop()}</strong>
                                            </small>
                                        )}
                                    </div>
                                </div>

                                {/* Bagian 2: Referensi Line Service (Terkunci Sesuai Proyek Aktif) */}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">2. Referensi Jalur Pipa (Line Service)</div>
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                                                <label className="form-label pcm-form-label mb-0" htmlFor="pcm-dwg-service">
                                                    Line Service (Master Acuan) <span className="text-danger">*</span>
                                                </label>
                                                {canEdit && (
                                                    <AddLink
                                                        label="+ Baru"
                                                        title="Tambah Line Service Baru"
                                                        onClick={() => setShowLineServiceModal(true)}
                                                    />
                                                )}
                                            </div>
                                            <SearchSelect
                                                value={drawingForm.create_line_service ? `new:${drawingForm.line_no}` : (drawingForm.line_service_id || '')}
                                                onChange={(val) => {
                                                    if (String(val).startsWith('new:')) return;
                                                    const typed = String(val || '').trim();
                                                    let chosen = lineServices.find((s) => String(s.id) === typed);
                                                    if (!chosen && typed) {
                                                        // Teks manual: pakai master yang Line No-nya sama, selain itu jadi line baru.
                                                        chosen = lineServices.find((s) => String(s.line_no || '').toUpperCase() === typed.toUpperCase());
                                                        if (!chosen) {
                                                            setDrawingForm({
                                                                ...drawingForm,
                                                                line_service_id: '',
                                                                create_line_service: '1',
                                                                line_no: typed.toUpperCase(),
                                                                line_service: drawingForm.create_line_service ? drawingForm.line_service : '',
                                                            });
                                                            return;
                                                        }
                                                    }
                                                    const sId = chosen ? String(chosen.id) : '';
                                                    let autoDrawingNo = drawingForm.drawing_no;
                                                    if (!autoDrawingNo && chosen && activeProject) {
                                                        const cleanJob = (activeProject.job_no || 'PROJ').trim();
                                                        autoDrawingNo = `${cleanJob}-ISO-${chosen.line_no}`;
                                                    }
                                                    setDrawingForm({
                                                        ...drawingForm,
                                                        line_service_id: sId,
                                                        create_line_service: '',
                                                        // Line Number selalu mengikuti master Line Service (tidak diketik manual).
                                                        line_service: chosen ? chosen.service_name : '',
                                                        line_no: chosen ? chosen.line_no : '',
                                                        drawing_no: autoDrawingNo || drawingForm.drawing_no
                                                    });
                                                }}
                                                options={drawingForm.create_line_service
                                                    ? [...lineServiceOptions, { value: `new:${drawingForm.line_no}`, label: `${drawingForm.line_no} (baru)` }]
                                                    : lineServiceOptions}
                                                placeholder="Pilih Line Service Atau Ketik Line No Baru"
                                                allowCustom
                                                ariaLabel="Line Service Master Reference"
                                                inputId="pcm-dwg-service"
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-line">
                                                Line Number
                                            </label>
                                            <input
                                                id="pcm-dwg-line"
                                                type="text"
                                                readOnly
                                                tabIndex={-1}
                                                aria-readonly="true"
                                                className="form-control form-control-sm pcm-code fw-bold"
                                                style={{ background: 'var(--pcm-canvas)', cursor: 'default' }}
                                                placeholder="Otomatis"
                                                value={drawingForm.line_no}
                                            />
                                        </div>

                                        {drawingForm.create_line_service && (
                                            <div className="col-12 col-md-6">
                                                <label className="form-label pcm-form-label" htmlFor="pcm-dwg-service-name">
                                                    Service Name <span className="text-danger">*</span>
                                                </label>
                                                <input
                                                    id="pcm-dwg-service-name"
                                                    type="text"
                                                    required
                                                    maxLength={128}
                                                    className="form-control form-control-sm"
                                                    placeholder="Isi Service Name Line Baru"
                                                    value={drawingForm.line_service}
                                                    onChange={(e) => setDrawingForm({ ...drawingForm, line_service: e.target.value })}
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Bagian 3: Identitas Gambar & Distribusi (3 Kolom x 2 Baris) */}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">3. Drawing Identity &amp; Area</div>
                                    <div className="row g-3">
                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-no">
                                                Isometric Drawing No <span className="text-danger">*</span>
                                            </label>
                                            <input
                                                id="pcm-dwg-no"
                                                type="text"
                                                required
                                                className="form-control form-control-sm pcm-code"
                                                placeholder="Isi Nomor Drawing Isometrik"
                                                value={drawingForm.drawing_no}
                                                onChange={(e) => setDrawingForm({ ...drawingForm, drawing_no: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-sheet-num">
                                                Sheet (Halaman) <span className="text-danger">*</span>
                                            </label>
                                            <div className="input-group">
                                                <span className="input-group-text">Sheet</span>
                                                <input
                                                    id="pcm-dwg-sheet-num"
                                                    type="number"
                                                    min="1"
                                                    className="form-control form-control-sm text-center"
                                                    value={drawingForm.sheet_num || 1}
                                                    onChange={(e) => {
                                                        const n = parseInt(e.target.value, 10) || 1;
                                                        setDrawingForm({
                                                            ...drawingForm,
                                                            sheet_num: n,
                                                            sheet: `Sheet ${n} of ${drawingForm.sheet_total || 1}`
                                                        });
                                                    }}
                                                />
                                                <span className="input-group-text">of</span>
                                                <input
                                                    id="pcm-dwg-sheet-tot"
                                                    type="number"
                                                    min="1"
                                                    className="form-control form-control-sm text-center"
                                                    value={drawingForm.sheet_total || 1}
                                                    onChange={(e) => {
                                                        const tot = Math.max(parseInt(e.target.value, 10) || 1, 1);
                                                        setDrawingForm({
                                                            ...drawingForm,
                                                            sheet_total: tot,
                                                            sheet: `Sheet ${drawingForm.sheet_num || 1} of ${tot}`
                                                        });
                                                    }}
                                                />
                                            </div>
                                            {!editingDrawing && (drawingForm.sheet_total || 1) > 1 && (drawingForm.sheet_num || 1) === 1 && (
                                                <div className="form-check mt-1">
                                                    <input
                                                        type="checkbox"
                                                        className="form-check-input"
                                                        id="pcm-auto-gen-sheets"
                                                        checked={autoGenerateRemainingSheets}
                                                        onChange={(e) => setAutoGenerateRemainingSheets(e.target.checked)}
                                                    />
                                                    <label className="form-check-label small fw-bold text-dark cursor-pointer text-nowrap" htmlFor="pcm-auto-gen-sheets">
                                                        Auto-generate Sheet 2 through {drawingForm.sheet_total} (Draft)
                                                    </label>
                                                </div>
                                            )}
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-rev">
                                                Revision No <span className="text-danger">*</span>
                                            </label>
                                            <PcmSelect
                                                id="pcm-dwg-rev"
                                                placeholder="Pilih Nomor Revisi"
                                                value={drawingForm.rev}
                                                onChange={(e) => setDrawingForm({ ...drawingForm, rev: e.target.value })}
                                            >
                                                <option value="0">Rev 0 (Issued For Construction)</option>
                                                <option value="A">Rev A (Internal Review)</option>
                                                <option value="B">Rev B (Client Review)</option>
                                                <option value="1">Rev 1</option>
                                                <option value="2">Rev 2 (As-Built)</option>
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-title">
                                                Drawing Title <span className="text-danger">*</span>
                                            </label>
                                            <input
                                                id="pcm-dwg-title"
                                                type="text"
                                                required
                                                className="form-control form-control-sm"
                                                placeholder="Isi Judul Drawing"
                                                value={drawingForm.title}
                                                onChange={(e) => setDrawingForm({ ...drawingForm, title: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-area">
                                                Plant Area <span className="text-danger">*</span>
                                            </label>
                                            <SearchSelect
                                                value={drawingForm.area || ''}
                                                onChange={(val) => setDrawingForm({ ...drawingForm, area: findParamOption(plantAreaOptions, val)?.value ?? String(val || '').trim() })}
                                                options={withNewParamOption(plantAreaOptions, drawingForm.area)}
                                                placeholder="Pilih Atau Ketik Plant Area Baru"
                                                allowCustom
                                                ariaLabel="Plant Area"
                                            />

                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-dist">
                                                Distribution Target
                                            </label>
                                            <SearchSelect
                                                value={drawingForm.distributed_to || ''}
                                                onChange={(val) => setDrawingForm({ ...drawingForm, distributed_to: findParamOption(distributionTargetOptions, val)?.value ?? String(val || '').trim() })}
                                                options={withNewParamOption(distributionTargetOptions, drawingForm.distributed_to)}
                                                placeholder="Pilih Atau Ketik Tujuan Distribusi Baru"
                                                allowCustom
                                                ariaLabel="Distribution Target"
                                            />

                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-pid">
                                                Referensi P&amp;ID
                                            </label>
                                            <SearchSelect
                                                inputId="pcm-dwg-pid"
                                                value={drawingForm.pid_drawing_id || ''}
                                                onChange={(val) => setDrawingForm({ ...drawingForm, pid_drawing_id: String(val || '') })}
                                                options={(drawings || [])
                                                    .filter((d) => String(d.project_id) === String(targetProjectId) && String(d.drawing_type || '').toUpperCase() === 'PID')
                                                    .map((d) => ({ value: String(d.id), label: `${d.drawing_no}${d.title ? ` — ${d.title}` : ''}` }))}
                                                placeholder="Pilih P&ID terkait (opsional)"
                                                allowCustom={false}
                                                ariaLabel="Referensi P&ID"
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-ga">
                                                Referensi General Arrangement (GA)
                                            </label>
                                            <SearchSelect
                                                inputId="pcm-dwg-ga"
                                                value={drawingForm.ga_drawing_id || ''}
                                                onChange={(val) => setDrawingForm({ ...drawingForm, ga_drawing_id: String(val || '') })}
                                                options={(drawings || [])
                                                    .filter((d) => String(d.project_id) === String(targetProjectId) && String(d.drawing_type || '').toUpperCase() === 'GA')
                                                    .map((d) => ({ value: String(d.id), label: `${d.drawing_no}${d.title ? ` — ${d.title}` : ''}` }))}
                                                placeholder="Pilih GA Drawing terkait (opsional)"
                                                allowCustom={false}
                                                ariaLabel="Referensi General Arrangement"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <IsometricMaterials
                                    items={isoMaterials}
                                    setItems={setIsoMaterials}
                                    jointRows={jointRows}
                                    setJointRows={setJointRows}
                                    standards={materialStandards}
                                    pipeStandards={pipeStandards}
                                    systemParameters={systemParameters}
                                    spoolOptions={Array.from(new Set(jointRows.map((r) => r.spool_no).filter(Boolean)))}
                                    canAddMaster={canEdit}
                                    onMasterAdded={(kind, saved) => (kind === 'material'
                                        ? setMaterialStandards((prev) => mergeMasterList(prev, saved))
                                        : setPipeStandards((prev) => mergeMasterList(prev, saved)))}
                                    loading={jointRowsLoading}
                                />
                                <DrawingJointSheet
                                    isoMaterials={isoMaterials}
                                    setIsoMaterials={setIsoMaterials}
                                    rows={jointRows}
                                    setRows={setJointRows}
                                    onRemoveUnmapped={(jointId) => setRemovedJointIds((prev) => [...prev, jointId])}
                                    materialStandards={materialStandards}
                                    materialIndex={materialIndex}
                                    canAddMaster={canEdit}
                                    onMasterAdded={(kind, saved) => (kind === 'material'
                                        ? setMaterialStandards((prev) => mergeMasterList(prev, saved))
                                        : setPipeStandards((prev) => mergeMasterList(prev, saved)))}
                                    pipeStandards={pipeStandards}
                                    systemParameters={systemParameters}
                                    errors={jointErrors}
                                    setErrors={setJointErrors}
                                    loading={jointRowsLoading}
                                />
                            </div>

                            <div className="modal-footer d-flex flex-column align-items-stretch gap-2">
                                {drawingError && (
                                    <div className="alert alert-danger py-2 px-3 mb-0 small" role="alert">{drawingError}</div>
                                )}
                                <div className="d-flex justify-content-end gap-2">
                                    <button
                                        type="submit"
                                        className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                        style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }}
                                        disabled={drawingLoading || jointRowsLoading || !sheetReady}
                                    >
                                        {drawingLoading ? 'Menyimpan...' : (editingDrawing ? 'Simpan Perubahan Drawing' : 'Simpan Drawing')}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <LineServiceFormModal
                show={showDrawingModal && showLineServiceModal}
                projectId={selectedProjectId && selectedProjectId !== 'unassigned' ? selectedProjectId : (targetProjectId || '')}
                initialLineNo={drawingForm.create_line_service ? drawingForm.line_no : ''}
                onSaved={(saved) => {
                    setLineServices((prev) => mergeMasterList(prev, saved));
                    let autoDrawingNo = drawingForm.drawing_no;
                    if (!autoDrawingNo && saved?.line_no && activeProject) {
                        const cleanJob = (activeProject.job_no || 'PROJ').trim();
                        autoDrawingNo = `${cleanJob}-ISO-${saved.line_no}`;
                    }
                    setDrawingForm((prev) => ({
                        ...prev,
                        line_service_id: saved?.id ? String(saved.id) : '',
                        create_line_service: '',
                        line_service: saved?.service_name || '',
                        line_no: saved?.line_no || '',
                        drawing_no: prev.drawing_no || autoDrawingNo || '',
                    }));
                    notify('Line Service berhasil ditambahkan.');
                }}
                onClose={() => setShowLineServiceModal(false)}
            />

            {/* ============================================================
                MODAL 2B: Kelola Fit-Up Specifications (Terpisah & Spesifik)
                ============================================================ */}
            {fitupModalDrawing && (
                <div
                    className="modal show d-block pcm-modal"
                    tabIndex="-1"
                    role="dialog"
                    aria-modal="true"
                    onMouseDown={(e) => {
                        if (e.target === event.currentTarget) setFitupModalDrawing(null);
                    }}
                >
                    <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable" style={{ maxWidth: '820px' }}>
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header">
                                <div>
                                    <h4 className="modal-title fw-bold text-dark mb-0">
                                        Manage Fit-Up Specs - <span className="pcm-code text-dark">{fitupModalDrawing.drawing_no}</span>
                                    </h4>
                                    <span className="pcm-modal__sub">
                                        Line No: <strong>{fitupModalDrawing.line_no || '-'}</strong> • Sheet: <strong>{fitupModalDrawing.sheet || 'Sheet 1 of 1'}</strong>
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    aria-label="Tutup"
                                    onClick={() => setFitupModalDrawing(null)}
                                />
                            </div>

                            <div className="modal-body">
                                {fitupError && (
                                    <div className="alert alert-danger py-2 small mb-3">{fitupError}</div>
                                )}

                                {/* Daftar Fit-Up Terdaftar */}
                                <div className="mb-4">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="fw-bold small text-uppercase" style={{ color: '#0f172a' }}>
                                            Registered Pipe Specifications ({fitupList.length})
                                        </span>
                                    </div>

                                    {fitupList.length === 0 ? (
                                        <div className="p-4 text-center border rounded bg-light">
                                            <p className="pcm-cell-sub mb-0">
                                                Belum ada spesifikasi fit-up untuk drawing ini. Isi spesifikasi komponen piping di form di bawah.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="table-responsive border rounded">
                                            <table className="table table-sm align-middle pcm-table mb-0">
                                                <thead>
                                                    <tr>
                                                        <th className="text-center" style={{ width: '45px' }}>No</th>
                                                        <th style={{ width: '130px' }}>Type</th>
                                                        <th>Material Spec</th>
                                                        <th className="text-center" style={{ width: '120px' }}>Size (NPS)</th>
                                                        <th className="text-center" style={{ width: '130px' }}>Schedule / Rating</th>
                                                        <th className="text-center" style={{ width: '70px' }}>Hapus</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {fitupList.map((sp, idx) => (
                                                        <tr key={idx}>
                                                            <td className="text-center pcm-cell-sub">{idx + 1}</td>
                                                            <td>
                                                                <span
                                                                    className="pcm-chip fw-bold border"
                                                                    style={{ ...getComponentBadgeStyle(sp.component_type || 'Pipe'), fontSize: '0.6875rem', padding: '0.15rem 0.5rem' }}
                                                                >
                                                                    {sp.component_type || 'Pipe'}
                                                                </span>
                                                            </td>
                                                            <td className="pcm-cell-strong">{sp.material_spec || '-'}</td>
                                                            <td className="text-center pcm-code fw-bold text-dark">{sp.size}</td>
                                                            <td className="text-center pcm-code">{sp.schedule}</td>
                                                            <td className="text-center">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-outline-danger btn-sm p-1"
                                                                    onClick={() => handleRemoveFitupRow(idx)}
                                                                    title="Hapus baris spesifikasi ini"
                                                                >
                                                                    &times;
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>

                                {/* Form Input Tambah Fit-Up Spec Baru */}
                                <div className="p-3 border rounded bg-light">
                                    <h6 className="fw-bold small text-uppercase mb-2" style={{ color: '#0f172a' }}>
                                        + Tambah Spesifikasi Komponen (Master Data)
                                    </h6>
                                    <form onSubmit={handleAddFitupRow}>
                                        <div className="row g-2 align-items-end flex-nowrap" style={{ overflowX: 'auto' }}>
                                            <div style={{ flex: '1 1 24%', minWidth: '150px' }}>
                                                <label className="form-label small fw-bold text-nowrap">Component Type *</label>
                                                <SearchSelect
                                                    value={fitupForm.component_type}
                                                    onChange={(val) => {
                                                        setFitupForm({
                                                            ...fitupForm,
                                                            component_type: val || 'Pipe',
                                                            material_spec: '',
                                                            size: '',
                                                            schedule: ''
                                                        });
                                                    }}
                                                    options={componentTypeOptions}
                                                    placeholder="Pilih Jenis Komponen"
                                                    allowCustom={false}
                                                    ariaLabel="Component Type"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 28%', minWidth: '170px' }}>
                                                <label className="form-label small fw-bold text-nowrap">Material Specification *</label>
                                                <SearchSelect
                                                    value={fitupForm.material_spec}
                                                    onChange={(val) => {
                                                        setFitupForm({
                                                            ...fitupForm,
                                                            material_spec: val,
                                                            size: '',
                                                            schedule: ''
                                                        });
                                                    }}
                                                    options={materialStandards
                                                        .filter((std) => !fitupForm.component_type || strcasecmp_clean(std.category) === strcasecmp_clean(fitupForm.component_type))
                                                        .map((std) => ({ value: std.specification || std.code, label: std.specification || std.code }))
                                                    }
                                                    placeholder="Pilih Spesifikasi Material"
                                                    allowCustom={false}
                                                    ariaLabel="Material Specification"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 16%', minWidth: '115px' }}>
                                                <label className="form-label small fw-bold text-nowrap">Size (NPS) *</label>
                                                <SearchSelect
                                                    value={fitupForm.size}
                                                    onChange={(val) => setFitupForm({ ...fitupForm, size: val, schedule: '' })}
                                                    options={npsSelectOptions}
                                                    placeholder="Pilih Ukuran (NPS)"
                                                    allowCustom={false}
                                                    ariaLabel="Size NPS"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 20%', minWidth: '135px' }}>
                                                <label className="form-label small fw-bold text-nowrap">Schedule / Rating *</label>
                                                <SearchSelect
                                                    value={fitupForm.schedule}
                                                    onChange={(val) => setFitupForm({ ...fitupForm, schedule: val })}
                                                    options={availableSchedulesFor(fitupForm.size, fitupForm.component_type, fitupForm.material_spec)}
                                                    placeholder="Pilih Schedule"
                                                    allowCustom={false}
                                                    ariaLabel="Pipe Schedule"
                                                />
                                            </div>
                                            <div style={{ flex: '0 0 auto', width: '95px' }}>
                                                <button
                                                    type="submit"
                                                    className="btn btn-primary btn-sm fw-bold w-100 text-nowrap"
                                                    style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }}
                                                >
                                                    + Tambah
                                                </button>
                                            </div>
                                        </div>
                                    </form>
                                </div>
                            </div>

                            <div className="modal-footer d-flex justify-content-end gap-2">
                                <button
                                    type="button"
                                    className="btn btn-secondary btn-sm px-3 py-1.5 fw-bold"
                                    style={{ backgroundColor: '#475569', borderColor: '#334155', color: '#ffffff' }}
                                    onClick={() => setFitupModalDrawing(null)}
                                >
                                    Batal
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                    style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }}
                                    onClick={handleSaveFitupModal}
                                    disabled={fitupSaving}
                                >
                                    {fitupSaving ? 'Menyimpan...' : 'Simpan Spesifikasi Fit-Up'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ============================================================
                MODAL 3: spesifikasi lengkap drawing
                ============================================================ */}
            {selectedDrawing && (
                <div
                    className="modal show d-block pcm-modal"
                    tabIndex="-1"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pcm-spec-modal-title"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setSelectedDrawing(null);
                    }}
                >
                    <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                        <div className="modal-content border-0">
                            <div className="modal-header">
                                <h2 className="modal-title" id="pcm-spec-modal-title">
                                    Drawing Specifications: <span className="pcm-code">{selectedDrawing.drawing_no}</span>
                                </h2>
                                <button
                                    type="button"
                                    className="btn-close"
                                    aria-label="Tutup"
                                    onClick={() => setSelectedDrawing(null)}
                                />
                            </div>

                            <div className="modal-body">
                                <DrawingDetailTabbar active={detailTab} onChange={setDetailTab} detail={drawingDetail.detail} />
                                {detailTab === 'joints' && <DrawingJointsTab {...drawingDetail} />}
                                {detailTab === 'material' && <DrawingMaterialTab {...drawingDetail} />}
                                {detailTab === 'documents' && <DrawingDocumentsTab {...drawingDetail} />}
                                {detailTab === 'summary' && (<>
                                <div className="pcm-form-section__title mb-2">Identitas Drawing</div>
                                <div className="row g-3">
                                    {/* Baris 1: Identitas Pokok & Lokasi (3 Kolom) */}
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Project / Client</span>
                                            <span className="pcm-spec__value">
                                                {selectedDrawing.project?.name || activeProject?.name || '-'}
                                                {' ('}
                                                {selectedDrawing.project?.client || activeProject?.client || '-'}
                                                {')'}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Line Number</span>
                                            <span className="pcm-spec__value pcm-code">{selectedDrawing.line_no || '-'}</span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Plant Area</span>
                                            <span className="pcm-spec__value">{selectedDrawing.area || '-'}</span>
                                        </div>
                                    </div>

                                    {/* Baris 2: Revisi, Distribusi, & Material (3 Kolom) */}
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Revision &amp; Sheet</span>
                                            <span className="pcm-spec__value pcm-code">
                                                REV-{selectedDrawing.rev || 0} &middot; {selectedDrawing.sheet || 'Sheet 1 of 1'}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Distribution Target</span>
                                            <span className="pcm-spec__value">{selectedDrawing.distributed_to || 'Workshop Spool Fabrication'}</span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Material Specification</span>
                                            <span className="pcm-spec__value">{drawingDetail.loading ? 'Memuat...' : drawingDetail.error ? '-' : [...new Set((drawingDetail.detail?.iso_materials || []).map((m) => m.material_spec).filter(Boolean))].join(', ') || '-'}</span>
                                        </div>
                                    </div>

                                    {/* Baris 3: Judul, Line Service, Tanggal & Status */}
                                    <div className="col-6 col-md-3">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Judul Drawing</span>
                                            <span className="pcm-spec__value">{selectedDrawing.title || '-'}</span>
                                        </div>
                                    </div>
                                    <div className="col-6 col-md-3">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Line Service</span>
                                            <span className="pcm-spec__value">{selectedDrawing.line_service || '-'}</span>
                                        </div>
                                    </div>
                                    <div className="col-6 col-md-3">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Tanggal Distribusi</span>
                                            <span className="pcm-spec__value">{selectedDrawing.distribution_date ? formatDateId(selectedDrawing.distribution_date) : '-'}</span>
                                        </div>
                                    </div>
                                    <div className="col-6 col-md-3">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Status Drawing</span>
                                            <span className="pcm-spec__value">{selectedDrawing.status || '-'}</span>
                                        </div>
                                    </div>

                                    {/* Baris 4: Referensi P&ID dan General Arrangement */}
                                    <div className="col-12 col-md-6">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Referensi P&amp;ID</span>
                                            <span className="pcm-spec__value pcm-code">
                                                {(() => {
                                                    const ref = drawingDetail.detail?.drawing?.pid_drawing || selectedDrawing.pid_drawing;
                                                    if (!ref) return '-';
                                                    return (
                                                        <span className="d-inline-flex align-items-center gap-2 flex-wrap">
                                                            <span>{ref.drawing_no}{ref.title ? ` — ${ref.title}` : ''}</span>
                                                            {ref.scan_path && (
                                                                <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" onClick={() => setFilePreview(ref)}>
                                                                    Preview PDF
                                                                </button>
                                                            )}
                                                        </span>
                                                    );
                                                })()}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-6">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Referensi General Arrangement (GA)</span>
                                            <span className="pcm-spec__value pcm-code">
                                                {(() => {
                                                    const ref = drawingDetail.detail?.drawing?.ga_drawing || selectedDrawing.ga_drawing;
                                                    if (!ref) return '-';
                                                    return (
                                                        <span className="d-inline-flex align-items-center gap-2 flex-wrap">
                                                            <span>{ref.drawing_no}{ref.title ? ` — ${ref.title}` : ''}</span>
                                                            {ref.scan_path && (
                                                                <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" onClick={() => setFilePreview(ref)}>
                                                                    Preview PDF
                                                                </button>
                                                            )}
                                                        </span>
                                                    );
                                                })()}
                                            </span>
                                        </div>
                                    </div>

                                </div>
                                <IsometricDetailSummary {...drawingDetail} onEdit={canEdit ? () => { const d = drawingDetail.detail?.drawing; if(d) { setSelectedDrawing(null); handleOpenEditDrawing(d); } } : undefined} />
                                <DrawingSummaryExtra drawing={drawingDetail.detail?.drawing || selectedDrawing} {...drawingDetail} />

                                <div className="pcm-file-box mt-3">
                                    <div>
                                        <span className="pcm-form-label d-block">Drawing Software File</span>
                                        <small className="pcm-cell-sub">
                                            {selectedDrawing.scan_path
                                                ? (selectedDrawing.scan_original_name || selectedDrawing.scan_path.split('/').pop())
                                                : 'Belum ada file CAD/PDF'}
                                        </small>
                                    </div>
                                    {selectedDrawing.scan_path && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                            style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }}
                                            onClick={() => openDrawingFile(selectedDrawing)}
                                        >
                                            Open CAD/PDF File
                                        </button>
                                    )}
                                </div>
                                </>)}
                            </div>

                            <div className="modal-footer d-flex justify-content-end gap-2">
                                {canEdit && (
                                    <>
                                        <button
                                            type="button"
                                            className="btn btn-danger btn-sm px-3 py-1.5 fw-bold"
                                            onClick={() => handleDeleteDrawing(selectedDrawing.id)}
                                        >
                                            Hapus Drawing
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                            style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' }}
                                            onClick={() => {
                                                const dwg = selectedDrawing;
                                                setSelectedDrawing(null);
                                                handleOpenEditDrawing(dwg);
                                            }}
                                        >
                                            Edit Drawing
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <FilePreviewModal preview={filePreview} onClose={closeFilePreview} onDownload={downloadPreviewFile} />
        </div>
    );
}
