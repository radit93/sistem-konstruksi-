/**
 * Helper daftar material drawing (fitup_specs): kunci pembanding dan label.
 * Daftar ini kini diturunkan dari Material A/B joint saat drawing disimpan.
 */

const clean = (value) => String(value || '').trim().toLowerCase();

/** Kunci pembanding spec agar daftar material drawing tidak berisi baris kembar. */
export const fitupSpecKey = (spec) => [spec?.component_type, spec?.material_spec, spec?.size, spec?.schedule].map(clean).join('|');
