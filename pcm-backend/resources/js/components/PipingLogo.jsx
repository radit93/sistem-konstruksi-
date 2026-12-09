import React from 'react';

/**
 * Tanda PCM Piping: fitting cross (pipa bentuk plus) dengan flange di tiap ujung.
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
            {/* Fitting cross: empat cabang pipa membentuk tanda plus. */}
            <path d="M20 7 V33 M7 20 H33" fill="none" stroke={color} strokeWidth="9" />
            <path d="M20 7 V33 M7 20 H33" fill="none" stroke={hollow} strokeWidth="3.5" />
            <rect x="13" y="2.5" width="14" height="4.5" rx="1" fill={color} />
            <rect x="13" y="33" width="14" height="4.5" rx="1" fill={color} />
            <rect x="2.5" y="13" width="4.5" height="14" rx="1" fill={color} />
            <rect x="33" y="13" width="4.5" height="14" rx="1" fill={color} />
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
