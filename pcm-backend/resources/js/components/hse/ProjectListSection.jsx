import React from 'react';
import { ProjectListSection as SharedProjectListSection } from '../material/ProjectListSection';

export function HseProjectListSection(props) {
    return (
        <SharedProjectListSection
            {...props}
            description="Pilih satu project untuk membuka data HSE. Permit, hazard, toolbox meeting, man-hours, dan log harian hanya ditampilkan untuk project yang dipilih."
        />
    );
}
