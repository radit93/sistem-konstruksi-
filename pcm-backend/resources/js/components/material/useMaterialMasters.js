import { useEffect, useState } from 'react';
import { api, notify } from '../../api';

/* Pilihan master untuk form Material Control (lihat /material-masters/{type}). */
export const EMPTY_MASTERS = {
    categories: [],
    units: [],
    vendors: [],
    packingTypes: [],
    storageSites: [],
    storageAreas: {},
    plantAreas: [],
    sizes: [],
    schedules: [],
};

export const asList = (data) => (Array.isArray(data) ? data : []);

/* Nilai lama yang belum ada di master tetap tampil agar data edit tidak hilang. */
export const withCurrent = (names, current) => (
    current && !names.includes(current) ? [current, ...names] : names
);

const NON_INTEGER_KEYS = ['.', ',', 'e', 'E', '-', '+'];

/* Props <input> untuk qty bilangan bulat (tanpa desimal / negatif). */
export function integerInputProps(value, onValue, min = 0) {
    return {
        type: 'number',
        step: '1',
        min: String(min),
        inputMode: 'numeric',
        value,
        onKeyDown: (e) => { if (NON_INTEGER_KEYS.includes(e.key)) e.preventDefault(); },
        onChange: (e) => onValue(e.target.value === '' ? '' : parseInt(e.target.value, 10) || 0),
    };
}

export function storageSiteName(masters, code) {
    return masters.storageSites.find((site) => site.code === code)?.name || code || '-';
}

/* Area simpan milik lokasi simpan yang dipilih. */
export function storageAreasFor(masters, siteCode) {
    return masters.storageAreas[siteCode] || [];
}

/* Saat lokasi simpan berganti, area lama dikosongkan bila bukan milik lokasi baru. */
export function keepAreaForSite(masters, siteCode, currentArea) {
    return storageAreasFor(masters, siteCode).some((area) => area.name === currentArea) ? currentArea : '';
}

const MASTER_TYPES = {
    categories: 'categories',
    units: 'units',
    vendors: 'vendors',
    packingTypes: 'packing-types',
    storageSites: 'storage-sites',
    plantAreas: 'plant-areas',
    sizes: 'sizes',
    schedules: 'schedules',
};

export function useMaterialMasters() {
    const [masters, setMasters] = useState(EMPTY_MASTERS);

    useEffect(() => {
        let active = true;
        const keys = Object.keys(MASTER_TYPES);

        Promise.all(keys.map((key) => api.get(`/material-masters/${MASTER_TYPES[key]}`).catch((err) => {
            notify(err.message || `Gagal memuat master ${MASTER_TYPES[key]}.`);
            return [];
        }))).then(async (results) => {
            const loaded = Object.fromEntries(keys.map((key, index) => [key, asList(results[index])]));
            const areaLists = await Promise.all(loaded.storageSites.map((site) => (
                api.get(`/material-masters/storage-areas?site=${encodeURIComponent(site.code)}`).catch((err) => { notify(err.message || 'Gagal memuat area penyimpanan.'); return []; })
            )));
            if (!active) return;
            setMasters({
                ...EMPTY_MASTERS,
                ...loaded,
                storageAreas: Object.fromEntries(
                    loaded.storageSites.map((site, index) => [site.code, asList(areaLists[index])])
                ),
            });
        });

        return () => {
            active = false;
        };
    }, []);

    return masters;
}
