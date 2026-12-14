/* Hallmark · macrostructure: Workbench · theme: Acorn-Blue · tone: utilitarian
 * module: Engineering · tokens: public/css/main.css (--pcm-*)
 * direction: DESIGN.md · dials: ENERGY 1 · RHYTHM 1 · MOTION 1
 * disciplines: honest-copy · locked-tokens · mobile-responsive · keyboard-a11y
 */
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { api, notify } from '../api';
import { localDate, toDateInput } from '../dates';
import { can } from '../auth';
import { confirmDelete } from '../confirm';
import { LineServiceSection } from './engineering/LineServiceSection';
import { WeldingMapSection } from './engineering/WeldingMapSection';
import { BoqSection } from './engineering/BoqSection';
import { BomSection } from './engineering/BomSection';
import { MaterialStandardSection } from './engineering/MaterialStandardSection';
import { PipeScheduleSection } from './engineering/PipeScheduleSection';
import { DocumentControlSection } from './engineering/DocumentControlSection';
import {
    buildAttributeLabels,
    buildMaterialIndex,
    naturalCompare,
    parseInch,
    resolveAttributeLabel,
    sizeWithinRange
} from './engineering/materialCascade';
import { getComponentBadgeStyle } from './engineering/BomSection';
import { SearchSelect, PcmSelect } from './SearchSelect';
import { buildPlantAreaOptions } from './masterParameters';
import { ProjectGuard } from './ProjectGuard';

const strcasecmp_clean = (str) => String(str || '').trim().toLowerCase();

