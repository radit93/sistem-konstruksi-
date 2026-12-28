import { PipingLogo } from './PipingLogo';
import React, { useEffect, useRef, useState } from 'react';
import { PcmSelect } from './SearchSelect';

// Menu operasional: hanya ini yang ikut tersaring saat superadmin memilih
// satu departemen. Dashboard dan menu administrasi selalu tampil.
export const OPERATIONAL_MENU_IDS = [
    'project_list',
    'engineering',
    'isometric',
    'drawing_ga',
    'drawing_pid',
    'line_service',
    'welding_map',
    'boq',
    'bom',
    'material_standard',
    'document_control',
    'pm_charts',
    'pm_projects',
    'pm_scurve',
    'pm_budget',
    'pm_daily',
    'pm_milestone',
    'report',
    'material',
    'mat_project_list',
    'mat_requirement',
    'mat_receiving',
    'mat_inspection',
    'mat_storing',
    'mat_warehouse',
    'mat_openyard',
    'mat_issuing',
    'mat_inventory',
    'fabrication',
    'erection',
    'construction',
    'construction_project_list',
    'construction_fill',
    'qaqc_project_list',
    'qaqc',
    'qaqc_test',
    'testpackage',
    'hse',
    'hse_project_list',
    'hse_log',
    'hse_permit',
    'hse_hazard',
    'hse_tbm',
    'hse_manhours',
    'hse_report',
];

// Modul yang dimiliki tiap departemen.
export const DEPARTMENT_MENUS = {
    PMO: [
        'pm_charts',
        'pm_projects',
        'pm_scurve',
        'pm_budget',
        'pm_daily',
        'pm_milestone',
        'report'
    ],
    ENG: [
        'project_list',
        'engineering',
        'isometric',
        'drawing_ga',
        'drawing_pid',
        'welding_map',
        'line_service',
        'boq',
        'bom',
        'material_standard',
        'master_pipe',
        'document_control',
        'report'
    ],
    MAT: [
        'material_standard',
        'master_pipe',
        'mat_project_list',
        'mat_requirement',
        'mat_receiving',
        'mat_inspection',
        'mat_storing',
        'mat_warehouse',
        'mat_openyard',
        'mat_issuing',
        'mat_inventory',
        'report'
    ],
    CONS: ['construction_project_list', 'construction', 'construction_fill', 'erection', 'report'],
    QAQC: ['qaqc_project_list', 'qaqc', 'qaqc_test', 'material_standard', 'master_pipe', 'report'],
    HSE: ['hse_project_list', 'hse_log', 'hse_permit', 'hse_hazard', 'hse_tbm', 'hse_manhours', 'hse_report', 'report']
};

/**
 * Menu milik departemen pelaksana (ownerPerm) hanya tampil untuk pemegang izin
 * tulisnya. Role yang cukup membaca datanya (QA/QC, Test Package) membacanya
 * dari layar mereka sendiri. PM dan superadmin tetap melihat sebagai pengawas.
 */
export function passesOwnerScope(menu, user, permissions = []) {
    if (!menu?.ownerPerm || user?.is_superadmin || user?.role === 'project_manager') return true;
    return permissions.includes(menu.ownerPerm);
}

const QC_GROUP = 'QA-QC Inspection';

/**
 * Daftar master yang bisa ditambah QA/QC. Superadmin melihatnya di menu admin
 * (grup Master QA/QC) tanpa memilih departemen; bukan menu operasional.
 */
const QC_MASTER_MENU_IDS = ['qaqc_welders', 'qaqc_inspectors', 'qaqc_wps', 'qaqc_fillers'];
const REFERENCE_MENU_IDS = ['material_standard', 'master_pipe'];

/**
 * Susunan sidebar untuk departemen QA/QC (role qaqc dan testpackage):
 * Global Dashboard, grup QA/QC (Project List, Initial Check, Post-Weld Test,
 * daftar master; Test Package hanya untuk role testpackage), Referensi
 * (standar material), lalu menu lintas
 * departemen (HSE, milestone, laporan). Role lain tidak berubah.
 */
export function arrangeQaqcMenus(menus, allow) {
    const isQaqcRole = !allow('drawing.view') && !allow('stock.view')
        && (allow('inspection.view') || allow('testpackage.view'));
    if (!isQaqcRole) return menus;

    const head = menus.filter((m) => m.id === 'overview');
    const qc = menus.filter((m) => m.group === QC_GROUP);
    const references = menus.filter((m) => REFERENCE_MENU_IDS.includes(m.id)).map((m) => ({ ...m, group: 'Referensi' }));
    const placed = new Set([...head, ...qc, ...references].map((m) => m.id));

    return [...head, ...qc, ...references, ...menus.filter((m) => !placed.has(m.id))];
}

