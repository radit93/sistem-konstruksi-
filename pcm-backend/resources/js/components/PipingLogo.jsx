import React from 'react';

/**
 * Tanda PCM Piping: siku pipa 90 derajat dengan flange di kedua ujung.
 * Garis luar memakai warna `color`, rongga pipa memakai `hollow`
 * (samakan dengan warna latar supaya pipa terlihat berongga).
 */
export function PipingMark({ size = 36, color = '#ffffff', hollow = '#1e40af', className = '' }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 40 40"
            className={className}
            aria-hidden="true"
            focusable="false"
        >
            <path d="M7 12 H19 A11 11 0 0 1 30 23 V34" fill="none" stroke={color} strokeWidth="9" />
            <path d="M7 12 H19 A11 11 0 0 1 30 23 V34" fill="none" stroke={hollow} strokeWidth="3.5" />
            <rect x="2.5" y="4.5" width="4.5" height="15" rx="1" fill={color} />
            <rect x="22.5" y="34" width="15" height="4.5" rx="1" fill={color} />
        </svg>
    );
}

/** Logo lengkap untuk sidebar: tanda pipa dan tulisan "Piping". */
export function PipingLogo({ color = '#ffffff', hollow = '#1e40af' }) {
    return (
        <span className="pcm-brand" style={{ color }}>
            <PipingMark color={color} hollow={hollow} />
            <span className="pcm-brand__text">Piping</span>
        </span>
    );
}