export const ENG_SUB_TABS = [
    { id: 'project_list', label: 'Project List' },
    { id: 'isometric', label: 'Isometric Drawing' },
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

function IconDownload({ size }) {
    return (
        <svg className={iconClass(size)} {...SVG_PROPS}>
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
        </svg>
    );
}

/* -------------------------------------------------------------------------
 * Form defaults. Declared once so create and reset cannot drift apart.
 * ---------------------------------------------------------------------- */
const defaultSpoolRow = (index = 1) => ({
    spool_no: `SP-${String(index).padStart(2, '0')}`,
    joints_count: 1
});

const emptyDrawingForm = () => ({
    drawing_no: '',
    title: '',
    line_no: '',
    line_service: '',
    line_service_id: '',
    // '1' = Line No diketik manual dan belum ada di master; server menambahkannya saat simpan.
    create_line_service: '',
    area: '',
    sheet_num: 1,
    sheet_total: 1,
    sheet: 'Sheet 1 of 1',
    rev: '',
    total_dia_inch: '',
    total_joints: 1,
    total_spools: 1,
    spool_data: [defaultSpoolRow(1)],
    fitup_specs: [],
    distributed_to: '',
    distribution_date: localDate(),
    status: 'active'
});

export function EngineeringTab({
    currentSection = 'engineering',
    drawings = [],
    projects = [],
    activeProject: propActiveProject = null,
    activeProjectId = '',
    onSetActiveProject,
    onSelectTab,
    user,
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

    const [lineServices, setLineServices] = useState([]);
    const [materialStandards, setMaterialStandards] = useState([]);
    const [pipeStandards, setPipeStandards] = useState([]);
    const [systemParameters, setSystemParameters] = useState([]);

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
    }, []);

    // Quick fit-up spec states for adding/editing drawing
    const [quickCompType, setQuickCompType] = useState('Pipe');
    const [quickMatSpec, setQuickMatSpec] = useState('');
    const [quickNps, setQuickNps] = useState('');
    const [quickSchedule, setQuickSchedule] = useState('');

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

    const handleAddQuickSpec = () => {
        if (!quickNps && !quickMatSpec) return;
        const currentSpecs = Array.isArray(drawingForm.fitup_specs) ? [...drawingForm.fitup_specs] : [];
        currentSpecs.push({
            component_type: quickCompType || 'Pipe',
            size: quickNps || '',
            schedule: quickSchedule || '',
            material_spec: quickMatSpec || ''
        });
        setDrawingForm({ ...drawingForm, fitup_specs: currentSpecs });
        setQuickMatSpec('');
        setQuickNps('');
        setQuickSchedule('');
        setQuickCompType('Pipe');
    };

    const handleRemoveQuickSpec = (index) => {
        const currentSpecs = Array.isArray(drawingForm.fitup_specs) ? [...drawingForm.fitup_specs] : [];
        currentSpecs.splice(index, 1);
        setDrawingForm({ ...drawingForm, fitup_specs: currentSpecs });
    };

    // Filter dan pencarian
    const [searchFolder, setSearchFolder] = useState('');
    const [clientFilter, setClientFilter] = useState('ALL');
    const [projectListPage, setProjectListPage] = useState(1);
    const [searchDrawing, setSearchDrawing] = useState('');

    // Modal Drawing
    const [showDrawingModal, setShowDrawingModal] = useState(false);
    const [selectedDrawing, setSelectedDrawing] = useState(null);

    // Modal Fit-Up Specs Terpisah (setelah drawing dibuat)
    const [fitupModalDrawing, setFitupModalDrawing] = useState(null);
    const [fitupList, setFitupList] = useState([]);
    const [fitupForm, setFitupForm] = useState({ component_type: 'Pipe', size: '', schedule: '', material_spec: '' });
    const [fitupSaving, setFitupSaving] = useState(false);
    const [fitupError, setFitupError] = useState('');

    // Form drawing baru / edit
    const [drawingForm, setDrawingForm] = useState(emptyDrawingForm);
    const [drawingFile, setDrawingFile] = useState(null);
    const [drawingLoading, setDrawingLoading] = useState(false);
    const [drawingError, setDrawingError] = useState('');
    const [editingDrawing, setEditingDrawing] = useState(null);
    const [targetProjectId, setTargetProjectId] = useState('');
    const [isoReportBusy, setIsoReportBusy] = useState(false);

    const canEdit = can(user, 'drawing.write');

    // Escape menutup modal yang sedang terbuka (R-32)
    const anyModalOpen = showDrawingModal || Boolean(selectedDrawing) || Boolean(fitupModalDrawing);
    useEffect(() => {
        if (!anyModalOpen) return undefined;
        const onKeyDown = (event) => {
            if (event.key !== 'Escape') return;
            if (fitupModalDrawing) setFitupModalDrawing(null);
            else if (selectedDrawing) setSelectedDrawing(null);
            else if (showDrawingModal) setShowDrawingModal(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [anyModalOpen, selectedDrawing, showDrawingModal, fitupModalDrawing]);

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
        const dList = drawings || [];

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
    const downloadIsoReport = async () => {
        if (!selectedProjectId || selectedProjectId === 'unassigned') return;
        setIsoReportBusy(true);
        try {
            const { blob, filename } = await api.fetchFile(`/projects/${selectedProjectId}/iso-report/excel`, `Laporan_ISO_${selectedProjectId}.xlsx`);
            api.saveBlob(blob, filename);
        } catch (err) {
            notify(err.message || 'Gagal membuat laporan Excel ISO.');
        } finally {
            setIsoReportBusy(false);
        }
    };

    const handleOpenCreateDrawing = (projectId = null) => {
        setEditingDrawing(null);
        setDrawingForm(emptyDrawingForm());
        setDrawingFile(null);
        setDrawingError('');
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
        if (!targetProjectId) {
            setDrawingError('Pilih project terlebih dahulu.');
            return;
        }
        setDrawingLoading(true);
        try {
            const data = new FormData();
            // Saat edit, kolom opsional yang dikosongkan harus ikut terkirim agar terhapus di server.
            const clearable = ['title', 'line_no', 'line_service', 'area', 'total_dia_inch', 'distributed_to', 'distribution_date'];
            Object.keys(drawingForm).forEach((key) => {
                if (key === 'material_spec' || key === 'size_range') return; // diturunkan dari fitup_specs
                if (key === 'fitup_specs') {
                    const validSpecs = (drawingForm.fitup_specs || []).filter(s => s.size || s.schedule || s.material_spec);
                    data.append('fitup_specs', JSON.stringify(validSpecs));
                    if (validSpecs.length > 0 || editingDrawing) {
                        data.append('material_spec', validSpecs.map(s => s.material_spec).filter(Boolean).join(', '));
                        data.append('size_range', validSpecs.map(s => s.size).filter(Boolean).join(', '));
                    }
                } else if (key === 'spool_data') {
                    const spList = Array.isArray(drawingForm.spool_data) && drawingForm.spool_data.length > 0
                        ? drawingForm.spool_data
                        : [defaultSpoolRow(1)];
                    data.append('spool_data', JSON.stringify(spList));
                    data.append('total_spools', String(spList.length));
                } else if ((drawingForm[key] !== '' && drawingForm[key] !== null) || (editingDrawing && clearable.includes(key))) {
                    data.append(key, drawingForm[key] ?? '');
                }
            });
            data.append('project_id', targetProjectId);
            if (drawingFile) data.append('file', drawingFile);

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

            const failedSheets = [];
            // Automasi Opsi B: Buat lembar berikutnya (Sheet 2..N) sebagai draft bersih jika checkbox aktif
            if (!editingDrawing && autoGenerateRemainingSheets && Number(drawingForm.sheet_num) === 1 && Number(drawingForm.sheet_total) > 1) {
                const totalSheets = Number(drawingForm.sheet_total);
                const baseDrawingNo = drawingForm.drawing_no.trim();

                const deriveSheetDrawingNo = (base, sheetNum) => {
                    // Jika berakhiran SHT1, SHT-1, SHEET-1, SH1
                    if (/(?:-|_)SHT\s*1$/i.test(base)) {
                        return base.replace(/(?:-|_)SHT\s*1$/i, `-SHT${sheetNum}`);
                    }
                    if (/(?:-|_)SHEET\s*1$/i.test(base)) {
                        return base.replace(/(?:-|_)SHEET\s*1$/i, `-SHEET${sheetNum}`);
                    }
                    if (/(?:-|_)SH\s*1$/i.test(base)) {
                        return base.replace(/(?:-|_)SH\s*1$/i, `-SH${sheetNum}`);
                    }
                    return `${base}-SHT${sheetNum}`;
                };

                for (let s = 2; s <= totalSheets; s++) {
                    const sheetData = new FormData();
                    sheetData.append('project_id', targetProjectId);
                    sheetData.append('drawing_no', deriveSheetDrawingNo(baseDrawingNo, s));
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
                    sheetData.append('total_joints', '1');
                    sheetData.append('total_spools', '1');
                    sheetData.append('spool_data', JSON.stringify([defaultSpoolRow(1)]));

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

            if (drawingForm.create_line_service) {
                api.get('/line-services')
                    .then((res) => setLineServices(Array.isArray(res) ? res : []))
                    .catch(() => {});
            }
            setShowDrawingModal(false);
            setEditingDrawing(null);
            setDrawingFile(null);
            setDrawingForm(emptyDrawingForm());
            if (onReload) await onReload(editingDrawing ? 'Drawing berhasil diperbarui.' : 'Drawing baru berhasil ditambahkan.');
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
    const PROJECT_SCOPED_TABS = ['isometric', 'welding_map', 'line_service', 'boq', 'bom', 'document_control'];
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
                                Projects are created and managed via Project Manager or Admin modules.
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
                                                                backgroundColor: '#1e40af',
                                                                borderColor: '#1d4ed8',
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
                        <div className="bg-white border rounded p-4 mb-4 shadow-sm">
                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
                                <div className="d-flex align-items-center gap-3 min-w-0">
                                    <button
                                        type="button"
                                        className="pcm-page-nav-btn d-inline-flex align-items-center justify-content-center flex-shrink-0"
                                        onClick={() => {
                                            setSelectedProjectId(null);
                                            if (onSelectTab) onSelectTab('project_list');
                                        }}
                                        title="Kembali ke daftar project"
                                        aria-label="Kembali ke daftar project"
                                    >
                                        <svg
                                            viewBox="0 0 24 24"
                                            width="22"
                                            height="22"
                                            fill="none"
                                            stroke="#000000"
                                            strokeWidth="2.4"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            aria-hidden="true"
                                        >
                                            <polyline points="15 18 9 12 15 6" />
                                        </svg>
                                    </button>
                                    <div className="min-w-0">
                                        <h1 className="h3 fw-bolder text-dark mb-1 text-truncate" style={{ letterSpacing: '-0.02em' }}>
                                            {activeProject.name}
                                        </h1>
                                        <div className="d-flex flex-wrap align-items-center gap-2 small">
                                            <span className="fw-bold text-dark pcm-code bg-light px-2 py-0.5 rounded border">
                                                JOB NO: {activeProject.job_no || '-'}
                                            </span>
                                            <span className="text-muted">&bull;</span>
                                            <span className="fw-bold" style={{ color: '#0f172a' }}>
                                                Client: {activeProject.client || 'General Client'}
                                            </span>
                                            <span className="badge bg-primary text-white ms-1" style={{ fontSize: '0.6875rem' }}>
                                                STRICT PROJECT
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* 2 Box Metrik Kompak & Simetris */}
                                <div className="d-flex align-items-center gap-2">
                                    <div className="px-3 py-2 bg-light rounded border text-center" style={{ minWidth: '95px' }}>
                                        <span className="d-block text-muted text-uppercase fw-bold" style={{ fontSize: '0.6875rem' }}>Drawing</span>
                                        <strong className="h5 fw-bolder text-dark mb-0">{activeProject.drawings_count || 0}</strong>
                                    </div>
                                    <div className="px-3 py-2 bg-light rounded border text-center" style={{ minWidth: '95px' }}>
                                        <span className="d-block text-muted text-uppercase fw-bold" style={{ fontSize: '0.6875rem' }}>Joints</span>
                                        <strong className="h5 fw-bolder text-dark mb-0">{activeProject.total_joints || 0}</strong>
                                    </div>
                                </div>
                            </div>
                        </div>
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
                        <div className="flex-grow-1 min-w-0" style={{ minWidth: '220px' }}>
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

                        {canEdit && (
                            <button
                                type="button"
                                className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-1.5"
                                style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8', color: '#ffffff' }}
                                onClick={() => handleOpenCreateDrawing(selectedProjectId)}
                            >
                                <IconPlus size="sm" />
                                <span>Tambah Drawing</span>
                            </button>
                        )}

                        {selectedProjectId && selectedProjectId !== 'unassigned' && (
                            <button
                                type="button"
                                className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-1.5"
                                style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8', color: '#ffffff' }}
                                disabled={isoReportBusy}
                                onClick={downloadIsoReport}
                                title="Cetak laporan ISO project ke Excel langsung, tanpa preview"
                            >
                                <IconDownload size="sm" />
                                <span>{isoReportBusy ? 'Preparing...' : 'Project Report'}</span>
                            </button>
                        )}
                    </div>

                    <div className="pcm-card">
                        <div className="table-responsive">
                            <table className="table table-hover align-middle pcm-table mb-0">
                                <thead>
                                    <tr>
                                        <th scope="col" className="text-center" style={{ width: '85px' }}>
                                            <span className="pcm-th-title">Revision</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ minWidth: '180px' }}>
                                            <span className="pcm-th-title">Drawing Number</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ minWidth: '170px' }}>
                                            <span className="pcm-th-title">Line No &amp; Service</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ minWidth: '150px' }}>
                                            <span className="pcm-th-title">Fit-Up Specs</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ width: '90px' }}>
                                            <span className="pcm-th-title">Joints</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ width: '110px' }}>
                                            <span className="pcm-th-title">CAD / PDF</span>
                                        </th>
                                        <th scope="col" className="text-center" style={{ width: '100px' }}>
                                            <span className="pcm-th-title">Status</span>
                                        </th>
                                        {canEdit && (
                                            <th scope="col" className="text-center" style={{ minWidth: '170px' }}>
                                                <span className="pcm-th-title">Aksi</span>
                                            </th>
                                        )}
                                    </tr>
                                </thead>
                                <tbody>
                                    {activeFolderDrawings.length === 0 ? (
                                        <tr>
                                            <td colSpan={canEdit ? 8 : 7} className="py-5 text-center">
                                                <div className="pcm-state border-0 bg-transparent py-4">
                                                    <span className="pcm-state__icon"><IconFile size="lg" /></span>
                                                    <p className="pcm-state__title">Belum ada drawing di project ini</p>
                                                    <p className="pcm-state__text">
                                                        Use the button above to add the first isometric drawing to this folder.
                                                    </p>
                                                </div>
                                            </td>
                                        </tr>
                                    ) : (
                                        activeFolderDrawings.map((d, idx) => {
                                            let specs = [];
                                            if (Array.isArray(d.fitup_specs)) specs = d.fitup_specs;
                                            else if (typeof d.fitup_specs === 'string') {
                                                try { specs = JSON.parse(d.fitup_specs); } catch (e) { specs = []; }
                                            }
                                            const specCount = specs.length;

                                            return (
                                                <tr
                                                    key={d.id || idx}
                                                    onClick={() => setSelectedDrawing(d)}
                                                    style={{ cursor: 'pointer' }}
                                                    title="Klik baris untuk melihat spesifikasi lengkap"
                                                >
                                                    <td className="text-center font-monospace">
                                                        <span className="pcm-chip pcm-chip--neutral pcm-code" style={{ fontSize: '0.75rem', padding: '0.15rem 0.45rem' }}>
                                                            {d.rev != null ? `Rev ${d.rev}` : '-'}
                                                        </span>
                                                    </td>
                                                    <td className="text-center">
                                                        <div className="pcm-table-cell-2line fw-bold pcm-code text-center mx-auto" style={{ fontSize: '0.8125rem', color: '#0f172a' }}>
                                                            {d.drawing_no}
                                                        </div>
                                                        <div className="pcm-cell-sub small text-muted">
                                                            {d.sheet || 'Sheet 1 of 1'}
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
                                                        <div className="pcm-code fw-bold text-dark" style={{ fontSize: '0.8125rem' }}>
                                                            {d.line_no || '-'}
                                                        </div>
                                                        {d.line_service && (
                                                            <div className="pcm-cell-sub small text-truncate mx-auto" style={{ maxWidth: '180px' }} title={d.line_service}>
                                                                {d.line_service}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="text-center" onClick={(e) => e.stopPropagation()}>
                                                        <button
                                                            type="button"
                                                            className="btn btn-outline-secondary btn-sm px-2.5 py-1"
                                                            style={{ fontSize: '0.75rem', borderRadius: '4px' }}
                                                            onClick={() => handleOpenFitupModal(d)}
                                                            title="Manage Fit-Up Specifications for this drawing"
                                                        >
                                                            {specCount > 0 ? `${specCount} Specs` : '+ Input Fit-Up'}
                                                        </button>
                                                    </td>
                                                    <td className="text-center font-monospace" style={{ fontSize: '0.8125rem' }}>
                                                        <span className="fw-bold text-dark">
                                                            {d.total_joints ? `${d.total_joints} J` : '-'}
                                                        </span>
                                                    </td>
                                                    <td className="text-center">
                                                        {d.scan_path ? (
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline-primary btn-sm px-2 py-1"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    api.download(`/drawings/${d.id}/file`, d.drawing_no || `drawing-${d.id}`).catch((err) => notify(err.message || 'Gagal membuka berkas drawing.'));
                                                                }}
                                                            >
                                                                <IconFile size="sm" />
                                                                <span>CAD/PDF</span>
                                                            </button>
                                                        ) : (
                                                            <span className="pcm-cell-sub">Tanpa file</span>
                                                        )}
                                                    </td>
                                                    <td className="text-center">
                                                        <span className={`pcm-chip ${d.status === 'active' ? 'pcm-chip--success' : 'pcm-chip--warning'}`}>
                                                            {d.status || 'active'}
                                                        </span>
                                                    </td>
                                                    {canEdit && (
                                                        <td className="text-center text-nowrap" onClick={(e) => e.stopPropagation()}>
                                                            <div className="d-inline-flex align-items-center justify-content-center gap-2">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-primary btn-sm px-3 py-1.5 fw-bold"
                                                                    style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8', color: '#ffffff' }}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleOpenEditDrawing(d);
                                                                    }}
                                                                    title="Ubah Drawing"
                                                                >
                                                                    Ubah
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-danger btn-sm px-3 py-1.5 fw-bold"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleDeleteDrawing(d.id);
                                                                    }}
                                                                    title="Hapus Drawing"
                                                                >
                                                                    Hapus
                                                                </button>
                                                            </div>
                                                        </td>
                                                    )}
                                                </tr>
                                            );
                                        })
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
            {activeEngTab === 'line_service' && !isProjectMissing && (
                <LineServiceSection user={user} projects={projects} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={onReload} />
            )}

            {/* ============================================================
                MODUL 3: Welding Map (ENG-002 / ENG-009)
                ============================================================ */}
            {activeEngTab === 'welding_map' && !isProjectMissing && (
                <WeldingMapSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={onReload} />
            )}

            {/* ============================================================
                MODUL 4: Bill of Quantity / BOQ (ENG-003 / ENG-010)
                ============================================================ */}
            {activeEngTab === 'boq' && !isProjectMissing && (
                <BoqSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={onReload} />
            )}

            {/* ============================================================
                MODUL 5: Bill of Material / BOM / MTO (ENG-004 / ENG-011)
                ============================================================ */}
            {activeEngTab === 'bom' && !isProjectMissing && (
                <BomSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={onReload} />
            )}

            {/* ============================================================
                MODUL 6: Material Standart (ENG-005 / ENG-012)
                ============================================================ */}
            {(activeEngTab === 'material_standard' || activeEngTab === 'material_pipe' || activeEngTab === 'material_fitting' || activeEngTab === 'material_additional' || activeEngTab === 'pipe_standard' || activeEngTab === 'pipe_schedule' || activeEngTab === 'pipe_table' || activeEngTab === 'fitting_table') && (
                <MaterialStandardSection
                    user={user}
                    onToast={onReload}
                    initialView={['material_standard', 'material_pipe', 'material_fitting', 'material_additional'].includes(activeEngTab) ? 'material' : 'pipe'}
                    activeSection={activeEngTab}
                />
            )}

            {/* ============================================================
                MODUL 7: Document Control (ENG-006 / ENG-013)
                ============================================================ */}
            {activeEngTab === 'document_control' && !isProjectMissing && (
                <DocumentControlSection user={user} projects={projects} drawings={drawings} activeProject={activeProject} activeProjectId={selectedProjectId} onToast={onReload} />
            )}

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
                                        {editingDrawing ? 'Ubah Drawing Isometrik' : 'Tambah Drawing Isometrik'}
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

                                {/* Bagian 1: Referensi Line Service (Terkunci Sesuai Proyek Aktif) */}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">1. Referensi Jalur Pipa (Line Service)</div>
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-service">
                                                Line Service (Master Acuan)
                                            </label>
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
                                                        autoDrawingNo = `${cleanJob}-ISO-${chosen.line_no}-SHT1`;
                                                    }
                                                    setDrawingForm({
                                                        ...drawingForm,
                                                        line_service_id: sId,
                                                        create_line_service: '',
                                                        line_service: chosen ? chosen.service_name : drawingForm.line_service,
                                                        line_no: chosen ? chosen.line_no : drawingForm.line_no,
                                                        drawing_no: autoDrawingNo || drawingForm.drawing_no
                                                    });
                                                }}
                                                options={drawingForm.create_line_service
                                                    ? [...lineServiceOptions, { value: `new:${drawingForm.line_no}`, label: `${drawingForm.line_no} (baru)` }]
                                                    : lineServiceOptions}
                                                placeholder="Cari Atau Ketik Line No Baru"
                                                allowCustom
                                                ariaLabel="Line Service Master Reference"
                                            />
                                            {drawingForm.create_line_service && (
                                                <div className="form-text">
                                                    Line baru, akan ditambahkan ke master Line Service saat drawing disimpan.
                                                </div>
                                            )}
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label pcm-form-label" htmlFor="pcm-dwg-line">
                                                Line Number <span className="text-danger">*</span>
                                            </label>
                                            <input
                                                id="pcm-dwg-line"
                                                type="text"
                                                required
                                                className="form-control form-control-sm pcm-code"
                                                placeholder="Pilih dari master Line Service di atas atau isi manual"
                                                value={drawingForm.line_no}
                                                onChange={(e) => setDrawingForm({
                                                    ...drawingForm,
                                                    line_no: drawingForm.create_line_service ? e.target.value.toUpperCase() : e.target.value,
                                                })}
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

                                {/* Bagian 2: Identitas Gambar & Distribusi (3 Kolom x 2 Baris) */}
                                <div className="pcm-form-section mb-4">
                                    <div className="pcm-form-section__title mb-2">2. Drawing Identity &amp; Area</div>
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
                                                placeholder="e.g. JOB-M-15-AREA-AB-SHT1"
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
                                                placeholder="e.g. Process Piping Main Header"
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
                                                onChange={(val) => setDrawingForm({ ...drawingForm, area: val })}
                                                options={plantAreaOptions}
                                                placeholder="Pilih plant area..."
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
                                                onChange={(val) => setDrawingForm({ ...drawingForm, distributed_to: val })}
                                                options={distributionTargetOptions}
                                                placeholder="Pilih tujuan distribusi..."
                                                allowCustom
                                                ariaLabel="Distribution Target"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Bagian 3: Estimasi Spool, Joint & Berkas CAD/PDF */}
                                <div className="pcm-form-section mb-4">
                                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                                        <div className="pcm-form-section__title mb-0">3. Estimated Spools, Joints &amp; CAD/PDF File</div>
                                        <div className="d-flex align-items-center gap-2">
                                            <span className="badge bg-light text-dark border pcm-code" style={{ fontSize: '0.75rem' }}>
                                                Total: {drawingForm.spool_data?.length || 1} Spool &bull; {drawingForm.total_joints || 0} Joint
                                            </span>
                                            <button
                                                type="button"
                                                className="btn btn-outline-primary btn-sm fw-bold px-2.5 py-0.5"
                                                style={{ fontSize: '0.75rem', borderRadius: '4px' }}
                                                onClick={() => {
                                                    const cur = Array.isArray(drawingForm.spool_data) ? [...drawingForm.spool_data] : [];
                                                    const nextIdx = cur.length + 1;
                                                    const updated = [...cur, defaultSpoolRow(nextIdx)];
                                                    const sumJoints = updated.reduce((acc, s) => acc + (parseInt(s.joints_count, 10) || 0), 0);
                                                    setDrawingForm({
                                                        ...drawingForm,
                                                        spool_data: updated,
                                                        total_spools: updated.length,
                                                        total_joints: sumJoints
                                                    });
                                                }}
                                            >
                                                + Tambah Spool
                                            </button>
                                        </div>
                                    </div>

                                    {/* Grid Rincian Spool */}
                                    <div className="p-3 border rounded bg-light mb-3">
                                        <div className="row g-2">
                                            {(drawingForm.spool_data || [defaultSpoolRow(1)]).map((sp, sIdx) => (
                                                <div className="col-12 col-md-6 col-lg-4" key={sIdx}>
                                                    <div className="p-2.5 bg-white border rounded shadow-sm">
                                                        <div className="d-flex align-items-center justify-content-between mb-1.5">
                                                            <span className="fw-bold small text-dark pcm-code">
                                                                Spool #{sIdx + 1}
                                                            </span>
                                                            {(drawingForm.spool_data || []).length > 1 && (
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-link text-danger p-0 text-decoration-none small fw-bold"
                                                                    style={{ fontSize: '0.75rem', lineHeight: 1 }}
                                                                    onClick={() => {
                                                                        const updated = drawingForm.spool_data.filter((_, idx) => idx !== sIdx);
                                                                        const sumJoints = updated.reduce((acc, s) => acc + (parseInt(s.joints_count, 10) || 0), 0);
                                                                        setDrawingForm({
                                                                            ...drawingForm,
                                                                            spool_data: updated,
                                                                            total_spools: updated.length,
                                                                            total_joints: sumJoints
                                                                        });
                                                                    }}
                                                                    title="Hapus spool ini"
                                                                >
                                                                    Hapus
                                                                </button>
                                                            )}
                                                        </div>
                                                        <div className="row g-1.5">
                                                            <div className="col-6">
                                                                <label className="form-label small text-muted mb-0" style={{ fontSize: '0.6875rem' }}>Spool No</label>
                                                                <input
                                                                    type="text"
                                                                    className="form-control form-control-sm pcm-code fw-bold text-dark"
                                                                    value={sp.spool_no}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value;
                                                                        const updated = [...drawingForm.spool_data];
                                                                        updated[sIdx] = { ...updated[sIdx], spool_no: val };
                                                                        setDrawingForm({ ...drawingForm, spool_data: updated });
                                                                    }}
                                                                    placeholder="SP-01"
                                                                />
                                                            </div>
                                                            <div className="col-6">
                                                                <label className="form-label small text-muted mb-0" style={{ fontSize: '0.6875rem' }}>Estimated Joints</label>
                                                                <input
                                                                    type="number"
                                                                    min="1"
                                                                    className="form-control form-control-sm text-center fw-bold"
                                                                    value={sp.joints_count || 1}
                                                                    onChange={(e) => {
                                                                        const count = Math.max(parseInt(e.target.value, 10) || 1, 1);
                                                                        const updated = [...drawingForm.spool_data];
                                                                        updated[sIdx] = { ...updated[sIdx], joints_count: count };
                                                                        const sumJoints = updated.reduce((acc, s) => acc + (parseInt(s.joints_count, 10) || 0), 0);
                                                                        setDrawingForm({
                                                                            ...drawingForm,
                                                                            spool_data: updated,
                                                                            total_joints: sumJoints
                                                                        });
                                                                    }}
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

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

                                {/* Bagian 4: Spesifikasi Pipa & Fit-Up Specs (Terhubung Langsung ke Master Material & Master Diameter) */}
                                <div className="pcm-form-section">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <div className="pcm-form-section__title mb-0">4. Material Specification &amp; Pipe Diameter</div>
                                        <span className="badge" style={{ backgroundColor: '#1e40af', color: '#ffffff' }}>
                                            {(drawingForm.fitup_specs || []).length} Specs Selected
                                        </span>
                                    </div>

                                    {/* Picker Master Data */}
                                    <div className="p-3 border rounded bg-light mb-3">
                                        <div className="row g-2 align-items-end flex-nowrap" style={{ minWidth: '780px' }}>
                                            <div style={{ flex: '1 1 24%', minWidth: '170px' }}>
                                                <label className="form-label small fw-bold mb-1 text-nowrap">Component Type (Master)</label>
                                                <SearchSelect
                                                    value={quickCompType}
                                                    onChange={(val) => {
                                                        setQuickCompType(val || 'Pipe');
                                                        setQuickMatSpec('');
                                                        setQuickNps('');
                                                        setQuickSchedule('');
                                                    }}
                                                    options={componentTypeOptions}
                                                    placeholder="Pilih jenis..."
                                                    allowCustom={false}
                                                    ariaLabel="Component Type"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 26%', minWidth: '180px' }}>
                                                <label className="form-label small fw-bold mb-1 text-nowrap">Material Specification</label>
                                                <SearchSelect
                                                    value={quickMatSpec}
                                                    onChange={(val) => {
                                                        setQuickMatSpec(val);
                                                        setQuickNps('');
                                                        setQuickSchedule('');
                                                    }}
                                                    options={materialSpecOptions}
                                                    placeholder="Pilih spesifikasi..."
                                                    allowCustom={false}
                                                    ariaLabel="Material Specification"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 18%', minWidth: '130px' }}>
                                                <label className="form-label small fw-bold mb-1 text-nowrap">Size (NPS)</label>
                                                <SearchSelect
                                                    value={quickNps}
                                                    onChange={(val) => {
                                                        setQuickNps(val);
                                                        setQuickSchedule('');
                                                    }}
                                                    options={npsSelectOptions}
                                                    placeholder="Pilih ukuran..."
                                                    allowCustom={false}
                                                    ariaLabel="Nominal Size NPS"
                                                />
                                            </div>
                                            <div style={{ flex: '1 1 20%', minWidth: '140px' }}>
                                                <label className="form-label small fw-bold mb-1 text-nowrap">Schedule / Rating</label>
                                                <SearchSelect
                                                    value={quickSchedule}
                                                    onChange={(val) => setQuickSchedule(val)}
                                                    options={availableSchedulesFor(quickNps, quickCompType, quickMatSpec)}
                                                    placeholder="Pilih schedule..."
                                                    allowCustom={false}
                                                    ariaLabel="Pipe Schedule"
                                                />
                                            </div>
                                            <div style={{ flex: '0 0 auto', width: '105px' }}>
                                                <button
                                                    type="button"
                                                    className="btn btn-primary btn-sm fw-bold w-100 text-nowrap"
                                                    style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                                                    onClick={handleAddQuickSpec}
                                                    disabled={!quickNps && !quickMatSpec}
                                                >
                                                    + Tambah
                                                </button>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Tabel Ringkas Spec Drawing Terpilih */}
                                    {(drawingForm.fitup_specs || []).length > 0 && (
                                        <div className="table-responsive border rounded bg-white">
                                            <table className="table table-sm align-middle pcm-table mb-0">
                                                <thead>
                                                    <tr>
                                                        <th className="ps-3 text-start" style={{ width: '140px' }}>Type</th>
                                                        <th className="text-start">Material Specification</th>
                                                        <th className="text-center" style={{ width: '110px' }}>Size (NPS)</th>
                                                        <th className="text-center" style={{ width: '120px' }}>Schedule</th>
                                                        <th className="text-center" style={{ width: '70px' }}>Aksi</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {(drawingForm.fitup_specs || []).map((spec, idx) => (
                                                        <tr key={idx}>
                                                            <td className="ps-3">
                                                                <span
                                                                    className="pcm-chip fw-bold border"
                                                                    style={{ ...getComponentBadgeStyle(spec.component_type || 'Pipe'), fontSize: '0.6875rem', padding: '0.15rem 0.5rem' }}
                                                                >
                                                                    {spec.component_type || 'Pipe'}
                                                                </span>
                                                            </td>
                                                            <td className="fw-semibold pcm-code text-dark">{spec.material_spec || '-'}</td>
                                                            <td className="text-center pcm-code fw-bold text-dark">{spec.size || '-'}</td>
                                                            <td className="text-center pcm-code text-dark">{spec.schedule || '-'}</td>
                                                            <td className="text-center">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-link text-danger p-0 fw-bold fs-6"
                                                                    onClick={() => handleRemoveQuickSpec(idx)}
                                                                    title="Hapus spesifikasi ini"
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
                            </div>

                            <div className="modal-footer d-flex justify-content-end gap-2">
                                <button
                                    type="button"
                                    className="btn btn-secondary btn-sm px-3 py-1.5 fw-bold"
                                    style={{ backgroundColor: '#475569', borderColor: '#334155', color: '#ffffff' }}
                                    onClick={() => setShowDrawingModal(false)}
                                >
                                    Batal
                                </button>
                                <button
                                    type="submit"
                                    className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                    style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                                    disabled={drawingLoading}
                                >
                                    {drawingLoading ? 'Menyimpan...' : (editingDrawing ? 'Simpan Perubahan Drawing' : 'Simpan Drawing')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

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
                                                    placeholder="Pilih jenis..."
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
                                                    placeholder="Pilih spesifikasi..."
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
                                                    placeholder="Pilih ukuran..."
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
                                                    placeholder="Pilih schedule..."
                                                    allowCustom={false}
                                                    ariaLabel="Pipe Schedule"
                                                />
                                            </div>
                                            <div style={{ flex: '0 0 auto', width: '95px' }}>
                                                <button
                                                    type="submit"
                                                    className="btn btn-primary btn-sm fw-bold w-100 text-nowrap"
                                                    style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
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
                                    style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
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
                                            <span className="pcm-spec__value">{selectedDrawing.material_spec || '-'}</span>
                                        </div>
                                    </div>

                                    {/* Baris 3: Ukuran & Volume Pekerjaan (3 Kolom) */}
                                    <div className="col-12 col-md-6">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Size Range &amp; Schedule</span>
                                            <span className="pcm-spec__value">{selectedDrawing.size_range || '-'}</span>
                                        </div>
                                    </div>
                                    <div className="col-12 col-md-6">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Total Joint Count</span>
                                            <span className="pcm-spec__value">{selectedDrawing.total_joints || 0} joints</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Fit-Up Specifications Table */}
                                {(() => {
                                    let vSpecs = [];
                                    if (Array.isArray(selectedDrawing.fitup_specs)) {
                                        vSpecs = selectedDrawing.fitup_specs;
                                    } else if (typeof selectedDrawing.fitup_specs === 'string') {
                                        try { vSpecs = JSON.parse(selectedDrawing.fitup_specs); } catch (e) { vSpecs = []; }
                                    }
                                    if (vSpecs.length === 0 && (selectedDrawing.material_spec || selectedDrawing.size_range)) {
                                        vSpecs = [{ size: selectedDrawing.size_range || '-', schedule: '-', material_spec: selectedDrawing.material_spec || '-' }];
                                    }
                                    if (vSpecs.length === 0) return null;
                                    return (
                                        <div className="mt-3">
                                            <div className="d-flex align-items-center justify-content-between mb-2">
                                                <span className="pcm-form-section__title mb-0">Fit-Up Specifications</span>
                                                {canEdit && (
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-primary btn-sm px-2.5 py-1 fw-bold"
                                                        onClick={() => {
                                                            const d = selectedDrawing;
                                                            setSelectedDrawing(null);
                                                            handleOpenFitupModal(d);
                                                        }}
                                                    >
                                                        + Manage Fit-Up Specs
                                                    </button>
                                                )}
                                            </div>
                                            <div className="table-responsive border rounded">
                                                <table className="table table-sm align-middle pcm-table mb-0">
                                                    <thead>
                                                        <tr>
                                                            <th style={{ width: '45px' }} className="text-center">No</th>
                                                            <th>Material Specification</th>
                                                            <th className="text-center" style={{ width: '120px' }}>Size (NPS)</th>
                                                            <th className="text-center" style={{ width: '140px' }}>Schedule</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {vSpecs.map((sp, idx) => (
                                                            <tr key={idx}>
                                                                <td className="text-center pcm-cell-sub">{idx + 1}</td>
                                                                <td className="pcm-cell-strong">{sp.material_spec || '-'}</td>
                                                                <td className="text-center pcm-code fw-bold text-dark">{sp.size || '-'}</td>
                                                                <td className="text-center pcm-code">{sp.schedule || '-'}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    );
                                })()}

                                <div className="pcm-file-box mt-3">
                                    <div>
                                        <span className="pcm-form-label d-block">Drawing Software File</span>
                                        <small className="pcm-cell-sub">
                                            {selectedDrawing.scan_path
                                                ? selectedDrawing.scan_path.split('/').pop()
                                                : 'Belum ada file CAD/PDF'}
                                        </small>
                                    </div>
                                    {selectedDrawing.scan_path && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                            style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                                            onClick={() => api.download(`/drawings/${selectedDrawing.id}/file`, selectedDrawing.drawing_no || `drawing-${selectedDrawing.id}`).catch((err) => notify(err.message || 'Gagal membuka berkas drawing.'))}
                                        >
                                            Open CAD/PDF File
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="modal-footer d-flex justify-content-between">
                                <div>
                                    {canEdit && (
                                        <button
                                            type="button"
                                            className="btn btn-danger btn-sm px-3 py-1.5 fw-bold"
                                            onClick={() => handleDeleteDrawing(selectedDrawing.id)}
                                        >
                                            Hapus Drawing
                                        </button>
                                    )}
                                </div>
                                <div className="d-flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        className="btn btn-secondary btn-sm px-3 py-1.5 fw-bold"
                                        style={{ backgroundColor: '#475569', borderColor: '#334155', color: '#ffffff' }}
                                        onClick={() => setSelectedDrawing(null)}
                                    >
                                        Tutup
                                    </button>
                                    {canEdit && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                            style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                                            onClick={() => {
                                                const dwg = selectedDrawing;
                                                setSelectedDrawing(null);
                                                handleOpenEditDrawing(dwg);
                                            }}
                                        >
                                            Ubah Drawing
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