/**
 * Susunan sidebar untuk role Fabrication (pelaksana joint tanpa izin
 * Engineering, Material, atau QA/QC): Global Dashboard, grup Fabrication,
 * Referensi (standar material), lalu menu lintas departemen. Sama dengan
 * pola QA/QC: menu kerja di atas, referensi di bawahnya.
 */
export function arrangeFabricationMenus(menus, allow) {
    const isFabricationRole = allow('joint.write') && !allow('drawing.view') && !allow('stock.view') && !allow('inspection.view');
    if (!isFabricationRole) return menus;

    const head = menus.filter((m) => m.id === 'overview');
    const work = menus.filter((m) => m.group === 'Fabrication');
    const references = menus.filter((m) => REFERENCE_MENU_IDS.includes(m.id)).map((m) => ({ ...m, group: 'Referensi' }));
    const placed = new Set([...head, ...work, ...references].map((m) => m.id));

    return [...head, ...work, ...references, ...menus.filter((m) => !placed.has(m.id))];
}

// Satu menu = satu layar. Visibilitas ditentukan izin dari database.
export const ROLE_SIDEBAR_MENUS = [
    {
        id: 'overview',
        label: 'Global Dashboard',
        perm: 'dashboard.view',
        desc: 'Ringkasan seluruh departemen'
    },
    {
        id: 'qaqc_project_list',
        label: 'Project List',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Pilih project untuk membuka data inspeksi QC'
    },
    {
        id: 'qaqc',
        label: 'Initial Check',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Cek joint Engineer: Welder Stamp, Welding Type, Welding Method, WPS'
    },
    {
        id: 'qaqc_test',
        label: 'Post-Weld Test',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Visual, RT, UT, PT, MT & PMI: date dan result'
    },
    {
        id: 'qaqc_welders',
        label: 'Welder List',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Welder yang sudah terdaftar dan pendaftaran welder baru'
    },
    {
        id: 'qaqc_inspectors',
        label: 'Inspector List',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Inspector QC yang sudah terdaftar dan pendaftaran inspector baru'
    },
    {
        id: 'qaqc_wps',
        label: 'WPS List',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Welding Procedure Specification terdaftar dan pendaftaran WPS baru'
    },
    {
        id: 'qaqc_fillers',
        label: 'Filler List',
        perm: 'inspection.view',
        group: 'QA-QC Inspection',
        desc: 'Filler material (Consumable) untuk joint dan kebutuhan Material'
    },
    {
        id: 'testpackage',
        label: 'Test Package',
        perm: 'testpackage.view',
        group: 'QA-QC Inspection',
        desc: 'Hydrotest & Blinds Limits'
    },
    {
        id: 'project_list',
        label: 'Project List',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Project & Client Directory'
    },
    {
        id: 'engineering',
        label: 'Drawing',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Isometric, General Arrangement, and P&ID Drawings',
        children: [
            {
                id: 'isometric',
                label: 'Isometric Drawing',
                desc: 'Isometric Drawing Register'
            },
            {
                id: 'drawing_ga',
                label: 'General Arrangement',
                desc: 'General Arrangement (GA) Drawing Register'
            },
            {
                id: 'drawing_pid',
                label: 'P&ID',
                desc: 'Piping & Instrumentation Diagram Register'
            }
        ]
    },
    {
        id: 'welding_map',
        label: 'Welding Map',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Joint & Spool Mapping'
    },
    {
        id: 'line_service',
        label: 'Line Service',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Piping Line & Service Classification'
    },
    {
        id: 'boq',
        label: 'Bill of Quantities',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Technical Quantities & Total Dia-Inch'
    },
    {
        id: 'bom',
        label: 'Bill of Materials',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Material Take Off (MTO) Components'
    },
    {
        id: 'material_standard',
        label: 'Material Standard',
        anyOf: ['drawing.view', 'stock.view', 'inspection.view', 'joint.view'],
        group: 'Engineering',
        desc: 'ASTM Standard Catalog',
        children: [
            {
                id: 'material_pipe',
                label: 'Pipe Standards',
                desc: 'Pipe material standards'
            },
            {
                id: 'material_fitting',
                label: 'Fitting Standards',
                desc: 'Elbow, tee, reducer, weld-o-let standards'
            },
            {
                id: 'material_additional',
                label: 'Additional Standards',
                desc: 'Flange, valve, gasket, and fastener standards'
            }
        ]
    },
    {
        id: 'master_pipe',
        label: 'Diameter & Thickness',
        anyOf: ['drawing.view', 'stock.view', 'inspection.view', 'joint.view'],
        group: 'Engineering',
        desc: 'Pipe & Fitting Master Data',
        children: [
            {
                id: 'pipe_table',
                label: 'Pipe Master Table',
                desc: 'ASME B36.10M Pipe Dimensions & Thickness'
            },
            {
                id: 'fitting_table',
                label: 'Fitting Master Table',
                desc: 'Fitting Dimensions & Weight'
            }
        ]
    },
    {
        id: 'document_control',
        label: 'Document Control',
        perm: 'drawing.view',
        group: 'Engineering',
        desc: 'Revision History & Transmittal Letters'
    },
    {
        id: 'mat_project_list',
        label: 'Project List',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Pilih project untuk membuka data material'
    },
    {
        id: 'mat_requirement',
        label: 'Kebutuhan Material',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Rekonsiliasi BOM/MTO vs Issuing vs Stok per Drawing & Spool'
    },
    {
        id: 'mat_receiving',
        label: 'Material Receiving',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Penerimaan Material, Packing List & Surat Jalan'
    },
    {
        id: 'mat_inspection',
        label: 'Material Inspection',
        perm: 'material_inspection.view',
        group: 'Material Control',
        desc: 'Verifikasi Visual, Dimensi, MTC sebelum material masuk stok'
    },
    {
        id: 'mat_storing',
        label: 'Material Storing',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Rekap Saldo Stok, Safety Stock & Denah PDF'
    },
    {
        id: 'mat_warehouse',
        label: 'Warehousing (Indoor)',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Penyimpanan Tertutup: Valve, Flange, Gasket, Fastener'
    },
    {
        id: 'mat_openyard',
        label: 'Open Yard Storage',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Penyimpanan Terbuka: Pipa Batangan CS/SS & Spool'
    },
    {
        id: 'mat_inventory',
        label: 'Return & Adjustment',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Material return dan approval koreksi stok'
    },
    {
        id: 'mat_issuing',
        label: 'Material Issuing',
        perm: 'stock.view',
        group: 'Material Control',
        desc: 'Distribusi Pengeluaran Material ke Workshop/Spool Fab'
    },
    {
        id: 'construction_project_list',
        label: 'Project List',
        perm: 'joint.view',
        group: 'Fabrication',
        ownerPerm: 'joint.write',
        desc: 'Pilih project untuk membuka data fabrication'
    },
    {
        id: 'construction',
        label: 'Fabrication Shop',
        perm: 'joint.view',
        group: 'Fabrication',
        ownerPerm: 'joint.write',
        desc: 'Pengelasan joint shop per isometrik setelah Initial Check QA/QC'
    },
    {
        id: 'construction_fill',
        label: 'Fabrication Fill',
        perm: 'joint.view',
        group: 'Fabrication',
        ownerPerm: 'joint.write',
        desc: 'Sambungan fill weld lapangan per project'
    },
    {
        id: 'erection',
        label: 'Field Erection',
        perm: 'joint.view',
        group: 'Fabrication',
        ownerPerm: 'joint.write',
        desc: 'Assembly dan bolted connection di lapangan per project'
    },
    {
        id: 'hse',
        label: 'HSE Safety',
        anyOf: ['hse.view', 'hse.hazard.report', 'hse.permit.request'],
        desc: 'Hazard, Permit, TBM, Man-hours & Safety Log',
        // Satu anak = satu layar, sama seperti departemen lain. Role yang
        // hanya boleh melapor hazard tetap melihat sub-menu itu saja.
        children: [
            { id: 'hse_project_list', label: 'Project List', perm: 'hse.view', desc: 'Pilih project untuk membuka data HSE' },
            { id: 'hse_log', label: 'Log Harian', perm: 'hse.view', desc: 'Briefing, inspeksi, induksi, dan kejadian lapangan' },
            { id: 'hse_permit', label: 'Permit (PTW)', anyOf: ['hse.view', 'hse.permit.request'], desc: 'Permit to work dan persetujuannya' },
            { id: 'hse_hazard', label: 'Hazard & Temuan', anyOf: ['hse.view', 'hse.hazard.report'], desc: 'Laporan hazard, PIC, dan verifikasi HSE' },
            { id: 'hse_tbm', label: 'Toolbox Meeting', perm: 'hse.view', desc: 'Toolbox meeting beserta daftar peserta' },
            { id: 'hse_manhours', label: 'Safe Man-hours', perm: 'hse.view', desc: 'Jam kerja aman per hari dan area' },
            { id: 'hse_report', label: 'Laporan Periode', perm: 'hse.view', desc: 'Rekap dan cetak laporan HSE per rentang tanggal' },
        ]
    },
    {
        id: 'pm_charts',
        label: 'Dashboard Grafik',
        perm: 'scope.view',
        group: 'Progress Control',
        desc: 'Pemantauan Grafik Progres Semua Pekerjaan'
    },
    {
        id: 'pm_projects',
        label: 'Project List',
        perm: 'scope.view',
        group: 'Progress Control',
        desc: 'Daftar Proyek Kontrak & Pemilihan Job Aktif'
    },
    {
        id: 'pm_scurve',
        label: 'Kurva S & Milestone',
        perm: 'scope.view',
        group: 'Progress Control',
        desc: 'Kurva S Mingguan & Deviasi Jadwal'
    },
    {
        id: 'pm_budget',
        label: 'Budget vs Actual',
        perm: 'scope.view',
        group: 'Progress Control',
        desc: 'Direct & Indirect Cost Control'
    },
    {
        id: 'pm_daily',
        label: 'Daily Progress Log',
        perm: 'scope.view',
        group: 'Progress Control',
        desc: 'Jurnal Harian & Akumulasi Kontrak'
    },
    {
        id: 'pm_milestone',
        label: 'Project Milestone',
        anyOf: ['milestone.view', 'scope.view'],
        group: 'Progress Control',
        desc: 'Phase Gates & Hold Point Sign-off'
    },
    {
        id: 'report',
        label: 'Laporan',
        perm: 'report.view',
        group: 'Progress Control',
        desc: 'Export CSV & Lembar Pengesahan'
    },
    {
        id: 'project',
        label: 'Project',
        perm: 'project.view',
        group: 'Administrasi',
        desc: 'Job, client, dan folder drawing. Menghapus project tidak menghapus drawing-nya.'
    },
    {
        id: 'users',
        label: 'Users',
        perm: 'user.view',
        group: 'Administrasi',
        desc: 'Akun, role, dan departemen. Password tidak pernah ditampilkan di layar.'
    },
    {
        id: 'roles',
        label: 'Roles',
        perm: 'role.view',
        group: 'Administrasi',
        desc: 'Katalog role. Role sistem tidak bisa dihapus dan kodenya tidak bisa diganti.'
    },
    {
        id: 'access',
        label: 'Hak Akses',
        perm: 'access.view',
        group: 'Administrasi',
        desc: 'Centang izin per role. Perubahan berlaku saat pengguna memuat ulang halaman.'
    },
    {
        id: 'departments',
        label: 'Departments',
        perm: 'department.view',
        group: 'Administrasi',
        desc: 'Unit organisasi pemilik data. Departemen yang masih dipakai user tidak bisa dihapus.'
    },
    {
        id: 'parameters',
        label: 'Master Parameter',
        perm: 'project.create',
        group: 'Administrasi',
        desc: 'Katalog master Plant Area, Target Distribusi, dan parameter global sistem.'
    }
];

