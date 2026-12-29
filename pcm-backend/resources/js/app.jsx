/* Hallmark · macrostructure: Workbench · theme: Acorn-Blue · tone: utilitarian
 * disciplines: honest-copy · locked-tokens · mobile-responsive · typography-purity
 * states: default · hover · focus · active · disabled
 */

import React, { Suspense, lazy, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import { localDate } from './dates';
import { Sidebar, ROLE_SIDEBAR_MENUS, OPERATIONAL_MENU_IDS, DEPARTMENT_MENUS, passesOwnerScope } from './components/Sidebar';
import { Header } from './components/Header';
import { LoginModal } from './components/LoginModal';
import { can } from './auth';
import './modalEscape';

const lazyNamed = (loader, exportName) => lazy(() => loader().then((m) => ({ default: m[exportName] })));

const OverviewTab = lazyNamed(() => import('./components/OverviewTab'), 'OverviewTab');
const EngineeringTab = lazyNamed(() => import('./components/EngineeringTab'), 'EngineeringTab');
const MaterialTab = lazyNamed(() => import('./components/MaterialTab'), 'MaterialTab');
const FabricationWorkspace = lazyNamed(() => import('./components/construction/FabricationWorkspace'), 'FabricationWorkspace');
const QaqcTab = lazyNamed(() => import('./components/QaqcTab'), 'QaqcTab');
const QcMasterList = lazyNamed(() => import('./components/qaqc/QcMasterList'), 'QcMasterList');
const TestPackageTab = lazyNamed(() => import('./components/TestPackageTab'), 'TestPackageTab');
const HseTab = lazyNamed(() => import('./components/HseTab'), 'HseTab');
const AdminTab = lazyNamed(() => import('./components/AdminTab'), 'AdminTab');
const ProjectManagerTab = lazyNamed(() => import('./components/ProjectManagerTab'), 'ProjectManagerTab');
const ConstructionProjectListSection = lazyNamed(() => import('./components/construction/ProjectListSection'), 'ProjectListSection');
const QaqcProjectListSection = lazyNamed(() => import('./components/qaqc/ProjectListSection'), 'ProjectListSection');
const HseProjectListSection = lazyNamed(() => import('./components/hse/ProjectListSection'), 'ProjectListSection');

const TabLoadingFallback = () => (
    <div className="d-flex align-items-center justify-content-center py-5">
        <div className="spinner-border spinner-border-sm text-primary me-2" role="status" />
        <span className="text-muted small fw-semibold">Memuat modul...</span>
    </div>
);

// Pemetaan role pengguna ke tab awal saat pertama login (Global Dashboard belum bisa dibuka)
const ROLE_DEFAULT_TABS = {
    superadmin: 'overview',
    project_manager: 'pm_charts',
    engineer: 'engineering',
    material: 'material',
    fabrication: 'construction',
    qaqc: 'qaqc',
    testpackage: 'testpackage',
    hse: 'hse_project_list'
};

/* Pesan validasi bawaan browser mengikuti bahasa browser (sering Inggris).
   Ganti dengan pesan Indonesia untuk semua form di aplikasi. */
function indonesianValidityMessage(field) {
    const v = field.validity;
    if (v.valueMissing) {
        if (field.tagName === 'SELECT' || field.type === 'radio') return 'Pilih salah satu opsi.';
        if (field.type === 'checkbox') return 'Centang kotak ini untuk melanjutkan.';
        if (field.type === 'file') return 'Pilih berkas terlebih dahulu.';
        return 'Kolom ini wajib diisi.';
    }
    if (v.typeMismatch) return field.type === 'email' ? 'Format email tidak valid.' : 'Format isian tidak valid.';
    if (v.badInput) return 'Isian tidak valid.';
    const isDate = ['date', 'datetime-local'].includes(field.type);
    const asDate = (value) => {
        const [date, time] = String(value).split('T');
        const [y, m, d] = date.split('-');
        return `${d}/${m}/${y}${time ? ` ${time.slice(0, 5)}` : ''}`;
    };
    if (v.rangeUnderflow) return isDate ? `Tanggal tidak boleh sebelum ${asDate(field.min)}.` : `Nilai minimal ${field.min}.`;
    if (v.rangeOverflow) return isDate ? `Tanggal tidak boleh setelah ${asDate(field.max)}.` : `Nilai maksimal ${field.max}.`;
    if (v.stepMismatch) return 'Nilai tidak sesuai kelipatan yang diizinkan.';
    if (v.tooShort) return `Minimal ${field.minLength} karakter.`;
    if (v.tooLong) return `Maksimal ${field.maxLength} karakter.`;
    if (v.patternMismatch) return field.title || 'Format isian tidak sesuai.';
    return '';
}

if (typeof document !== 'undefined') {
    document.addEventListener('invalid', (event) => {
        const field = event.target;
        if (!field?.setCustomValidity) return;
        field.setCustomValidity('');
        field.setCustomValidity(indonesianValidityMessage(field));
    }, true);
    const clearValidity = (event) => event.target?.setCustomValidity?.('');
    document.addEventListener('input', clearValidity, true);
    document.addEventListener('change', clearValidity, true);
}

/**
 * Nama tab dari hash. Hash boleh membawa parameter, mis. link laporan ISO
 * "#engineering?drawing=12"; drawing-nya diingat di sessionStorage sampai dibuka.
 */
/** Menu sidebar QA-QC: Initial Check dan Post-Weld Test (satu layar QaqcTab per tahap). */
/** Menu daftar master QA/QC -> konfigurasi daftar di QcMasterList. */
const QC_MASTER_LISTS = {
    qaqc_welders: 'welder',
    qaqc_inspectors: 'qc_inspector',
    qaqc_wps: 'wps',
    qaqc_fillers: 'filler',
};

const QAQC_VIEWS = {
    qaqc: 'check',
    qaqc_test: 'test',
};

function hashTab() {
    const [tab, query = ''] = window.location.hash.replace('#', '').split('?');
    const drawingId = new URLSearchParams(query).get('drawing');
    if (drawingId && /^\d+$/.test(drawingId)) {
        try { window.sessionStorage.setItem('pcm_open_drawing', drawingId); } catch (e) { /* penyimpanan diblokir */ }
    }
    return tab;
}

function pendingDrawingLink() {
    try { return window.sessionStorage.getItem('pcm_open_drawing'); } catch (e) { return null; }
}

function App() {
    const [user, setUser] = useState(api.getUser());
    const [token, setToken] = useState(api.getToken());
    // Daftar izin dari database. Sidebar dan tombol memakai ini, bukan nama role.
    const [permissions, setPermissions] = useState(() => api.getUser()?.permissions || []);
    // Cakupan departemen, hanya untuk superadmin. null = semua departemen.
    const [departments, setDepartments] = useState([]);
    const [departmentFilter, setDepartmentFilter] = useState(() => api.getDepartmentFilter());
    const [activeTab, setActiveTabState] = useState(() => {
        const hash = hashTab();
        // Alias lama: tab "fabrication" sekarang menjadi Fabrication Shop.
        if (hash === 'fabrication') return 'construction';
        if (hash) return hash;
        const u = api.getUser();
        return u ? (ROLE_DEFAULT_TABS[u.role] || 'engineering') : 'engineering';
    });

    const setActiveTab = useCallback((tab) => {
        window.location.hash = tab === 'fabrication' ? 'construction' : tab;
        setActiveTabState(tab === 'fabrication' ? 'construction' : tab);
    }, []);

    useEffect(() => {
        const handleHash = () => {
            const h = hashTab();
            if (h) setActiveTabState(h);
        };
        window.addEventListener('hashchange', handleHash);
        return () => window.removeEventListener('hashchange', handleHash);
    }, []);
    const [lastRefresh, setLastRefresh] = useState('');
    const [toastMessage, setToastMessage] = useState('');
    const toastTimer = useRef(null);
    const [showGlobalLockedModal, setShowGlobalLockedModal] = useState(false);

    // State data proyek
    const [overview, setOverview] = useState(null);
    const [drawings, setDrawings] = useState([]);
    const [joints, setJoints] = useState([]);
    const [stockMoves, setStockMoves] = useState([]);
    const [inspections, setInspections] = useState([]);
    const [testPackages, setTestPackages] = useState([]);
    const [hseLogs, setHseLogs] = useState([]);
    const [hsePermits, setHsePermits] = useState([]);
    const [hseHazards, setHseHazards] = useState([]);
    const [hseTbm, setHseTbm] = useState([]);
    const [hseManhours, setHseManhours] = useState([]);
    const [scopes, setScopes] = useState([]);
    const [projects, setProjects] = useState([]);
    const [engMasters, setEngMasters] = useState(null);
    const [activeProjectId, setActiveProjectId] = useState(() => localStorage.getItem('pcm_active_project_id') || '');

    const handleSetActiveProject = (id) => {
        if (id) {
            localStorage.setItem('pcm_active_project_id', String(id));
            setActiveProjectId(String(id));
        } else {
            localStorage.removeItem('pcm_active_project_id');
            setActiveProjectId('');
        }
    };

    const activeProject = useMemo(() => {
        return (projects || []).find((p) => String(p.id) === String(activeProjectId)) || null;
    }, [projects, activeProjectId]);

    // Status pemuatan data global, dipakai modul untuk state loading dan error (R-27)
    const [dataLoading, setDataLoading] = useState(false);
    const [dataError, setDataError] = useState('');
    const inFlightRef = useRef(false);
    const loadSeqRef = useRef(0);

    // Bersihkan stale active project di localStorage bila project sudah tidak ada di database setelah load selesai
    useEffect(() => {
        if (!dataLoading && projects.length > 0 && activeProjectId) {
            const exists = projects.some((p) => String(p.id) === String(activeProjectId));
            if (!exists) {
                localStorage.removeItem('pcm_active_project_id');
                setActiveProjectId('');
            }
        }
    }, [projects, activeProjectId, dataLoading]);

    // Notifikasi Toast
    const showToast = useCallback((msg) => {
        setToastMessage(msg);
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToastMessage(''), 4000);
    }, []);

    useEffect(() => {
        const handleToast = (event) => showToast(event.detail);
        window.addEventListener('pcm-toast', handleToast);
        return () => window.removeEventListener('pcm-toast', handleToast);
    }, [showToast]);

    // Data milik sesi sebelumnya tidak boleh terlihat oleh akun berikutnya.
    const clearSessionData = useCallback(() => {
        [
            setDrawings, setJoints, setStockMoves, setInspections, setTestPackages, setHseLogs,
            setHsePermits, setHseHazards, setHseTbm, setHseManhours, setScopes, setProjects, setDepartments,
        ].forEach((setter) => setter([]));
        setOverview(null);
        setEngMasters(null);
        setLastRefresh('');
        setDataError('');
        setToastMessage('');
        localStorage.removeItem('pcm_active_project_id');
        localStorage.removeItem('pcm_active_pm_project_id');
        setActiveProjectId('');
        api.setDepartmentFilter(null);
        setDepartmentFilter(null);
    }, []);

    // Load data dari API (per project aktif jika dipilih, lewati polling saat in-flight atau tab tersembunyi)
    const loadData = useCallback(async ({ background = false, silent = background, withMasters = !silent } = {}) => {
        const sessionToken = api.getToken();
        if (!sessionToken) return false;
        if (background && (inFlightRef.current || (typeof document !== 'undefined' && document.hidden))) {
            return false;
        }

        const seq = ++loadSeqRef.current;
        const pq = activeProjectId ? `?project_id=${encodeURIComponent(activeProjectId)}` : '';
        inFlightRef.current = true;
        if (!silent) setDataLoading(true);

        const applyBootstrap = (bundle) => {
            if (bundle.me) {
                api.setUser(bundle.me);
                setUser(bundle.me);
                setPermissions(bundle.me.permissions || []);
            }
            if (Array.isArray(bundle.departments)) {
                setDepartments(bundle.departments);
                setDepartmentFilter((current) => {
                    if (current === null) return current;
                    if (bundle.departments.some((d) => d.id === Number(current))) return current;
                    api.setDepartmentFilter(null);
                    return null;
                });
            }
            setOverview(bundle.overview ?? null);
            setDrawings(Array.isArray(bundle.drawings) ? bundle.drawings : []);
            setJoints(Array.isArray(bundle.joints) ? bundle.joints : []);
            setStockMoves(Array.isArray(bundle.stock_moves) ? bundle.stock_moves : []);
            setInspections(Array.isArray(bundle.inspections) ? bundle.inspections : []);
            setTestPackages(Array.isArray(bundle.test_packages) ? bundle.test_packages : []);
            setScopes(Array.isArray(bundle.scopes) ? bundle.scopes : []);
            setProjects(Array.isArray(bundle.projects) ? bundle.projects : []);
            setHseLogs(Array.isArray(bundle.hse) ? bundle.hse : []);
            setHsePermits(Array.isArray(bundle.hse_permits) ? bundle.hse_permits : []);
            setHseTbm(Array.isArray(bundle.hse_tbm) ? bundle.hse_tbm : []);
            setHseManhours(Array.isArray(bundle.hse_manhours) ? bundle.hse_manhours : []);
            setHseHazards(Array.isArray(bundle.hse_hazards) ? bundle.hse_hazards : []);
            if (bundle.masters) {
                setEngMasters(bundle.masters);
            }
        };

        // Muat seluruh data dashboard dalam 1 request HTTP (/bootstrap) agar tidak
        // terjadi waterfall 13-21 request saat login, refresh, atau ganti proyek.
        const bootstrapQuery = new URLSearchParams();
        if (activeProjectId) bootstrapQuery.set('project_id', activeProjectId);
        if (withMasters) bootstrapQuery.set('with_masters', '1');
        const bootstrapUrl = `/bootstrap${bootstrapQuery.toString() ? `?${bootstrapQuery.toString()}` : ''}`;

        try {
            const bundle = await api.get(bootstrapUrl);
            if (api.getToken() !== sessionToken || loadSeqRef.current !== seq) return false;
            if (bundle && typeof bundle === 'object' && 'projects' in bundle) {
                applyBootstrap(bundle);
                setLastRefresh(new Date().toLocaleTimeString('id-ID'));
                setDataError('');
                return true;
            }
        } catch (err) {
            if (err.status !== 404) {
                console.error('Error fetching bootstrap:', err);
                if (loadSeqRef.current === seq) {
                    setDataError(err.message || 'Tidak dapat menghubungi server.');
                }
                inFlightRef.current = false;
                if (!silent || loadSeqRef.current === seq) {
                    setDataLoading(false);
                }
                return false;
            }
            // Fallback ke endpoint terpisah bila server belum memiliki /api/bootstrap.
        }

        // Satu resource yang ditolak (403) tidak boleh mematikan dashboard.
        // Resource yang diizinkan tetap dimuat; data lama dipertahankan saat
        // gangguan jaringan agar layar tidak kosong tiba-tiba.
        const loadResource = async (endpoint, setter, emptyValue = []) => {
            try {
                const data = await api.get(endpoint);
                // Jawaban yang datang setelah logout, ganti akun, atau ganti proyek dibuang.
                if (api.getToken() === sessionToken && loadSeqRef.current === seq) {
                    setter(data ?? emptyValue);
                }
                return { endpoint, ok: true };
            } catch (err) {
                if (err.status === 401) throw err;
                if (err.status === 403 && api.getToken() === sessionToken && loadSeqRef.current === seq) {
                    setter(emptyValue);
                }
                return { endpoint, ok: false, status: err.status, message: err.message };
            }
        };

        try {
            const currentUser = api.getUser();
            const currentPermissions = currentUser?.permissions || [];
            const isSuper = Boolean(currentUser?.is_superadmin);
            const hasAny = (...codes) => isSuper || codes.some((code) => currentPermissions.includes(code));
            const canViewHse = hasAny('hse.view', 'hse.write');
            const canReportHazard = hasAny('hse.hazard.report');
            const canRequestPermit = hasAny('hse.permit.request');

            /* Resource hanya diminta bila akun punya izin bacanya (sama dengan
               readPermissions di CrudController), supaya tidak ada 403 di
               console. Data yang tidak boleh dibaca dikosongkan. */
            const loadIf = (allowed, endpoint, setter, emptyValue = []) => {
                if (allowed) return loadResource(endpoint, setter, emptyValue);
                setter(emptyValue);
                return Promise.resolve({ endpoint, ok: true });
            };

            // Hindari lonjakan 9 request paralel serentak yang memicu ERR_CONNECTION_CLOSED
            const first = await Promise.all([
                loadResource(`/overview${pq}`, setOverview, null),
                loadIf(hasAny('drawing.view', 'stock.view', 'inspection.view', 'inspection.write', 'joint.view', 'joint.write', 'testpackage.view'), `/drawings${pq}`, setDrawings),
                loadIf(hasAny('joint.view', 'joint.write', 'inspection.view', 'inspection.write', 'testpackage.view', 'testpackage.write', 'stock.view'), `/joints${pq}`, setJoints),
            ]);
            const second = await Promise.all([
                // Ledger material (bukan tabel legacy stock), M-9.
                loadIf(hasAny('stock.view', 'stock.write', 'material_inspection.view', 'material_inspection.write'), `/material-stock-movements${pq}`, setStockMoves),
                loadIf(hasAny('inspection.view', 'inspection.write'), `/inspections${pq}`, setInspections),
                loadIf(hasAny('testpackage.view', 'testpackage.write', 'inspection.view', 'inspection.write'), `/test-packages${pq}`, setTestPackages),
            ]);

            const third = await Promise.all([
                loadResource('/scopes', setScopes),
                loadResource('/projects', setProjects),
            ]);

            /* HSE hanya dimuat bila akun punya izinnya. Tanpa gerbang ini,
               satu 403 dari /hse menggagalkan seluruh Promise.all dan semua
               modul ikut kosong untuk role non-HSE. loadResource tetap
               menoleransi 403 per endpoint. */
            const hseRequests = canViewHse
                ? [
                    loadResource(`/hse${pq}`, setHseLogs),
                    loadResource(`/hse-permits${pq}`, setHsePermits),
                    loadResource(`/hse-tbm${pq}`, setHseTbm),
                    loadResource(`/hse-manhours${pq}`, setHseManhours),
                    loadResource(`/hse-hazards${pq}`, setHseHazards),
                ]
                // Role pelapor tidak punya akses modul HSE lengkap, jadi cukup
                // register hazard dan, untuk pemohon PTW (D-4), register permit.
                : [
                    ...(canReportHazard ? [loadResource(`/hse-hazards${pq}`, setHseHazards)] : []),
                    ...(canRequestPermit ? [loadResource(`/hse-permits${pq}`, setHsePermits)] : []),
                ];

            const fourth = await Promise.all(hseRequests);

            if (api.getToken() !== sessionToken || loadSeqRef.current !== seq) return false;

            const failures = [...first, ...second, ...third, ...fourth]
                .filter((result) => !result.ok && result.status !== 403);
            setLastRefresh(new Date().toLocaleTimeString('id-ID'));
            setDataError(
                failures.length
                    ? `Sebagian data gagal dimuat: ${failures.map((f) => f.endpoint.replace('/', '')).join(', ')}.`
                    : ''
            );
            return failures.length === 0;
        } catch (err) {
            console.error('Error fetching data:', err);
            if (loadSeqRef.current === seq) {
                setDataError(err.message || 'Tidak dapat menghubungi server.');
            }
            return false;
        } finally {
            inFlightRef.current = false;
            if (!silent || loadSeqRef.current === seq) {
                setDataLoading(false);
            }
        }
    }, [activeProjectId]);

    // Tampilkan toast langsung agar feedback simpan terasa instan sambil menyegarkan data di latar belakang.
    const reloadWithToast = async (message, { withMasters = false } = {}) => {
        if (api.getToken() && message) showToast(message);
        const ok = await loadData({ silent: true, withMasters });
        if (api.getToken() && !ok) showToast('Sebagian data gagal dimuat ulang. Coba segarkan lagi.');
    };

    // Listen auth change
    useEffect(() => {
        const handleAuthChange = () => {
            const u = api.getUser();
            const t = api.getToken();
            setUser(u);
            setToken(t);
            setPermissions(u?.permissions || []);
            if (!t) clearSessionData();
            // Link laporan ISO (#engineering?drawing=ID) dibuka setelah login bila role boleh melihat drawing.
            if (u && pendingDrawingLink() && (u.permissions || []).includes('drawing.view')) {
                setActiveTab('engineering');
            } else if (u && ROLE_DEFAULT_TABS[u.role]) {
                setActiveTab(ROLE_DEFAULT_TABS[u.role]);
            }
        };
        window.addEventListener('pcm-auth-changed', handleAuthChange);
        return () => window.removeEventListener('pcm-auth-changed', handleAuthChange);
    }, [clearSessionData, setActiveTab]);

    // /me dan /admin/departments sudah ikut dimuat oleh /api/bootstrap di loadData().
    // Fallback berikut hanya membersihkan state departemen saat bukan superadmin.
    useEffect(() => {
        if (!user?.is_superadmin) {
            setDepartments([]);
            setDepartmentFilter((current) => {
                if (current === null) return current;
                api.setDepartmentFilter(null);
                return null;
            });
        }
    }, [user?.is_superadmin]);

    // Mengganti cakupan departemen tidak boleh meninggalkan layar modul yang
    // sudah tidak terlihat di sidebar. Kalau tab aktif bukan milik departemen
    // baru, pindah ke modul pertama departemen itu.
    const changeDepartment = useCallback((id) => {
        api.setDepartmentFilter(id);
        setDepartmentFilter(id);

        if (!id) return;

        const department = departments.find((d) => d.id === Number(id));
        const modules = department ? DEPARTMENT_MENUS[department.code] || [] : [];

        if (OPERATIONAL_MENU_IDS.includes(activeTab) && !modules.includes(activeTab)) {
            setActiveTab(modules[0] || 'overview');
        }
    }, [departments, activeTab, setActiveTab]);

    // Tab yang tidak diizinkan (misal dari hash lama) dialihkan ke menu pertama
    // yang boleh dibuka role ini, dan yang masih berada dalam cakupan departemen.
    useEffect(() => {
        if (!token || !user) return;

        /* Anak sub-menu boleh tidak punya izin sendiri; dalam hal itu ia
           mewarisi izin menu induknya (mis. Pipe Standards di bawah
           Material Standard). Tanpa pewarisan, tab anak lama ikut ditolak. */
        const allowed = (menu, owner = null) => {
            if (user.is_superadmin) return true;
            // Menu Fabrication hanya untuk pelaksananya (sama dengan Sidebar).
            if (!passesOwnerScope(menu, user, permissions)) return false;
            if (menu.anyOf) return menu.anyOf.some((code) => permissions.includes(code));
            if (menu.perm) return permissions.includes(menu.perm);
            return owner ? allowed(owner) : false;
        };

        const inScope = (menu) => {
            if (!user.is_superadmin || !departmentFilter) return true;
            const department = departments.find((d) => d.id === Number(departmentFilter));
            const modules = department ? (DEPARTMENT_MENUS[department.code] || []) : [];
            /* Menu induk dan anak-anaknya dianggap satu kesatuan cakupan:
               HSE misalnya diwakili oleh id anak (hse_log, dst.). */
            const ids = [menu.id, ...(menu.children || []).map((child) => child.id)];
            if (!ids.some((id) => OPERATIONAL_MENU_IDS.includes(id))) return true;
            return ids.some((id) => modules.includes(id));
        };

        /* Menu bisa berada di dalam sub-menu (children). Izin & cakupan
           departemen mengikuti menu induknya, jadi id anak harus diresolusi
           dulu — kalau tidak, tab anak akan dianggap tidak dikenal dan
           pengguna terlempar ke Global Dashboard. */
        const resolveMenu = (id) => {
            const top = ROLE_SIDEBAR_MENUS.find((m) => m.id === id);
            if (top) return { target: top, owner: top };
            const parent = ROLE_SIDEBAR_MENUS.find(
                (m) => Array.isArray(m.children) && m.children.some((c) => c.id === id)
            );
            if (!parent) return null;
            return { target: parent.children.find((c) => c.id === id), owner: parent };
        };

        const resolved = resolveMenu(activeTab);
        if (resolved && allowed(resolved.owner) && allowed(resolved.target, resolved.owner) && inScope(resolved.owner)) {
            /* Kalau yang aktif adalah menu induk yang punya sub-menu, arahkan
               ke anak pertama yang boleh dibuka supaya halaman langsung terbuka. */
            if (Array.isArray(resolved.target.children) && resolved.target.children.length > 0) {
                const firstChild = resolved.target.children.find((child) => allowed(child, resolved.target))
                    || resolved.target.children[0];
                setActiveTab(firstChild.id);
            }
            return;
        }

        /* Fallback juga harus membuka anak pertama yang diizinkan, bukan
           menu induk yang hanya berfungsi sebagai folder. */
        let fallback = 'overview';
        // Utamakan layar utama role ini (mis. QA/QC ke QA-QC Inspection).
        const roleHome = resolveMenu(ROLE_DEFAULT_TABS[user.role] || '');
        if (roleHome && allowed(roleHome.owner) && allowed(roleHome.target, roleHome.owner) && inScope(roleHome.owner)
            && !(Array.isArray(roleHome.target.children) && roleHome.target.children.length > 0)) {
            setActiveTab(roleHome.target.id);
            return;
        }
        for (const menu of ROLE_SIDEBAR_MENUS) {
            if (!allowed(menu) || !inScope(menu)) continue;
            if (Array.isArray(menu.children) && menu.children.length > 0) {
                const child = menu.children.find((entry) => allowed(entry, menu));
                if (!child) continue;
                fallback = child.id;
            } else {
                fallback = menu.id;
            }
            break;
        }
        setActiveTab(fallback);
    }, [activeTab, token, user, permissions, departmentFilter, departments, setActiveTab]);

    // Acorn's icons and Nav are initialised by /js/scripts.js, not from here.
    // Both are declared as top level `class` in their own scripts, so they exist
    // as lexical globals and never as window properties: `window.AcornIcons` and
    // `window.Nav` are always undefined. The menu ownership fix lives in
    // /js/base/pcm-menu.js.

    // Initial load & Polling tiap 30 detik (P-4): berhenti saat tab tersembunyi,
    // lewati jika siklus sebelumnya belum selesai, dan muat ulang saat proyek/departemen berubah.
    useEffect(() => {
        if (!token) return undefined;

        loadData();
        let interval = null;

        const startPolling = () => {
            if (interval) clearInterval(interval);
            if (typeof document !== 'undefined' && document.hidden) return;
            interval = setInterval(() => {
                loadData({ background: true });
            }, 30000);
        };

        const handleVisibility = () => {
            if (document.hidden) {
                if (interval) {
                    clearInterval(interval);
                    interval = null;
                }
            } else {
                loadData({ background: true });
                startPolling();
            }
        };

        startPolling();
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibility);
        }

        return () => {
            if (interval) clearInterval(interval);
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibility);
            }
        };
    }, [token, loadData, departmentFilter]);

    const handleLogout = async () => {
        await api.logout();
        setUser(null);
        setToken('');
    };

    if (!token || !user) {
        return <LoginModal onLoginSuccess={() => loadData()} />;
    }

    const activeDepartment = departmentFilter
        ? departments.find((d) => d.id === Number(departmentFilter))
        : null;
    const scopeCode = user.is_superadmin
        ? (activeDepartment ? activeDepartment.code : 'Semua')
        : (user.department?.code || null);
    const scopeLabel = user.is_superadmin
        ? (activeDepartment ? `Dept. ${activeDepartment.code}` : 'Semua departemen')
        : `Dept. ${user.department?.code || '-'}`;

    return (
        <>
            {/* Navigasi Acorn Template (#nav) */}
            <Sidebar
                user={user}
                permissions={permissions}
                departments={departments}
                departmentFilter={departmentFilter}
                onDepartmentChange={changeDepartment}
                activeTab={activeTab}
                onSelectTab={setActiveTab}
                onLogout={handleLogout}
                onGlobalDashboardLocked={() => setActiveTab('overview')}
                activeProject={activeProject}
                activeProjectId={activeProjectId}
                onSetActiveProject={handleSetActiveProject}
            />

            {/* Layout Utama Acorn Template (main > container) */}
            <main>
                <div className="container">
                    {/* Header Judul Halaman & Breadcrumb */}
                    <Header
                        activeTab={activeTab}
                        user={user}
                        scopeCode={scopeCode}
                        onRefresh={() => reloadWithToast('Data diperbarui dari database')}
                        lastRefresh={lastRefresh}
                        onSelectTab={setActiveTab}
                        onLogout={handleLogout}
                        onGlobalDashboardLocked={() => setActiveTab('overview')}
                        activeProject={activeProject}
                        onSetActiveProject={handleSetActiveProject}
                        isAtRisk={
                            (hseLogs || []).some(l => (l.status || '').toLowerCase() === 'open') ||
                            (hseHazards || []).some(h => (
                                h.status !== 'CLOSED'
                                && h.due_date
                                && String(h.due_date).slice(0, 10) < localDate()
                            )) ||
                            (overview?.ndt_reject_pct !== undefined && overview?.ndt_reject_pct !== null && overview.ndt_reject_pct > 5)
                        }
                    />

                    {/* Konten Halaman Sesuai Tab Aktif (lazy chunk per modul) */}
                    <Suspense fallback={<TabLoadingFallback />}>
                    {activeTab === 'overview' && (
                        <OverviewTab
                            overview={overview}
                            joints={joints}
                            scopes={scopes}
                            drawings={drawings}
                            stockMoves={stockMoves}
                            inspections={inspections}
                            testPackages={testPackages}
                            hseLogs={hseLogs}
                            projects={projects}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            user={user}
                            scopeLabel={scopeLabel}
                            loading={dataLoading}
                            error={dataError}
                            onSelectTab={setActiveTab}
                            onReload={() => reloadWithToast('Data Global Dashboard diperbarui')}
                        />
                    )}
                    {['project_list', 'engineering', 'isometric', 'drawing_ga', 'drawing_pid', 'line_service', 'welding_map', 'boq', 'bom', 'material_standard', 'material_pipe', 'material_fitting', 'material_additional', 'pipe_schedule', 'pipe_table', 'fitting_table', 'document_control'].includes(activeTab) && (
                        <EngineeringTab
                            currentSection={activeTab}
                            drawings={drawings}
                            projects={projects}
                            activeProject={activeProject}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            loading={dataLoading}
                            error={dataError}
                            user={user}
                            initialMasters={engMasters}
                            onReload={(msg, opts) => reloadWithToast(typeof msg === 'string' && msg ? msg : 'Data Engineering berhasil diperbarui', opts)}
                        />
                    )}
                    {['material', 'mat_project_list', 'mat_requirement', 'mat_receiving', 'mat_inspection', 'mat_storing', 'mat_warehouse', 'mat_openyard', 'mat_issuing', 'mat_inventory'].includes(activeTab) && (
                        <MaterialTab
                            currentSection={activeTab}
                            stockMoves={stockMoves}
                            projects={projects}
                            activeProject={activeProject}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            user={user}
                            onReload={() => reloadWithToast('Data Material Control diperbarui')}
                        />
                    )}
                    {activeTab === 'construction_fill' && (
                        <FabricationWorkspace
                            mode="fill"
                            projects={projects}
                            joints={joints}
                            drawings={drawings}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            onReload={() => reloadWithToast('Data Fabrication Fill diperbarui')}
                        />
                    )}
                    {activeTab === 'erection' && (
                        <FabricationWorkspace
                            mode="erection"
                            projects={projects}
                            joints={joints}
                            drawings={drawings}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            onReload={() => reloadWithToast('Data Field Erection diperbarui')}
                        />
                    )}
                    {activeTab === 'construction_project_list' && (
                        <ConstructionProjectListSection
                            projects={projects}
                            activeProjectId={activeProjectId}
                            loading={dataLoading}
                            onSelectProject={(id) => {
                                handleSetActiveProject(id);
                                setActiveTab('construction');
                            }}
                        />
                    )}
                    {activeTab === 'construction' && (
                        <FabricationWorkspace
                            mode="shop"
                            projects={projects}
                            joints={joints}
                            drawings={drawings}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            onReload={() => reloadWithToast('Data Fabrication Shop diperbarui')}
                        />
                    )}
                    {activeTab === 'qaqc_project_list' && (
                        <QaqcProjectListSection
                            projects={projects}
                            activeProjectId={activeProjectId}
                            loading={dataLoading}
                            onSelectProject={(id) => {
                                handleSetActiveProject(id);
                                setActiveTab('qaqc');
                            }}
                        />
                    )}
                    {QC_MASTER_LISTS[activeTab] && (
                        <QcMasterList key={activeTab} user={user} list={QC_MASTER_LISTS[activeTab]} />
                    )}
                    {QAQC_VIEWS[activeTab] && (
                        <QaqcTab
                            key={activeTab}
                            view={QAQC_VIEWS[activeTab]}
                            projects={projects}
                            joints={joints}
                            drawings={drawings}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            onReload={() => reloadWithToast('Data QA-QC diperbarui')}
                        />
                    )}
                    {activeTab === 'testpackage' && (
                        <TestPackageTab
                            projects={projects}
                            testPackages={testPackages}
                            joints={joints}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onReload={() => reloadWithToast('Test Package diperbarui')}
                        />
                    )}
                    {activeTab === 'hse_project_list' && (
                        <HseProjectListSection
                            projects={projects}
                            activeProjectId={activeProjectId}
                            loading={dataLoading}
                            onSelectProject={(id) => {
                                handleSetActiveProject(id);
                                /* Buka layar HSE pertama yang boleh dilihat akun ini. */
                                setActiveTab(can(user, 'hse.view')
                                    ? 'hse_permit'
                                    : can(user, 'hse.hazard.report') ? 'hse_hazard' : 'hse_permit');
                            }}
                        />
                    )}
                    {['hse_log', 'hse_permit', 'hse_hazard', 'hse_tbm', 'hse_manhours', 'hse_report'].includes(activeTab) && (
                        <HseTab
                            currentSection={activeTab}
                            projects={projects}
                            hseLogs={hseLogs}
                            hsePermits={hsePermits}
                            hseHazards={hseHazards}
                            hseTbm={hseTbm}
                            hseManhours={hseManhours}
                            user={user}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onReload={(message) => reloadWithToast(typeof message === 'string' && message ? message : 'Data HSE diperbarui')}
                        />
                    )}
                    {['pm_charts', 'pm_projects', 'pm_scurve', 'pm_budget', 'pm_daily', 'pm_milestone', 'report'].includes(activeTab) && (
                        <ProjectManagerTab
                            currentSection={activeTab}
                            projects={projects}
                            activeProjectId={activeProjectId}
                            onSetActiveProject={handleSetActiveProject}
                            onSelectTab={setActiveTab}
                            loading={dataLoading}
                            drawings={drawings}
                            scopes={scopes}
                            joints={joints}
                            inspections={inspections}
                            testPackages={testPackages}
                            hseHazards={hseHazards}
                            stockMoves={stockMoves}
                            overview={overview}
                            user={user}
                            onReload={() => reloadWithToast('Data Progress Control diperbarui')}
                        />
                    )}
                    {['project', 'users', 'roles', 'access', 'departments', 'parameters'].includes(activeTab) && (
                        <AdminTab
                            key={activeTab}
                            section={activeTab}
                            user={user}
                            onReload={loadData}
                            onToast={showToast}
                        />
                    )}
                    </Suspense>
                </div>
            </main>

            {/* Footer Resmi Acorn Template */}
            <footer>
                <div className="footer-content">
                    <div className="container">
                        <div className="row">
                            <div className="col-12">
                                <p className="mb-0 text-muted text-medium">
                                    &copy; 2026 PCM Piping Suite{activeProject?.job_no ? ` • Job No. ${activeProject.job_no}` : ''}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </footer>

            {/* Modal Global Dashboard Belum Bisa Dibuka */}
            {showGlobalLockedModal && (
                <div
                    className="modal fade show d-block"
                    tabIndex="-1"
                    style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}
                >
                    <div className="modal-dialog modal-dialog-centered">
                        <div className="modal-content border-0 shadow">
                            <div className="modal-header border-0 pb-0">
                                <h5 className="modal-title fw-bold text-dark d-flex align-items-center gap-2">
                                    <span>Global Dashboard Belum Bisa Dibuka</span>
                                </h5>
                                <button
                                    type="button"
                                    className="btn-close"
                                    onClick={() => setShowGlobalLockedModal(false)}
                                ></button>
                            </div>
                            <div className="modal-body pt-3">
                                <p className="text-muted mb-2">
                                    Fitur <strong>Global Dashboard</strong> saat ini belum dapat dibuka karena sedang dalam tahap standardisasi integrasi data konsolidasi multi-role.
                                </p>
                                <p className="text-muted mb-0">
                                    Anda saat ini masuk sebagai <strong>{user?.name}</strong> (<span className="text-uppercase fw-bold text-primary">{user?.role}</span>). Silakan gunakan modul kerja khusus role Anda di menu navigasi.
                                </p>
                            </div>
                            <div className="modal-footer border-0 pt-0">
                                <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => {
                                        setShowGlobalLockedModal(false);
                                        if (ROLE_DEFAULT_TABS[user?.role]) {
                                            setActiveTab(ROLE_DEFAULT_TABS[user?.role]);
                                        }
                                    }}
                                >
                                    Mengerti
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Toast Notification */}
            {toastMessage && (
                <div
                    className="position-fixed bottom-0 end-0 p-3"
                    style={{ zIndex: 1070 }}
                >
                    <div
                        className="toast show align-items-center border-0 shadow"
                        role="alert"
                        style={{ background: 'var(--pcm-primary)', color: '#ffffff' }}
                    >
                        <div className="d-flex">
                            <div className="toast-body fw-bold" style={{ color: '#ffffff' }}>
                                {toastMessage}
                            </div>
                            <button
                                type="button"
                                className="btn-close btn-close-white me-2 m-auto"
                                onClick={() => setToastMessage('')}
                            ></button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

const container = document.getElementById('root');
if (container) {
    const root = createRoot(container);
    root.render(<App />);
}
