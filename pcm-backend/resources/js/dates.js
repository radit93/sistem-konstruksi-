/**
 * Tanggal lokal, bukan UTC. toISOString() memakai UTC sehingga sebelum pukul
 * 07:00 WIB nilai default form dan pembanding "hari ini" mundur satu hari.
 */
const pad = (number) => String(number).padStart(2, '0');

/** Date -> "YYYY-MM-DD" menurut zona waktu pengguna. */
export function localDate(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Nilai tanggal dari API (tanggal polos atau timestamp ISO) -> value input date. */
export function toDateInput(value) {
    return value ? String(value).slice(0, 10) : '';
}

/** Nilai tanggal dari API -> "02 Des 2026". */
export function formatDateId(value) {
    const raw = toDateInput(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || '-';
    return new Date(`${raw}T00:00:00`).toLocaleDateString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric',
    });
}