export function Sidebar({
    user,
    permissions = [],
    departments = [],
    departmentFilter = null,
    onDepartmentChange,
    activeTab,
    onSelectTab,
    onLogout,
    onGlobalDashboardLocked,
    activeProject = null,
    activeProjectId = '',
    onSetActiveProject
}) {
    const menuRef = useRef(null);
    const allow = (code) => Boolean(user?.is_superadmin) || permissions.includes(code);

    /* --- Sub-menu (parent bisa dibuka/tutup) ---------------------------------
       Status buka-tutup disimpan di localStorage supaya tidak reset saat reload.
       Default: terbuka, agar isi "Master Pipe" dan "HSE Safety" langsung terlihat. */
    const SUBMENU_STORAGE_KEY = 'pcm.sidebar.submenus';
    const DEFAULT_OPEN_SUBMENUS = { master_pipe: true, material_standard: true, hse: true };
    const [openSubmenus, setOpenSubmenus] = useState(() => {
        try {
            const raw = window.localStorage.getItem(SUBMENU_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            return parsed && typeof parsed === 'object'
                ? { ...DEFAULT_OPEN_SUBMENUS, ...parsed }
                : DEFAULT_OPEN_SUBMENUS;
        } catch (err) {
            return DEFAULT_OPEN_SUBMENUS;
        }
    });

    const toggleSubmenu = (id) => {
        setOpenSubmenus((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    useEffect(() => {
        try {
            window.localStorage.setItem(SUBMENU_STORAGE_KEY, JSON.stringify(openSubmenus));
        } catch (err) {
            /* localStorage bisa diblokir — abaikan, menu tetap berfungsi. */
        }
    }, [openSubmenus]);

    /* Buka otomatis parent bila salah satu child-nya sedang aktif,
       supaya halaman yang sedang dibuka tidak pernah tersembunyi. */
    useEffect(() => {
        const parent = ROLE_SIDEBAR_MENUS.find(
            (m) => Array.isArray(m.children) && m.children.some((c) => c.id === activeTab)
        );
        if (!parent) return;
        setOpenSubmenus((prev) => (prev[parent.id] ? prev : { ...prev, [parent.id]: true }));
    }, [activeTab]);

    /* Sub-menu punya izinnya sendiri. Induk yang tidak punya satu pun anak
       yang boleh dibuka tidak dirender supaya sidebar tidak menampilkan
       folder kosong. */
    const filterMenuChildren = (menu) => {
        if (!Array.isArray(menu.children)) return menu;
        /* Anak yang tidak mendefinisikan izin sendiri (mis. Pipe Standards)
           mewarisi izin menu induknya — tanpa ini sub-menu lama ikut hilang. */
        const childAllowed = (child) => {
            if (child.anyOf) return child.anyOf.some(allow);
            if (child.perm) return allow(child.perm);
            return menu.anyOf ? menu.anyOf.some(allow) : allow(menu.perm);
        };
        const children = menu.children.filter(childAllowed);
        return { ...menu, children };
    };

    let displayedMenus = arrangeFabricationMenus(arrangeQaqcMenus(ROLE_SIDEBAR_MENUS
        .filter((menu) => (menu.anyOf ? menu.anyOf.some(allow) : allow(menu.perm)))
        .filter((menu) => passesOwnerScope(menu, user, permissions))
        .map(filterMenuChildren)
        .filter((menu) => !Array.isArray(menu.children) || menu.children.length > 0), allow), allow);

    // Untuk superadmin: susun menu utama dan administrasi secara ringkas.
    // Dropdown departemen ditaruh langsung di dalam menu sidebar, tepat di bawah Departments.
    if (user?.is_superadmin) {
        const adminOrder = ['overview', 'project', 'users', 'roles', 'access', 'departments', 'parameters', ...QC_MASTER_MENU_IDS];
        const department = departments.find((d) => d.id === Number(departmentFilter));
        const deptModules = department ? DEPARTMENT_MENUS[department.code] || [] : [];

        const baseMenus = adminOrder
            .map((id) => ROLE_SIDEBAR_MENUS.find((m) => m.id === id))
            .filter(Boolean)
            .map((menu) => (QC_MASTER_MENU_IDS.includes(menu.id) ? { ...menu, group: 'Master QA/QC' } : menu))
            .map(filterMenuChildren);

        /* DEPARTMENT_MENUS boleh berisi id anak (mis. hse_log). Resolusi
           ke menu induk dan buang duplikat supaya sub-menu tidak muncul
           berkali-kali. */
        const opMenus = [];
        deptModules.forEach((id) => {
            const parent = ROLE_SIDEBAR_MENUS.find((m) => m.id === id)
                || ROLE_SIDEBAR_MENUS.find(
                    (m) => Array.isArray(m.children) && m.children.some((c) => c.id === id)
                );
            if (!parent || opMenus.some((m) => m.id === parent.id)) return;
            opMenus.push(filterMenuChildren(parent));
        });

        displayedMenus = [...baseMenus, ...opMenus];
    } else if (user?.role === 'project_manager') {
        // Progress Control berfokus pada pemantauan grafik, progres lintas pekerjaan,
        // Kurva S, milestone, budget, dan laporan tanpa menumpuk menu input departemen lain.
        const pmOrder = [
            'overview',
            'pm_charts', 'pm_projects', 'pm_scurve', 'pm_milestone', 'pm_daily', 'pm_budget', 'report',
        ];
        displayedMenus = pmOrder
            .map((id) => displayedMenus.find((m) => m.id === id))
            .filter(Boolean);
    }

    // Scroll otomatis jika daftar menu melebihi tinggi layar.
    useEffect(() => {
        const list = menuRef.current;
        const active = list?.querySelector('a.active');
        const viewport = list?.parentElement;
        if (!list || !active || !viewport) return;

        if (viewport.scrollHeight <= viewport.clientHeight) {
            viewport.scrollTop = 0;
            return;
        }

        const item = active.getBoundingClientRect();
        const box = viewport.getBoundingClientRect();
        if (item.bottom > box.bottom) viewport.scrollTop += item.bottom - box.bottom;
        else if (item.top < box.top) viewport.scrollTop -= box.top - item.top;
    }, [activeTab, departmentFilter]);

    // Jangan pernah merender sidebar kosong: /me bisa belum selesai saat render pertama.
    if (displayedMenus.length === 0) {
        displayedMenus = ROLE_SIDEBAR_MENUS.filter((menu) => menu.id === 'overview');
    }

    // Dipakai label kelompok menu operasional ("Departemen: ...").
    const currentDepartment = departments.find((d) => d.id === Number(departmentFilter));

    return (
        <div id="nav" className="nav-container d-flex" style={{ borderRadius: 0, backgroundColor: 'var(--pcm-primary-dark)', borderRight: '1px solid var(--pcm-primary)' }}>
            <div className="nav-content d-flex" style={{ borderRadius: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                {/* Logo Sementara Tetap di Atas (Putih Bersih di Latar Biru) */}
                <div className="logo position-relative" style={{ borderRadius: 0, order: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                    <a
                        href="#overview"
                        onClick={(e) => {
                            e.preventDefault();
                            if (onGlobalDashboardLocked) onGlobalDashboardLocked();
                        }}
                    >
                        <PipingLogo />
                    </a>
                </div>

                {/* Active Project Workspace Indicator (Bila Proyek Sedang Dibuka) */}
                {activeProject && (
                    // Di bawah lg menu Acorn jadi bar atas; kotak ini menimpa judul halaman.
                    <div
                        className="d-none d-lg-block"
                        style={{
                            margin: '0.5rem 0.85rem',
                            padding: '0.65rem 0.85rem',
                            backgroundColor: 'var(--pcm-primary)',
                            borderRadius: '8px',
                            border: '1px solid rgba(255, 255, 255, 0.25)',
                            color: 'var(--pcm-surface)'
                        }}
                    >
                        <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--pcm-line-soft)' }}>
                            Project aktif
                        </div>
                        <div style={{ fontSize: '0.875rem', fontWeight: 800, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {activeProject.job_no ? `JOB: ${activeProject.job_no}` : activeProject.name}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--pcm-line-soft)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {activeProject.client || activeProject.name}
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                if (onSetActiveProject) onSetActiveProject('');
                            }}
                            className="btn btn-link p-0 text-decoration-none pcm-switch-project"
                            style={{
                                color: 'var(--pcm-surface)',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                marginTop: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                            }}
                        >
                            <span>Ganti project</span>
                        </button>
                    </div>
                )}

                {/* Navigasi Menu Khusus Role Aktif - Latar Biru, Menu-menunya Putih Kontras Tinggi, Rapat ke Atas */}
                <div className="menu-container flex-grow-1" style={{ borderRadius: 0, order: 1, marginTop: '0.5rem', backgroundColor: 'var(--pcm-primary-dark)' }}>
                    <ul id="menu" ref={menuRef} className="menu show" style={{ borderRadius: 0, padding: 0, display: 'flex', flexDirection: 'column', backgroundColor: 'var(--pcm-primary-dark)' }}>
                        {displayedMenus.map((menu, index) => {
                            const hasChildren = Array.isArray(menu.children) && menu.children.length > 0;
                            const isChildMatch = (c) => activeTab === c.id || (menu.id === 'engineering' && activeTab === 'engineering' && c.id === 'isometric');
                            const childActive = hasChildren && menu.children.some(isChildMatch);
                            const parentSelfActive = activeTab === menu.id;
                            const isActive = parentSelfActive || childActive;
                            const isOpen = hasChildren ? Boolean(openSubmenus[menu.id]) : false;
                            const isOperational = OPERATIONAL_MENU_IDS.includes(menu.id);
                            const groupName = menu.group || (isOperational ? (currentDepartment ? `Departemen: ${currentDepartment.name}` : 'Modul Departemen') : null);
                            const previousMenu = index > 0 ? displayedMenus[index - 1] : null;
                            const previousGroup = previousMenu
                                ? (previousMenu.group || (OPERATIONAL_MENU_IDS.includes(previousMenu.id) ? (currentDepartment ? `Departemen: ${currentDepartment.name}` : 'Modul Departemen') : null))
                                : null;
                            const showGroup = Boolean(groupName) && groupName !== previousGroup;

                            return (
                                <React.Fragment key={menu.id}>
                                    {showGroup && (
                                        <li
                                            className="pcm-menu-group"
                                            aria-hidden="true"
                                            style={{
                                                padding: '0.75rem 1.25rem 0.35rem',
                                                fontSize: '0.6875rem',
                                                fontWeight: 700,
                                                letterSpacing: 0,
                                                color: 'rgba(255, 255, 255, 0.55)',
                                                backgroundColor: 'var(--pcm-primary-dark)'
                                            }}
                                        >
                                            {groupName}
                                        </li>
                                    )}
                                    {hasChildren ? (
                                        <>
                                            {/* Parent: hanya membuka/menutup, tidak berpindah halaman */}
                                            <li style={{ borderRadius: 0, margin: '2px 0', padding: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                                                <a
                                                    href={`#${menu.id}`}
                                                    className={parentSelfActive ? 'active' : ''}
                                                    aria-expanded={isOpen}
                                                    aria-controls={`submenu-${menu.id}`}
                                                    style={{
                                                        borderRadius: 0,
                                                        backgroundColor: parentSelfActive ? 'var(--pcm-primary)' : 'transparent',
                                                        color: 'var(--pcm-surface)',
                                                        borderLeft: parentSelfActive ? '4px solid var(--pcm-surface)' : '4px solid transparent',
                                                        paddingLeft: '1.25rem',
                                                        paddingRight: '1.25rem',
                                                        paddingTop: '0.9rem',
                                                        paddingBottom: '0.9rem',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        gap: '0.5rem',
                                                        cursor: 'pointer',
                                                        transition: 'background-color 0.2s ease, border-left 0.2s ease'
                                                    }}
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        toggleSubmenu(menu.id);
                                                    }}
                                                >
                                                    <span
                                                        className="label"
                                                        style={{
                                                            color: 'var(--pcm-surface)',
                                                            fontSize: '1rem',
                                                            fontWeight: parentSelfActive ? 700 : 600,
                                                            letterSpacing: '-0.01em'
                                                        }}
                                                    >
                                                        {menu.label}
                                                    </span>
                                                    <svg
                                                        width="14"
                                                        height="14"
                                                        viewBox="0 0 24 24"
                                                        fill="none"
                                                        stroke="currentColor"
                                                        strokeWidth="2.5"
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        aria-hidden="true"
                                                        style={{
                                                            flexShrink: 0,
                                                            opacity: 0.85,
                                                            transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                                                            transition: 'transform 0.2s ease'
                                                        }}
                                                    >
                                                        <polyline points="9 18 15 12 9 6" />
                                                    </svg>
                                                </a>

                                            {/* Child: menu sebenarnya, rata kiri tanpa bullet */}
                                            {isOpen && (
                                                <ul id={`submenu-${menu.id}`} style={{ listStyle: 'none', margin: 0, padding: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                                                    {menu.children.map((child) => {
                                                        const childIsActive = isChildMatch(child);
                                                        return (
                                                            <li key={child.id} style={{ margin: 0, padding: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                                                                <a
                                                                    href={`#${child.id}`}
                                                                    className={childIsActive ? 'active' : ''}
                                                                    style={{
                                                                        borderRadius: 0,
                                                                        backgroundColor: childIsActive ? 'var(--pcm-primary)' : 'transparent',
                                                                        color: 'var(--pcm-surface)',
                                                                        borderLeft: childIsActive ? '4px solid var(--pcm-surface)' : '4px solid transparent',
                                                                        paddingLeft: '2.75rem',
                                                                        paddingRight: '1.25rem',
                                                                        paddingTop: '0.65rem',
                                                                        paddingBottom: '0.65rem',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        transition: 'background-color 0.2s ease, border-left 0.2s ease'
                                                                    }}
                                                                    onClick={(e) => {
                                                                        e.preventDefault();
                                                                        onSelectTab(child.id);
                                                                    }}
                                                                >
                                                                    <span
                                                                        className="label"
                                                                        style={{
                                                                            color: 'var(--pcm-surface)',
                                                                            fontSize: '0.875rem',
                                                                            fontWeight: childIsActive ? 700 : 500,
                                                                            letterSpacing: '-0.01em'
                                                                        }}
                                                                    >
                                                                        {child.label}
                                                                    </span>
                                                                </a>
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )}
                                            </li>
                                        </>
                                    ) : (
                                    <li style={{ borderRadius: 0, margin: '2px 0', padding: 0, backgroundColor: 'var(--pcm-primary-dark)' }}>
                                    <a
                                        href={`#${menu.id}`}
                                        className={isActive ? 'active' : ''}
                                        style={{
                                            borderRadius: 0,
                                            backgroundColor: isActive ? 'var(--pcm-primary)' : 'transparent',
                                            color: 'var(--pcm-surface)',
                                            borderLeft: isActive ? '4px solid var(--pcm-surface)' : '4px solid transparent',
                                            paddingLeft: '1.25rem',
                                            paddingRight: '1.25rem',
                                            paddingTop: '0.9rem',
                                            paddingBottom: '0.9rem',
                                            display: 'flex',
                                            alignItems: 'center',
                                            transition: 'background-color 0.2s ease, border-left 0.2s ease'
                                        }}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            onSelectTab(menu.id);
                                        }}
                                    >
                                        <span
                                            className="label"
                                            style={{
                                                color: 'var(--pcm-surface)',
                                                fontSize: '1rem',
                                                fontWeight: isActive ? 700 : 600,
                                                letterSpacing: '-0.01em'
                                            }}
                                        >
                                            {menu.label}
                                        </span>
                                    </a>
                                    </li>
                                    )}

                                    {/* Menu terpisah: List Departement dengan ukuran, font, dan padding sama persis seperti menu lainnya */}
                                    {menu.id === 'departments' && user?.is_superadmin && (
                                        <li
                                            style={{
                                                borderRadius: 0,
                                                margin: '2px 0',
                                                padding: 0,
                                                backgroundColor: 'var(--pcm-primary-dark)',
                                                position: 'relative'
                                            }}
                                        >
                                            <PcmSelect
                                                id="pcm-scope-dept"
                                                className={`pcm-menu-dept-select ${departmentFilter ? 'active' : ''}`}
                                                value={departmentFilter ?? ''}
                                                onChange={(e) => onDepartmentChange?.(e.target.value ? Number(e.target.value) : null)}
                                                aria-label="List Departement"
                                            >
                                                <option value="" style={{ backgroundColor: 'var(--pcm-primary-dark)', color: 'var(--pcm-surface)' }}>List Departement</option>
                                                {departments.map((d) => (
                                                    <option key={d.id} value={d.id} style={{ backgroundColor: 'var(--pcm-primary-dark)', color: 'var(--pcm-surface)' }}>
                                                        {d.name} ({d.code})
                                                    </option>
                                                ))}
                                            </PcmSelect>
                                        </li>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </ul>
                </div>

                {/* Tombol Logout di Bagian Bawah - Tombol Putih Kontras, Tanpa Icon & Tanpa Rounded */}
                <div
                    className="nav-logout-container p-3"
                    style={{
                        borderRadius: 0,
                        order: 10,
                        marginTop: 'auto',
                        backgroundColor: 'var(--pcm-primary-dark)',
                        borderTop: '1px solid rgba(255, 255, 255, 0.2)'
                    }}
                >
                    <button
                        type="button"
                        onClick={onLogout}
                        className="btn btn-sm w-100 fw-bold"
                        style={{
                            borderRadius: 0,
                            backgroundColor: 'var(--pcm-surface)',
                            color: '#b91c1c',
                            border: '1px solid var(--pcm-surface)',
                            paddingTop: '0.6rem',
                            paddingBottom: '0.6rem',
                            fontSize: '0.875rem'
                        }}
                        title="Logout dari Akun"
                    >
                        Logout
                    </button>
                </div>

                {/* Tombol Mobile Hamburger */}
                <div className="mobile-buttons-container" style={{ order: 11, backgroundColor: 'var(--pcm-primary-dark)' }}>
                    <a href="#" id="mobileMenuButton" className="menu-button" aria-label="Buka menu navigasi" style={{ borderRadius: 0, color: 'var(--pcm-surface)' }}>
                        <i data-acorn-icon="menu"></i>
                    </a>
                </div>
            </div>
            <div className="nav-shadow" style={{ borderRadius: 0, display: 'none' }}></div>
        </div>
    );
}
