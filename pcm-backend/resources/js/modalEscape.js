// Esc menutup modal paling atas di semua modul, seperti Engineering dan
// Material. Dipasang di window supaya berjalan setelah penangan Esc milik
// komponen (yang dipasang di document): bila komponen sudah memakai Esc,
// misalnya menutup daftar pilihan SearchSelect, event sudah preventDefault.

const MODAL_SELECTOR = '.modal.show, .modal.d-block';
const CLOSE_SELECTOR = '.btn-close, [aria-label="Tutup"], [aria-label="Close"], [data-modal-close]';

function isVisible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).display !== 'none';
}

function handleEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;

    const modals = Array.from(document.querySelectorAll(MODAL_SELECTOR)).filter(isVisible);
    const top = modals[modals.length - 1];
    if (!top) return;

    const close = Array.from(top.querySelectorAll(CLOSE_SELECTOR)).find(
        (button) => isVisible(button) && !button.disabled
    );
    if (!close) return;

    event.preventDefault();
    close.click();
}

if (typeof window !== 'undefined' && !window.__pcmModalEscape) {
    window.__pcmModalEscape = true;
    window.addEventListener('keydown', handleEscape);
}
